import { Track } from '../types';
import { readLibrary } from './libraryStore';

export function formatTrackArtists(track: Pick<Track, 'artists'>): string {
  return track.artists.length > 0 ? track.artists.join(', ') : 'Unknown';
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null || seconds < 0) return '--:--';
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export async function getUniqueArtists(query = ''): Promise<string[]> {
  const library = await readLibrary();
  const normalizedQuery = query.trim().toLowerCase();

  const counts = new Map<string, { label: string; count: number }>();
  for (const track of library.tracks) {
    for (const artist of track.artists) {
      const trimmed = artist.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      const current = counts.get(key);
      if (current) {
        current.count += 1;
      } else {
        counts.set(key, { label: trimmed, count: 1 });
      }
    }
  }

  return Array.from(counts.values())
    .filter((entry) =>
      normalizedQuery
        ? entry.label.toLowerCase().includes(normalizedQuery)
        : true,
    )
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .map((entry) => entry.label);
}

export async function getUniqueGenres(query = ''): Promise<string[]> {
  const library = await readLibrary();
  const normalizedQuery = query.trim().toLowerCase();

  const counts = new Map<string, { label: string; count: number }>();
  for (const track of library.tracks) {
    for (const genre of track.genres) {
      const trimmed = genre.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      const current = counts.get(key);
      if (current) {
        current.count += 1;
      } else {
        counts.set(key, { label: trimmed, count: 1 });
      }
    }
  }

  return Array.from(counts.values())
    .filter((entry) =>
      normalizedQuery
        ? entry.label.toLowerCase().includes(normalizedQuery)
        : true,
    )
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .map((entry) => entry.label);
}

export async function searchTracks(
  query: string,
  limit = 25,
  filters: { artist?: string; genre?: string } = {},
): Promise<Track[]> {
  const library = await readLibrary();
  const normalized = query.trim().toLowerCase();
  const artistFilter = filters.artist?.trim().toLowerCase() ?? '';
  const genreFilter = filters.genre?.trim().toLowerCase() ?? '';

  const matches = library.tracks.filter((track) => {
    const matchesArtist = artistFilter
      ? track.artists.some((a) => a.toLowerCase().includes(artistFilter))
      : true;

    const matchesGenre = genreFilter
      ? track.genres.some((g) => g.toLowerCase().includes(genreFilter))
      : true;

    if (!matchesArtist || !matchesGenre) return false;

    if (!normalized) return true;

    return (
      track.id.toLowerCase().includes(normalized) ||
      track.title.toLowerCase().includes(normalized) ||
      track.artists.some((a) => a.toLowerCase().includes(normalized)) ||
      track.genres.some((g) => g.toLowerCase().includes(normalized))
    );
  });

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

export function buildCommaAutocompleteChoices(
  rawInput: string,
  candidates: string[],
  limit = 25,
): { name: string; value: string }[] {
  const lastCommaIndex = rawInput.lastIndexOf(',');
  const prefix =
    lastCommaIndex >= 0 ? rawInput.slice(0, lastCommaIndex + 1).trimEnd() : '';
  const currentToken =
    lastCommaIndex >= 0
      ? rawInput.slice(lastCommaIndex + 1).trim()
      : rawInput.trim();
  const tokenLower = currentToken.toLowerCase();

  const alreadySelectedLower = new Set(
    (lastCommaIndex >= 0 ? rawInput.slice(0, lastCommaIndex) : '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );

  const filtered = candidates.filter((candidate) => {
    const cLower = candidate.toLowerCase();
    if (alreadySelectedLower.has(cLower)) return false;
    return tokenLower ? cLower.includes(tokenLower) : true;
  });

  return filtered.slice(0, limit).map((candidate) => {
    const combinedValue = prefix ? `${prefix} ${candidate}` : candidate;
    return {
      name: combinedValue.slice(0, 100),
      value: combinedValue.slice(0, 100),
    };
  });
}
