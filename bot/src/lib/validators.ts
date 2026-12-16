import { LibraryError } from './libraryErrors';

export function normalizeText(
  value: string,
  fieldName: string,
  maxLength = 120,
): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new LibraryError(
      'INVALID_INPUT',
      `Field "${fieldName}" cannot be empty.`,
    );
  }
  if (trimmed.length > maxLength) {
    throw new LibraryError(
      'INVALID_INPUT',
      `Field "${fieldName}" exceeds the maximum length of ${maxLength} characters.`,
    );
  }
  return trimmed;
}

/**
 * Parses a comma-separated string or array of tags (such as artists or genres),
 * deduplicates case-insensitively, and preserves existing casing when matched.
 */
export function normalizeTagList(
  rawInput: string | string[],
  fieldName: string,
  options: {
    minItems?: number;
    maxItems?: number;
    maxItemLength?: number;
    existingValues?: string[];
  } = {},
): string[] {
  const minItems = options.minItems ?? 0;
  const maxItems = options.maxItems ?? 10;
  const maxItemLength = options.maxItemLength ?? 80;
  const existingValues = options.existingValues ?? [];

  const canonicalByLower = new Map<string, string>();
  for (const existing of existingValues) {
    const cleaned = existing.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!canonicalByLower.has(key)) {
      canonicalByLower.set(key, cleaned);
    }
  }

  const rawParts = Array.isArray(rawInput) ? rawInput : rawInput.split(',');
  const result: string[] = [];
  const seenLower = new Set<string>();

  for (const part of rawParts) {
    const trimmed = part.trim().replace(/\s+/g, ' ');
    if (!trimmed) continue;

    if (trimmed.length > maxItemLength) {
      throw new LibraryError(
        'INVALID_INPUT',
        `Each entry in "${fieldName}" cannot exceed ${maxItemLength} characters.`,
      );
    }

    const canonical = canonicalByLower.get(trimmed.toLowerCase()) ?? trimmed;
    const lowerKey = canonical.toLowerCase();

    if (!seenLower.has(lowerKey)) {
      seenLower.add(lowerKey);
      result.push(canonical);
    }
  }

  if (result.length < minItems) {
    throw new LibraryError(
      'INVALID_INPUT',
      `Field "${fieldName}" requires at least ${minItems} valid item(s).`,
    );
  }

  if (result.length > maxItems) {
    throw new LibraryError(
      'INVALID_INPUT',
      `Field "${fieldName}" cannot have more than ${maxItems} item(s).`,
    );
  }

  return result;
}

export function normalizePlaylistName(rawName: string): string {
  const cleaned = rawName.trim().toLowerCase().replace(/\s+/g, '-');
  if (!cleaned) {
    throw new LibraryError('INVALID_INPUT', 'Playlist name cannot be empty.');
  }
  if (cleaned.length > 50) {
    throw new LibraryError(
      'INVALID_INPUT',
      'Playlist name cannot exceed 50 characters.',
    );
  }
  if (!/^[a-z0-9_-]+$/.test(cleaned)) {
    throw new LibraryError(
      'INVALID_INPUT',
      'Playlist name can only contain letters, numbers, hyphens (-), or underscores (_).',
    );
  }
  return cleaned;
}

export function validateDurationSec(durationSec: number | null): number | null {
  if (durationSec === null) return null;
  if (
    !Number.isInteger(durationSec) ||
    durationSec <= 0 ||
    durationSec > 86_400
  ) {
    throw new LibraryError(
      'INVALID_INPUT',
      'Duration must be an integer number of seconds greater than 0 and up to 86400.',
    );
  }
  return durationSec;
}

/**
 * Parses a playback seek position given as whole seconds (`"90"`),
 * `MM:SS` (`"1:30"`), or `HH:MM:SS` (`"1:02:30"`) into integer seconds.
 */
export function parseSeekPosition(rawPosition: string): number {
  const trimmed = rawPosition.trim();
  if (!trimmed) {
    throw new LibraryError(
      'INVALID_INPUT',
      'Position cannot be empty. Use seconds (e.g., 90) or MM:SS (e.g., 1:30).',
    );
  }

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > 86_400) {
      throw new LibraryError(
        'INVALID_INPUT',
        'Position in seconds must be between 0 and 86400.',
      );
    }
    return seconds;
  }

  const parts = trimmed.split(':');
  if (parts.length !== 2 && parts.length !== 3) {
    throw new LibraryError(
      'INVALID_INPUT',
      'Invalid position format. Use seconds (e.g., 90), MM:SS (e.g., 1:30), or HH:MM:SS (e.g., 1:02:30).',
    );
  }

  if (!parts.every((part) => /^\d+$/.test(part))) {
    throw new LibraryError(
      'INVALID_INPUT',
      'Invalid position format. Use seconds (e.g., 90), MM:SS (e.g., 1:30), or HH:MM:SS (e.g., 1:02:30).',
    );
  }

  const numbers = parts.map(Number);

  if (numbers.length === 2) {
    const [minutes, seconds] = numbers;
    if (seconds >= 60) {
      throw new LibraryError(
        'INVALID_INPUT',
        'Seconds in MM:SS format must be between 00 and 59.',
      );
    }
    const total = minutes * 60 + seconds;
    if (total > 86_400) {
      throw new LibraryError(
        'INVALID_INPUT',
        'Seek position cannot exceed 86400 seconds.',
      );
    }
    return total;
  }

  const [hours, minutes, seconds] = numbers;
  if (minutes >= 60 || seconds >= 60) {
    throw new LibraryError(
      'INVALID_INPUT',
      'Minutes and seconds in HH:MM:SS format must be between 00 and 59.',
    );
  }

  const total = hours * 3600 + minutes * 60 + seconds;
  if (total > 86_400) {
    throw new LibraryError(
      'INVALID_INPUT',
      'Seek position cannot exceed 86400 seconds.',
    );
  }
  return total;
}
