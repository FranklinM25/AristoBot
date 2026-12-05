import fs from 'node:fs';
import { Readable } from 'node:stream';

import { AudioProvider, Track } from '../types';
import { LibraryError } from './libraryErrors';
import { resolveLocalTrackPath } from './libraryStore';

export class LocalAudioProvider implements AudioProvider {
  async getAudioStream(track: Track): Promise<Readable> {
    const fullPath = resolveLocalTrackPath(track);

    try {
      await fs.promises.access(fullPath, fs.constants.R_OK);
    } catch {
      throw new LibraryError(
        'NOT_FOUND',
        `Audio file not found on disk: ${fullPath}`,
      );
    }

    return fs.createReadStream(fullPath);
  }
}
