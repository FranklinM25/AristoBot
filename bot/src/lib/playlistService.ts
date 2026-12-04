import { Playlist, Track } from '../types';
import { LibraryError } from './libraryErrors';
import {
  addTrackToUserPlaylist,
  createUserPlaylist,
  readLibrary,
  writeLibrary,
} from './libraryStore';
import { normalizePlaylistName, normalizeText } from './validators';

export { addTrackToUserPlaylist, createUserPlaylist };

export async function getUserPlaylists(ownerId: string): Promise<Playlist[]> {
  const library = await readLibrary();
  return library.playlists
    .filter((playlist) => playlist.ownerId === ownerId)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function getUserPlaylistByName(
  ownerId: string,
  rawPlaylistName: string,
): Promise<{ playlist: Playlist; tracks: Track[] }> {
  const cleanOwnerId = normalizeText(ownerId, 'ownerId', 40);
  const playlistName = normalizePlaylistName(rawPlaylistName);

  const library = await readLibrary();
  const playlist = library.playlists.find(
    (item) => item.ownerId === cleanOwnerId && item.name === playlistName,
  );

  if (!playlist) {
    throw new LibraryError(
      'NOT_FOUND',
      `Playlist "${playlistName}" was not found for this user.`,
    );
  }

  const trackMap = new Map(library.tracks.map((track) => [track.id, track]));
  const tracks = playlist.trackIds
    .map((id) => trackMap.get(id))
    .filter((track): track is Track => Boolean(track));

  return { playlist, tracks };
}

export async function removeTrackFromUserPlaylist(
  ownerId: string,
  rawPlaylistName: string,
  trackId: string,
): Promise<{ playlist: Playlist; removedTrackTitle: string }> {
  const cleanOwnerId = normalizeText(ownerId, 'ownerId', 40);
  const playlistName = normalizePlaylistName(rawPlaylistName);
  const cleanTrackId = normalizeText(trackId, 'trackId', 80);

  const library = await readLibrary();

  const playlist = library.playlists.find(
    (item) => item.ownerId === cleanOwnerId && item.name === playlistName,
  );
  if (!playlist) {
    throw new LibraryError(
      'NOT_FOUND',
      `Playlist "${playlistName}" was not found.`,
    );
  }

  const index = playlist.trackIds.indexOf(cleanTrackId);
  if (index === -1) {
    throw new LibraryError(
      'NOT_FOUND',
      `Track is not in playlist "${playlist.name}".`,
    );
  }

  playlist.trackIds.splice(index, 1);
  playlist.updatedAt = new Date().toISOString();

  await writeLibrary(library);

  const track = library.tracks.find((t) => t.id === cleanTrackId);
  return {
    playlist,
    removedTrackTitle: track ? track.title : cleanTrackId,
  };
}

export async function deleteUserPlaylist(
  ownerId: string,
  rawPlaylistName: string,
): Promise<Playlist> {
  const cleanOwnerId = normalizeText(ownerId, 'ownerId', 40);
  const playlistName = normalizePlaylistName(rawPlaylistName);

  const library = await readLibrary();
  const index = library.playlists.findIndex(
    (item) => item.ownerId === cleanOwnerId && item.name === playlistName,
  );

  if (index === -1) {
    throw new LibraryError(
      'NOT_FOUND',
      `Playlist "${playlistName}" was not found.`,
    );
  }

  const [deleted] = library.playlists.splice(index, 1);
  await writeLibrary(library);
  return deleted;
}
