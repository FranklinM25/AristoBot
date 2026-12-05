import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import {
  BrokenPlaylistRef,
  OrphanTrackInfo,
  Playlist,
  ScanTracksOptions,
  ScanTracksReport,
  Track,
  TrackMetadataUpdates,
} from '../types';
import { getAudioDurationSec } from './audioMetadata';
import { LibraryError } from './libraryErrors';
import {
  createLocalTrack,
  ensureMediaDirectories,
  pathsConfig,
  readLibrary,
  writeLibrary,
} from './libraryStore';
import { normalizeTagList } from './validators';

function getLocalFileName(track: Track): string | null {
  if (track.source.kind !== 'local') return null;
  return path.basename(track.source.fileName);
}

function findBrokenPlaylistRefs(
  tracks: Track[],
  playlists: Playlist[],
): BrokenPlaylistRef[] {
  const validTrackIds = new Set(tracks.map((track) => track.id));
  const brokenRefs: BrokenPlaylistRef[] = [];

  for (const playlist of playlists) {
    for (const trackId of playlist.trackIds) {
      if (!validTrackIds.has(trackId)) {
        brokenRefs.push({
          playlistId: playlist.id,
          playlistName: playlist.name,
          ownerId: playlist.ownerId,
          missingTrackId: trackId,
        });
      }
    }
  }

  return brokenRefs;
}

export async function scanTracksDirectory(
  options: ScanTracksOptions = {},
): Promise<ScanTracksReport> {
  const registerMissing = options.registerMissing ?? false;

  await ensureMediaDirectories();

  let dirEntries;
  try {
    dirEntries = await fs.readdir(pathsConfig.tracksDir, {
      withFileTypes: true,
    });
  } catch (error) {
    throw new LibraryError(
      'IO_ERROR',
      `Failed to read tracks directory (${pathsConfig.tracksDir}): ${(error as Error).message}`,
    );
  }

  const mp3Files = dirEntries
    .filter(
      (entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.mp3'),
    )
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const library = await readLibrary();

  const knownFileNames = new Set(
    library.tracks
      .map(getLocalFileName)
      .filter((name): name is string => Boolean(name)),
  );

  const unregisteredFiles = mp3Files.filter(
    (fileName) => !knownFileNames.has(fileName),
  );
  const newlyRegisteredTracks: Track[] = [];

  if (registerMissing && unregisteredFiles.length > 0) {
    for (const originalFileName of unregisteredFiles) {
      const trackId = `trk_${crypto.randomUUID().slice(0, 8)}`;
      const canonicalFileName = `${trackId}.mp3`;
      const oldPath = path.join(pathsConfig.tracksDir, originalFileName);
      const newPath = path.join(pathsConfig.tracksDir, canonicalFileName);

      try {
        await fs.rename(oldPath, newPath);
      } catch (error) {
        throw new LibraryError(
          'IO_ERROR',
          `Failed to rename "${originalFileName}" to "${canonicalFileName}": ${(error as Error).message}`,
        );
      }

      const durationSec = await getAudioDurationSec(newPath);

      const baseTitle = path.basename(
        originalFileName,
        path.extname(originalFileName),
      );
      const createdTrack = await createLocalTrack({
        id: trackId,
        title: baseTitle || canonicalFileName,
        artists: ['Unknown'],
        genres: [],
        durationSec,
        fileName: canonicalFileName,
        markPendingMetadata: true,
      });

      newlyRegisteredTracks.push(createdTrack);
      knownFileNames.add(canonicalFileName);
    }
  }

  // Re-read updated catalog after registering new tracks
  const updatedLibrary = registerMissing ? await readLibrary() : library;
  const currentDiskFiles = new Set(
    registerMissing
      ? mp3Files
          .filter((name) => !unregisteredFiles.includes(name))
          .concat(
            newlyRegisteredTracks.map((t) =>
              t.source.kind === 'local' ? t.source.fileName : '',
            ),
          )
          .filter(Boolean)
      : mp3Files,
  );

  const missingFiles: OrphanTrackInfo[] = [];
  for (const track of updatedLibrary.tracks) {
    const fileName = getLocalFileName(track);
    if (fileName && !currentDiskFiles.has(fileName)) {
      missingFiles.push({
        trackId: track.id,
        title: track.title,
        fileName,
      });
    }
  }

  const brokenPlaylistRefs = findBrokenPlaylistRefs(
    updatedLibrary.tracks,
    updatedLibrary.playlists,
  );

  const registeredCount = updatedLibrary.tracks.filter((track) => {
    const fileName = getLocalFileName(track);
    return fileName ? currentDiskFiles.has(fileName) : false;
  }).length;

  return {
    totalMp3Files: currentDiskFiles.size,
    registeredCount,
    unregisteredFiles: registerMissing ? [] : unregisteredFiles,
    newlyRegisteredTracks,
    missingFiles,
    brokenPlaylistRefs,
  };
}

/**
 * Updates metadata for an existing track (useful when completing tracks
 * marked as `pending_metadata` after a scan or upload).
 */
export async function updateTrackMetadata(
  trackId: string,
  updates: TrackMetadataUpdates,
): Promise<Track> {
  const library = await readLibrary();
  const track = library.tracks.find((item) => item.id === trackId);

  if (!track) {
    throw new LibraryError(
      'NOT_FOUND',
      `Track with ID "${trackId}" was not found.`,
    );
  }

  const existingArtists = library.tracks
    .filter((item) => item.id !== trackId)
    .flatMap((item) => item.artists);
  const existingGenres = library.tracks
    .filter((item) => item.id !== trackId)
    .flatMap((item) => item.genres);

  if (updates.title !== undefined) {
    const trimmedTitle = updates.title.trim();
    if (!trimmedTitle) {
      throw new LibraryError('INVALID_INPUT', 'Title cannot be empty.');
    }
    track.title = trimmedTitle;
  }

  if (updates.artists !== undefined) {
    track.artists = normalizeTagList(updates.artists, 'artists', {
      minItems: 1,
      maxItems: 10,
      maxItemLength: 80,
      existingValues: existingArtists,
    });
  }

  if (updates.genres !== undefined) {
    track.genres = normalizeTagList(updates.genres, 'genres', {
      minItems: 0,
      maxItems: 8,
      maxItemLength: 50,
      existingValues: existingGenres,
    });
  }

  if (updates.durationSec !== undefined) {
    track.durationSec = updates.durationSec;
  }

  if (updates.markReady) {
    track.status = 'ready';
  }

  track.updatedAt = new Date().toISOString();
  await writeLibrary(library);
  return track;
}
