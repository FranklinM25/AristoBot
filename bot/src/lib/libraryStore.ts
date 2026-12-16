import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { CreateLocalTrackInput, LibraryData, Playlist, Track } from '../types';
import { LibraryError } from './libraryErrors';
import {
  normalizePlaylistName,
  normalizeTagList,
  normalizeText,
  validateDurationSec,
} from './validators';

const BOT_ROOT = path.resolve(__dirname, '..', '..');

function resolveMediaDir(): string {
  const configured = process.env.MEDIA_DIR?.trim();
  return path.resolve(BOT_ROOT, configured || '../media');
}

const MEDIA_DIR = resolveMediaDir();
const TRACKS_DIR = path.join(MEDIA_DIR, 'tracks');
const LIBRARY_FILE = path.join(MEDIA_DIR, 'library.json');

function createEmptyLibrary(): LibraryData {
  return {
    version: 1,
    tracks: [],
    playlists: [],
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeTrackRecord(raw: unknown): Track {
  const record = isPlainObject(raw) ? raw : {};
  const legacyArtist =
    typeof record.artist === 'string' && record.artist.trim()
      ? [record.artist.trim()]
      : ['Unknown'];

  const artists = Array.isArray(record.artists)
    ? record.artists.map(String).filter((s) => s.trim().length > 0)
    : legacyArtist;

  const genres = Array.isArray(record.genres)
    ? record.genres.map(String).filter((s) => s.trim().length > 0)
    : [];

  return {
    ...(record as unknown as Track),
    artists: artists.length > 0 ? artists : ['Unknown'],
    genres,
  };
}

function parseLibraryJson(rawContent: string): LibraryData {
  const trimmed = rawContent.trim();
  if (!trimmed) {
    return createEmptyLibrary();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new LibraryError(
      'CORRUPT_LIBRARY',
      'library.json contains invalid JSON and could not be parsed.',
    );
  }

  if (
    !isPlainObject(parsed) ||
    !Array.isArray(parsed.tracks) ||
    !Array.isArray(parsed.playlists)
  ) {
    throw new LibraryError(
      'CORRUPT_LIBRARY',
      'Invalid library.json structure: expected "tracks" and "playlists" arrays.',
    );
  }

  return {
    version: 1,
    tracks: parsed.tracks.map(normalizeTrackRecord),
    playlists: parsed.playlists as Playlist[],
  };
}

const MIN_FREE_SPACE_BUFFER_BYTES = 1 * 1024 * 1024; // 1 MB headroom for library.json atomic writes

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Verifies that the filesystem hosting `targetDir` has enough available space
 * for `requiredBytes` plus a safety buffer for catalog metadata writes.
 */
export async function assertSufficientDiskSpace(
  targetDir: string,
  requiredBytes: number,
  bufferBytes = MIN_FREE_SPACE_BUFFER_BYTES,
): Promise<void> {
  let stats;
  try {
    stats = await fs.statfs(targetDir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOSYS' || code === 'ENOTSUP') {
      return;
    }
    throw new LibraryError(
      'IO_ERROR',
      `Failed to check available disk space in "${targetDir}": ${(error as Error).message}`,
    );
  }

  const availableBytes = Number(stats.bavail) * Number(stats.bsize);
  const neededBytes = Math.max(0, requiredBytes) + Math.max(0, bufferBytes);

  if (Number.isFinite(availableBytes) && availableBytes < neededBytes) {
    throw new LibraryError(
      'IO_ERROR',
      `Insufficient disk space in storage directory (${formatMegabytes(availableBytes)} available, ${formatMegabytes(neededBytes)} required including metadata buffer).`,
    );
  }
}

export async function ensureMediaDirectories(): Promise<void> {
  try {
    await fs.mkdir(TRACKS_DIR, { recursive: true });
  } catch (error) {
    throw new LibraryError(
      'IO_ERROR',
      `Failed to create or verify tracks directory (${TRACKS_DIR}): ${(error as Error).message}`,
    );
  }
}

export async function readLibrary(): Promise<LibraryData> {
  await ensureMediaDirectories();

  try {
    const content = await fs.readFile(LIBRARY_FILE, 'utf8');
    return parseLibraryJson(content);
  } catch (error) {
    if (error instanceof LibraryError) {
      throw error;
    }

    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError.code === 'ENOENT') {
      const initial = createEmptyLibrary();
      await writeLibrary(initial);
      return initial;
    }

    throw new LibraryError(
      'IO_ERROR',
      `Failed to read library.json (${LIBRARY_FILE}): ${nodeError.message}`,
    );
  }
}

export async function writeLibrary(data: LibraryData): Promise<void> {
  await ensureMediaDirectories();

  const tempFile = `${LIBRARY_FILE}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const serialized = `${JSON.stringify(data, null, 2)}\n`;

  try {
    await fs.writeFile(tempFile, serialized, 'utf8');
    await fs.rename(tempFile, LIBRARY_FILE);
  } catch (error) {
    await fs.unlink(tempFile).catch(() => undefined);
    throw new LibraryError(
      'IO_ERROR',
      `Failed to write library.json (${LIBRARY_FILE}): ${(error as Error).message}`,
    );
  }
}

export async function createLocalTrack(
  input: CreateLocalTrackInput,
): Promise<Track> {
  const cleanFileName = path.basename(input.fileName.trim());
  if (!cleanFileName || !cleanFileName.toLowerCase().endsWith('.mp3')) {
    throw new LibraryError(
      'INVALID_INPUT',
      'Audio file must be a valid .mp3 file.',
    );
  }

  const title = normalizeText(input.title, 'title', 120);
  const durationSec = validateDurationSec(input.durationSec ?? null);
  const id = input.id?.trim() || `trk_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  const library = await readLibrary();

  const existingArtists = library.tracks.flatMap((t) => t.artists);
  const existingGenres = library.tracks.flatMap((t) => t.genres);

  const artists = normalizeTagList(input.artists, 'artists', {
    minItems: 1,
    maxItems: 10,
    maxItemLength: 80,
    existingValues: existingArtists,
  });

  const genres = normalizeTagList(input.genres ?? [], 'genres', {
    minItems: 0,
    maxItems: 8,
    maxItemLength: 50,
    existingValues: existingGenres,
  });

  if (library.tracks.some((track) => track.id === id)) {
    throw new LibraryError(
      'ALREADY_EXISTS',
      `A track with ID "${id}" already exists.`,
    );
  }

  const track: Track = {
    id,
    title,
    artists,
    genres,
    durationSec,
    status: input.markPendingMetadata ? 'pending_metadata' : 'ready',
    source: {
      kind: 'local',
      fileName: cleanFileName,
      relativePath: path.posix.join('tracks', cleanFileName),
    },
    createdAt: now,
    updatedAt: now,
  };

  library.tracks.push(track);
  await writeLibrary(library);
  return track;
}

export async function createUserPlaylist(
  ownerId: string,
  rawName: string,
): Promise<Playlist> {
  const cleanOwnerId = normalizeText(ownerId, 'ownerId', 40);
  const name = normalizePlaylistName(rawName);
  const now = new Date().toISOString();

  const library = await readLibrary();

  const duplicate = library.playlists.find(
    (playlist) => playlist.ownerId === cleanOwnerId && playlist.name === name,
  );
  if (duplicate) {
    throw new LibraryError(
      'ALREADY_EXISTS',
      `You already have a playlist named "${name}".`,
    );
  }

  const playlist: Playlist = {
    id: `pl_${crypto.randomUUID().slice(0, 8)}`,
    ownerId: cleanOwnerId,
    name,
    trackIds: [],
    createdAt: now,
    updatedAt: now,
  };

  library.playlists.push(playlist);
  await writeLibrary(library);
  return playlist;
}

export async function addTrackToUserPlaylist(
  ownerId: string,
  rawPlaylistName: string,
  trackId: string,
): Promise<Playlist> {
  const cleanOwnerId = normalizeText(ownerId, 'ownerId', 40);
  const playlistName = normalizePlaylistName(rawPlaylistName);
  const cleanTrackId = normalizeText(trackId, 'trackId', 80);

  const library = await readLibrary();

  const track = library.tracks.find((item) => item.id === cleanTrackId);
  if (!track) {
    throw new LibraryError(
      'NOT_FOUND',
      `No track found in the library with ID "${cleanTrackId}".`,
    );
  }

  const playlist = library.playlists.find(
    (item) => item.ownerId === cleanOwnerId && item.name === playlistName,
  );
  if (!playlist) {
    throw new LibraryError(
      'NOT_FOUND',
      `Playlist "${playlistName}" was not found for this user.`,
    );
  }

  if (playlist.trackIds.includes(cleanTrackId)) {
    throw new LibraryError(
      'ALREADY_EXISTS',
      `Track "${track.title}" is already in playlist "${playlist.name}".`,
    );
  }

  playlist.trackIds.push(cleanTrackId);
  playlist.updatedAt = new Date().toISOString();

  await writeLibrary(library);
  return playlist;
}

export function resolveLocalTrackPath(track: Track): string {
  if (track.source.kind !== 'local') {
    throw new LibraryError(
      'INVALID_INPUT',
      `Track "${track.id}" does not have a local source (received: ${track.source.kind}).`,
    );
  }

  const normalizedTracksRoot = path.resolve(TRACKS_DIR);
  const fullPath = path.resolve(normalizedTracksRoot, track.source.fileName);
  const relative = path.relative(normalizedTracksRoot, fullPath);

  // Prevent path traversal outside the configured tracks directory
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new LibraryError(
      'INVALID_INPUT',
      'Audio file path is outside the allowed directory.',
    );
  }

  return fullPath;
}

