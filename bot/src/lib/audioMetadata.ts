import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import ffmpegPath from 'ffmpeg-static';

const execFileAsync = promisify(execFile);

const DURATION_REGEX = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/;
const MAX_DURATION_SEC = 86_400;

/**
 * Extracts an audio file's duration in whole seconds using `FFMPEG_PATH` or `ffmpeg-static`.
 * Returns `null` if the binary is unavailable or the duration cannot be parsed.
 */
export async function getAudioDurationSec(
  filePath: string,
): Promise<number | null> {
  const resolvedFfmpegPath =
    process.env.FFMPEG_PATH?.trim() || ffmpegPath || 'ffmpeg';

  let stderr: string;
  try {
    const result = await execFileAsync(resolvedFfmpegPath, ['-i', filePath], {
      windowsHide: true,
      timeout: 10_000,
    });
    stderr = result.stderr;
  } catch (error) {
    // `ffmpeg -i <file>` without an output file always exits non-zero while printing stream info to stderr
    const execError = error as { stderr?: string };
    stderr = typeof execError.stderr === 'string' ? execError.stderr : '';
  }

  const match = DURATION_REGEX.exec(stderr);
  if (!match) {
    return null;
  }

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);

  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    !Number.isFinite(seconds)
  ) {
    return null;
  }

  const totalSec = Math.round(hours * 3600 + minutes * 60 + seconds);
  if (totalSec <= 0 || totalSec > MAX_DURATION_SEC) {
    return null;
  }

  return totalSec;
}
