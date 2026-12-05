import { Readable } from 'node:stream';

import {
  AudioPlayerStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
  NoSubscriberBehavior,
  VoiceConnection,
  VoiceConnectionStatus,
} from '@discordjs/voice';
import { VoiceBasedChannel } from 'discord.js';
import ffmpegPath from 'ffmpeg-static';

import {
  AudioProvider,
  GuildPlaybackState,
  QueuedTrack,
  QueueSnapshot,
  Track,
} from '../types';
import { LocalAudioProvider } from './audioProvider';
import { LibraryError } from './libraryErrors';

class PlayerManager {
  private readonly states = new Map<string, GuildPlaybackState>();
  private readonly provider: AudioProvider;

  constructor(provider: AudioProvider = new LocalAudioProvider()) {
    this.provider = provider;
  }

  private getOrCreateState(guildId: string): GuildPlaybackState {
    const existing = this.states.get(guildId);
    if (existing) return existing;

    const player = createAudioPlayer({
      behaviors: {
        noSubscriber: NoSubscriberBehavior.Pause,
      },
    });

    const state: GuildPlaybackState = {
      guildId,
      voiceChannelId: null,
      connection: null,
      player,
      current: null,
      queue: [],
      startedAtMs: null,
      idleTimer: null,
    };

    player.on(AudioPlayerStatus.Idle, () => {
      void this.handleTrackFinished(guildId);
    });

    player.on('error', (error) => {
      console.error(`[AudioPlayer error in guild ${guildId}]:`, error);
      void this.handleTrackFinished(guildId);
    });

    this.states.set(guildId, state);
    return state;
  }

  private isActivelyConnected(state: GuildPlaybackState): boolean {
    return Boolean(
      state.connection &&
      state.connection.state.status !== VoiceConnectionStatus.Destroyed &&
      state.voiceChannelId !== null,
    );
  }

  private assertSameVoiceChannel(
    state: GuildPlaybackState,
    voiceChannelId: string | undefined,
    actionLabel: string,
  ): void {
    if (
      this.isActivelyConnected(state) &&
      state.voiceChannelId &&
      voiceChannelId !== state.voiceChannelId
    ) {
      throw new LibraryError(
        'INVALID_INPUT',
        `You must be in <#${state.voiceChannelId}> to ${actionLabel}.`,
      );
    }
  }

  private clearIdleTimer(state: GuildPlaybackState): void {
    if (state.idleTimer) {
      clearTimeout(state.idleTimer);
      state.idleTimer = null;
    }
  }

  private scheduleIdleDisconnect(
    state: GuildPlaybackState,
    delayMs = 30_000,
  ): void {
    this.clearIdleTimer(state);
    state.idleTimer = setTimeout(() => {
      if (!state.current && state.queue.length === 0) {
        this.disconnect(state.guildId);
      }
    }, delayMs);
  }