/**
 * Summary of a track deletion operation across disk, catalog, and playlists.
 */
export interface DeleteTrackResult {
  track: Track;
  fileDeleted: boolean;
  fileMissing: boolean;
  cleanedPlaylistsCount: number;
}

/**
 * Deletes a local audio file from disk, treating `ENOENT` as already missing
 * and retrying briefly on transient `EBUSY`/`EPERM` file-handle locks.
 */
async function unlinkLocalAudioFile(
  filePath: string,
): Promise<{ fileDeleted: boolean; fileMissing: boolean }> {
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await fs.unlink(filePath);
      return { fileDeleted: true, fileMissing: false };
    } catch (error) {
      const nodeError = error as NodeJS.ErrnoException;
      if (nodeError.code === 'ENOENT') {
        return { fileDeleted: false, fileMissing: true };
      }

      if (
        (nodeError.code === 'EBUSY' || nodeError.code === 'EPERM') &&
        attempt < maxAttempts
      ) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        continue;
      }

      throw new LibraryError(
        'IO_ERROR',
        `Failed to delete audio file "${filePath}": ${nodeError.message}`,
      );
    }
  }

  return { fileDeleted: false, fileMissing: false };
}

/**
 * Permanently removes a track from disk (for local sources), deletes its catalog
 * entry from `library.json`, and strips its ID from any user playlists.
 */
