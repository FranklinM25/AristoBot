import { Readable } from 'node:stream';
import { AudioPlayer, VoiceConnection } from '@discordjs/voice';
import { Track } from './library';

export type LibraryErrorCode =
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'ALREADY_EXISTS'
  | 'CORRUPT_LIBRARY'
  | 'IO_ERROR';

export interface AudioProvider {
  getAudioStream(track: Track): Promise<Readable>;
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
  isPaused: boolean;
}

export interface GuildPlaybackState {
  guildId: string;
  voiceChannelId: string | null;
  connection: VoiceConnection | null;
  player: AudioPlayer;
  current: QueuedTrack | null;
  queue: QueuedTrack[];
  startedAtMs: number | null;
  pausedAtMs: number | null;
  accumulatedPausedMs: number;
  idleTimer: NodeJS.Timeout | null;
  onTrackStart?: (item: QueuedTrack, isFirstInBatch: boolean) => void;
}
