import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

import { AudioProvider, Track } from '../types';
import { LibraryError } from './libraryErrors';
import { pathsConfig } from './libraryStore';

export class LocalAudioProvider implements AudioProvider {
  async getAudioStream(track: Track): Promise<Readable> {
    if (track.source.kind !== 'local') {
      throw new LibraryError(
        'INVALID_INPUT',
        `Track "${track.id}" does not have a local source (received: ${track.source.kind}).`,
      );
    }

    const fullPath = path.resolve(
      pathsConfig.projectRoot,
      track.source.relativePath,
    );
    const normalizedTracksRoot = path.resolve(pathsConfig.tracksDir);

    // Prevent path traversal outside media/tracks
    if (!fullPath.startsWith(normalizedTracksRoot)) {
      throw new LibraryError(
        'INVALID_INPUT',
        'Audio file path is outside the allowed directory.',
      );
    }

    try {
      await fs.promises.access(fullPath, fs.constants.R_OK);
    } catch {
      throw new LibraryError(
        'NOT_FOUND',
        `Audio file not found on disk: ${track.source.relativePath}`,
      );
    }

    return fs.createReadStream(fullPath);
  }
}