export async function deleteTrackFromLibrary(
  trackId: string,
): Promise<DeleteTrackResult> {
  const cleanTrackId = normalizeText(trackId, 'trackId', 80);
  const library = await readLibrary();
  const trackIndex = library.tracks.findIndex(
    (item) => item.id === cleanTrackId,
  );

  if (trackIndex === -1) {
    throw new LibraryError(
      'NOT_FOUND',
      `Track with ID "${cleanTrackId}" was not found.`,
    );
  }

  const track = library.tracks[trackIndex];
  let fileDeleted = false;
  let fileMissing = false;

  if (track.source.kind === 'local') {
    const filePath = resolveLocalTrackPath(track);
    const unlinkResult = await unlinkLocalAudioFile(filePath);
    fileDeleted = unlinkResult.fileDeleted;
    fileMissing = unlinkResult.fileMissing;
  }

  library.tracks.splice(trackIndex, 1);

  const now = new Date().toISOString();
  let cleanedPlaylistsCount = 0;

  for (const playlist of library.playlists) {
    const filteredIds = playlist.trackIds.filter((id) => id !== cleanTrackId);
    if (filteredIds.length !== playlist.trackIds.length) {
      playlist.trackIds = filteredIds;
      playlist.updatedAt = now;
      cleanedPlaylistsCount += 1;
    }
  }

  await writeLibrary(library);

  return {
    track,
    fileDeleted,
    fileMissing,
    cleanedPlaylistsCount,
  };
}

export const pathsConfig = {
  botRoot: BOT_ROOT,
  mediaDir: MEDIA_DIR,
  tracksDir: TRACKS_DIR,
  libraryFile: LIBRARY_FILE,
};
