import { Track } from '../types';
import { readLibrary } from './libraryStore';

export async function searchTracks(
  query: string,
  limit = 25,
): Promise<Track[]> {
  const library = await readLibrary();
  const normalized = query.trim().toLowerCase();

  const matches = normalized
    ? library.tracks.filter(
        (track) =>
          track.id.toLowerCase().includes(normalized) ||
          track.title.toLowerCase().includes(normalized) ||
          track.artist.toLowerCase().includes(normalized),
      )
    : library.tracks;

  // Prioritize tracks pending metadata so they are easier to complete
  return [...matches]
    .sort((a, b) => {
      if (a.status === b.status) return a.title.localeCompare(b.title);
      return a.status === 'pending_metadata' ? -1 : 1;
    })
    .slice(0, limit);
}

export async function findTrackByIdOrQuery(
  input: string,
): Promise<Track | undefined> {
  const library = await readLibrary();
  const trimmed = input.trim();
  if (!trimmed) return undefined;

  const exactId = library.tracks.find((t) => t.id === trimmed);
  if (exactId) return exactId;

  const lower = trimmed.toLowerCase();
  return library.tracks.find(
    (t) =>
      t.title.toLowerCase() === lower || t.title.toLowerCase().includes(lower),
  );
}