  private async ensureVoiceConnection(
    channel: VoiceBasedChannel,
    state: GuildPlaybackState,
  ): Promise<VoiceConnection> {
    if (!channel.joinable) {
      throw new LibraryError(
        'IO_ERROR',
        'Missing permissions to join or speak in that voice channel.',
      );
    }

    this.clearIdleTimer(state);

    const adapterCreator = channel.guild.voiceAdapterCreator;

    if (
      state.connection &&
      state.connection.state.status !== VoiceConnectionStatus.Destroyed &&
      state.voiceChannelId === channel.id
    ) {
      state.connection.subscribe(state.player);
      return state.connection;
    }

    if (
      state.connection &&
      state.connection.state.status !== VoiceConnectionStatus.Destroyed
    ) {
      state.connection.destroy();
    }

    const connection = joinVoiceChannel({
      channelId: channel.id,
      guildId: channel.guild.id,
      adapterCreator,
      selfDeaf: true,
    });

    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        if (connection.state.status !== VoiceConnectionStatus.Destroyed) {
          connection.destroy();
        }
        state.connection = null;
        state.voiceChannelId = null;
        state.current = null;
        state.queue = [];
      }
    });

    connection.on(VoiceConnectionStatus.Destroyed, () => {
      if (state.connection === connection) {
        state.connection = null;
        state.voiceChannelId = null;
      }
    });

    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 15_000);
    } catch {
      connection.destroy();
      throw new LibraryError(
        'IO_ERROR',
        'Timed out while establishing a voice connection with Discord.',
      );
    }

    connection.subscribe(state.player);
    state.connection = connection;
    state.voiceChannelId = channel.id;
    return connection;
  }

  private async playNextInQueue(
    guildId: string,
    isFirstInBatch = false,
  ): Promise<void> {
    const state = this.getOrCreateState(guildId);
    const nextItem = state.queue.shift() ?? null;

    if (!nextItem) {
      state.current = null;
      state.startedAtMs = null;
      this.scheduleIdleDisconnect(state);
      return;
    }

    const stream: Readable = await this.provider.getAudioStream(nextItem.track);

    const resource = createAudioResource(stream, {
      inlineVolume: false,
    });

    // Ensure ffmpeg-static binary is exposed if no custom FFMPEG_PATH is set
    if (ffmpegPath && process.env.FFMPEG_PATH === undefined) {
      process.env.FFMPEG_PATH = ffmpegPath;
    }

    state.current = nextItem;
    state.startedAtMs = Date.now();
    this.clearIdleTimer(state);
    state.player.play(resource);

    if (state.onTrackStart) {
      state.onTrackStart(nextItem, isFirstInBatch);
    }
  }

  private async handleTrackFinished(guildId: string): Promise<void> {
    const state = this.getOrCreateState(guildId);
    state.current = null;
    state.startedAtMs = null;

    try {
      await this.playNextInQueue(guildId, false);
    } catch (error) {
      console.error(`[Error advancing queue in guild ${guildId}]:`, error);
      this.scheduleIdleDisconnect(state);
    }
  }

  async enqueueAndPlay(params: {
    guildId: string;
    channel: VoiceBasedChannel;
    tracks: Track[];
    requestedById: string;
    onTrackStart?: (item: QueuedTrack, isFirstInBatch: boolean) => void;
  }): Promise<{ startedImmediately: boolean; queuedCount: number }> {
    const readyTracks = params.tracks.filter((t) => t.status === 'ready');
    if (readyTracks.length === 0) {
      throw new LibraryError(
        'INVALID_INPUT',
        'There are no ready tracks available to play.',
      );
    }

    const state = this.getOrCreateState(params.guildId);

    // Do not switch voice channels or queue tracks while active in another channel
    if (
      this.isActivelyConnected(state) &&
      state.voiceChannelId !== params.channel.id &&
      (state.current !== null || state.queue.length > 0)
    ) {
      throw new LibraryError(
        'INVALID_INPUT',
        `I am already playing in <#${state.voiceChannelId}> and cannot switch channels or add to the queue right now.`,
      );
    }

    if (params.onTrackStart) {
      state.onTrackStart = params.onTrackStart;
    }

    await this.ensureVoiceConnection(params.channel, state);

    const wasIdle =
      !state.current &&
      state.queue.length === 0 &&
      state.player.state.status !== AudioPlayerStatus.Playing;

    for (const track of readyTracks) {
      state.queue.push({
        track,
        requestedById: params.requestedById,
      });
    }

    if (wasIdle) {
      await this.playNextInQueue(params.guildId, true);
      return {
        startedImmediately: true,
        queuedCount: readyTracks.length,
      };
    }

    return {
      startedImmediately: false,
      queuedCount: readyTracks.length,
    };
  }

  skip(guildId: string, requesterVoiceChannelId?: string): QueuedTrack {
    const state = this.states.get(guildId);
    if (!state || !state.current) {
      throw new LibraryError(
        'NOT_FOUND',
        'No track is currently playing in this server.',
      );
    }

    this.assertSameVoiceChannel(
      state,
      requesterVoiceChannelId,
      'skip the current track',
    );

    const skipped = state.current;
    // Stopping the player triggers AudioPlayerStatus.Idle -> playNextInQueue
    state.player.stop(true);
    return skipped;
  }

  disconnect(guildId: string, requesterVoiceChannelId?: string): boolean {
    const state = this.states.get(guildId);
    if (!state) return false;

    if (requesterVoiceChannelId !== undefined) {
      this.assertSameVoiceChannel(
        state,
        requesterVoiceChannelId,
        'stop playback and disconnect the bot',
      );
    }

    this.clearIdleTimer(state);
    state.queue = [];
    state.current = null;
    state.startedAtMs = null;

    state.player.stop(true);

    if (
      state.connection &&
      state.connection.state.status !== VoiceConnectionStatus.Destroyed
    ) {
      state.connection.destroy();
    }

    state.connection = null;
    state.voiceChannelId = null;
    return true;
  }

  getVoiceChannelId(guildId: string): string | null {
    const state = this.states.get(guildId);
    if (!state || !this.isActivelyConnected(state)) {
      return null;
    }
    return state.voiceChannelId;
  }

  getElapsedSeconds(guildId: string): number {
    const state = this.states.get(guildId);
    if (!state || !state.current || state.startedAtMs === null) {
      return 0;
    }
    return Math.max(0, Math.floor((Date.now() - state.startedAtMs) / 1000));
  }

  getQueueSnapshot(guildId: string): QueueSnapshot {
    const state = this.states.get(guildId);
    if (!state) {
      return {
        voiceChannelId: null,
        current: null,
        queue: [],
        elapsedSec: 0,
      };
    }

    return {
      voiceChannelId: this.isActivelyConnected(state)
        ? state.voiceChannelId
        : null,
      current: state.current,
      queue: [...state.queue],
      elapsedSec: this.getElapsedSeconds(guildId),
    };
  }
}

export const playerManager = new PlayerManager();
