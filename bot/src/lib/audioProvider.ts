import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { PassThrough, Readable } from 'node:stream';

import { StreamType } from '@discordjs/voice';
import ffmpegPath from 'ffmpeg-static';

import {
  AudioProvider,
  AudioStreamOptions,
  AudioStreamResult,
  Track,
} from '../types';
import { LibraryError } from './libraryErrors';
import { resolveLocalTrackPath } from './libraryStore';

/**
 * Spawns FFmpeg to decode a local audio file starting at `seekSec` and encode it
 * directly as a 48 kHz stereo Ogg/Opus stream (`StreamType.OggOpus`), avoiding
 * the need for a native/WASM Opus encoder package in Node.js.
 */
function createSeekedOpusStream(filePath: string, seekSec: number): Readable {
  const resolvedFfmpegPath =
    process.env.FFMPEG_PATH?.trim() || ffmpegPath || 'ffmpeg';

  const output = new PassThrough();
  let destroyedByConsumer = false;
  let stderrText = '';

  const proc = spawn(
    resolvedFfmpegPath,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-analyzeduration',
      '0',
      '-i',
      filePath,
      '-ss',
      String(seekSec),
      '-acodec',
      'libopus',
      '-f',
      'opus',
      '-ar',
      '48000',
      '-ac',
      '2',
      'pipe:1',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );

  proc.stderr.on('data', (chunk: Buffer) => {
    if (stderrText.length < 2048) {
      stderrText += chunk.toString('utf8');
    }
  });

  proc.on('error', (error) => {
    if (!destroyedByConsumer && !output.destroyed) {
      output.destroy(
        new LibraryError(
          'IO_ERROR',
          `Failed to launch FFmpeg for seeking: ${error.message}`,
        ),
      );
    }
  });

  proc.stdout.on('error', (error) => {
    if (!destroyedByConsumer && !output.destroyed) {
      output.destroy(error);
    }
  });

  proc.on('close', (code) => {
    if (destroyedByConsumer || output.destroyed) return;
    if (code !== null && code !== 0) {
      const detail = stderrText.trim();
      output.destroy(
        new LibraryError(
          'IO_ERROR',
          detail
            ? `FFmpeg failed while seeking: ${detail}`
            : `FFmpeg exited with code ${code} while seeking.`,
        ),
      );
    }
  });

  output.on('close', () => {
    if (proc.exitCode === null && !proc.killed) {
      destroyedByConsumer = true;
      proc.kill('SIGKILL');
    }
  });

  proc.stdout.pipe(output);
  return output;
}

export class LocalAudioProvider implements AudioProvider {
  async getAudioStream(
    track: Track,
    options?: AudioStreamOptions,
  ): Promise<AudioStreamResult> {
    const fullPath = resolveLocalTrackPath(track);

    try {
      await fs.promises.access(fullPath, fs.constants.R_OK);
    } catch {
      throw new LibraryError(
        'NOT_FOUND',
        `Audio file not found on disk: ${fullPath}`,
      );
    }

    const seekSec = Math.max(0, Math.floor(options?.seekSec ?? 0));
    if (seekSec > 0) {
      return {
        stream: createSeekedOpusStream(fullPath, seekSec),
        inputType: StreamType.OggOpus,
      };
    }

    return {
      stream: fs.createReadStream(fullPath),
      inputType: StreamType.Arbitrary,
    };
  }
}
