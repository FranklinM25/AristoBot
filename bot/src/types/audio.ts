import { Readable } from 'node:stream';
import {
  AudioPlayer,
  AudioResource,
  StreamType,
  VoiceConnection,
} from '@discordjs/voice';
import { Track } from './library';

export type LibraryErrorCode =
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'ALREADY_EXISTS'
  | 'CORRUPT_LIBRARY'
  | 'IO_ERROR';

export interface AudioStreamOptions {
  seekSec?: number;
}

export interface AudioStreamResult {
  stream: Readable;
  inputType: StreamType;
}

export interface AudioProvider {
  getAudioStream(
    track: Track,
    options?: AudioStreamOptions,
  ): Promise<AudioStreamResult>;
}

export interface CreateLocalTrackInput {
  id?: string;
  title: string;
  artists: string[];
  genres?: string[];
  durationSec?: number | null;
  fileName: string;
  markPendingMetadata?: boolean;
}

export interface QueuedTrack {
  track: Track;
  requestedById: string;
}

export interface QueueSnapshot {
  voiceChannelId: string | null;
  current: QueuedTrack | null;
  queue: QueuedTrack[];
  elapsedSec: number;
  elapsedMs: number;
  durationMs: number | null;
  isPaused: boolean;
}

export interface GuildPlaybackState {
  guildId: string;
  voiceChannelId: string | null;
  connection: VoiceConnection | null;
  player: AudioPlayer;
  current: QueuedTrack | null;
  currentResource: AudioResource | null;
  seekOffsetMs: number;
  queue: QueuedTrack[];
  idleTimer: NodeJS.Timeout | null;
  onTrackStart?: (item: QueuedTrack, isFirstInBatch: boolean) => void;
}
