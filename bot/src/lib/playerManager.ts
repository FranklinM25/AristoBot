import {
  AudioPlayerStatus,
  AudioResource,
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
import { formatDuration } from './trackSearch';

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
      currentResource: null,
      seekOffsetMs: 0,
      queue: [],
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
        state.currentResource = null;
        state.seekOffsetMs = 0;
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

  private async createTrackResource(
    track: Track,
    seekSec = 0,
  ): Promise<AudioResource> {
    // Ensure ffmpeg-static binary is exposed if no custom FFMPEG_PATH is set
    if (ffmpegPath && process.env.FFMPEG_PATH === undefined) {
      process.env.FFMPEG_PATH = ffmpegPath;
    }

    const { stream, inputType } = await this.provider.getAudioStream(track, {
      seekSec,
    });

    return createAudioResource(stream, {
      inputType,
      inlineVolume: false,
    });
  }

  private async playNextInQueue(
    guildId: string,
    isFirstInBatch = false,
  ): Promise<void> {
    const state = this.getOrCreateState(guildId);
    const nextItem = state.queue.shift() ?? null;

    if (!nextItem) {
      state.current = null;
      state.currentResource = null;
      state.seekOffsetMs = 0;
      this.scheduleIdleDisconnect(state);
      return;
    }

    const resource = await this.createTrackResource(nextItem.track, 0);

    state.current = nextItem;
    state.currentResource = resource;
    state.seekOffsetMs = 0;
    this.clearIdleTimer(state);
    state.player.play(resource);

    if (state.onTrackStart) {
      state.onTrackStart(nextItem, isFirstInBatch);
    }
  }

  private async handleTrackFinished(guildId: string): Promise<void> {
    const state = this.getOrCreateState(guildId);
    state.current = null;
    state.currentResource = null;
    state.seekOffsetMs = 0;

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
      state.player.state.status === AudioPlayerStatus.Idle;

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

  private isPlayerPaused(state: GuildPlaybackState): boolean {
    return (
      state.player.state.status === AudioPlayerStatus.Paused ||
      state.player.state.status === AudioPlayerStatus.AutoPaused
    );
  }

  /**
   * Pauses active playback for the guild without clearing the queue or
   * disconnecting from the voice channel.
   */
  pause(
    guildId: string,
    requesterVoiceChannelId?: string,
  ): { item: QueuedTrack; alreadyPaused: boolean } {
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
      'pause playback',
    );

    if (this.isPlayerPaused(state)) {
      return { item: state.current, alreadyPaused: true };
    }

    state.player.pause(true);
    return { item: state.current, alreadyPaused: false };
  }

  /**
   * Resumes paused playback for the guild.
   */
  resume(
    guildId: string,
    requesterVoiceChannelId?: string,
  ): { item: QueuedTrack; alreadyPlaying: boolean } {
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
      'resume playback',
    );

    if (!this.isPlayerPaused(state)) {
      return { item: state.current, alreadyPlaying: true };
    }

    state.player.unpause();
    return { item: state.current, alreadyPlaying: false };
  }

  /**
   * Seeks the currently playing track to an exact position in seconds (`0 <= targetSec < durationSec`).
   */
  async seek(
    guildId: string,
    targetSec: number,
    requesterVoiceChannelId?: string,
  ): Promise<{ item: QueuedTrack; positionSec: number }> {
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
      'seek in the current track',
    );

    if (!Number.isInteger(targetSec) || targetSec < 0) {
      throw new LibraryError(
        'INVALID_INPUT',
        'Seek position must be a non-negative integer number of seconds.',
      );
    }

    const durationSec = state.current.track.durationSec;
    if (durationSec !== null && targetSec >= durationSec) {
      throw new LibraryError(
        'INVALID_INPUT',
        `Position ${formatDuration(targetSec)} must be shorter than the track duration (${formatDuration(durationSec)}). Use \`/skip\` to move to the next track.`,
      );
    }

    const targetItem = state.current;
    const resource = await this.createTrackResource(targetItem.track, targetSec);

    // Guard against concurrent skip/stop while the stream was initializing
    if (state.current !== targetItem) {
      resource.playStream.destroy();
      throw new LibraryError(
        'NOT_FOUND',
        'The active track changed before seeking completed.',
      );
    }

    state.currentResource = resource;
    state.seekOffsetMs = targetSec * 1000;
    this.clearIdleTimer(state);
    state.player.play(resource);

    return {
      item: targetItem,
      positionSec: targetSec,
    };
  }

  /**
   * Removes all queued occurrences of `trackId` across all guilds and stops
   * any active stream playing that track so its file handle can be released.
   */
  removeTrackFromAllQueues(trackId: string): {
    removedQueuedCount: number;
    stoppedCurrentCount: number;
  } {
    let removedQueuedCount = 0;
    let stoppedCurrentCount = 0;

    for (const state of this.states.values()) {
      const beforeLength = state.queue.length;
      if (beforeLength > 0) {
        state.queue = state.queue.filter((item) => item.track.id !== trackId);
        removedQueuedCount += beforeLength - state.queue.length;
      }

      if (state.current?.track.id === trackId) {
        state.player.stop(true);
        stoppedCurrentCount += 1;
      }
    }

    return { removedQueuedCount, stoppedCurrentCount };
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
    state.currentResource = null;
    state.seekOffsetMs = 0;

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

  /**
   * Returns exact elapsed playback milliseconds for the active track,
   * derived from `seekOffsetMs + AudioResource.playbackDuration` and clamped
   * to the track's known duration.
   */
  getElapsedMs(guildId: string): number {
    const state = this.states.get(guildId);
    if (!state || !state.current) {
      return 0;
    }
    const rawMs =
      state.seekOffsetMs + (state.currentResource?.playbackDuration ?? 0);
    const durationSec = state.current.track.durationSec;
    if (durationSec !== null) {
      return Math.min(Math.max(0, rawMs), durationSec * 1000);
    }
    return Math.max(0, rawMs);
  }

  getElapsedSeconds(guildId: string): number {
    return Math.floor(this.getElapsedMs(guildId) / 1000);
  }

  getQueueSnapshot(guildId: string): QueueSnapshot {
    const state = this.states.get(guildId);
    if (!state) {
      return {
        voiceChannelId: null,
        current: null,
        queue: [],
        elapsedSec: 0,
        elapsedMs: 0,
        durationMs: null,
        isPaused: false,
      };
    }

    const elapsedMs = this.getElapsedMs(guildId);
    const durationSec = state.current?.track.durationSec ?? null;

    return {
      voiceChannelId: this.isActivelyConnected(state)
        ? state.voiceChannelId
        : null,
      current: state.current,
      queue: [...state.queue],
      elapsedSec: Math.floor(elapsedMs / 1000),
      elapsedMs,
      durationMs: durationSec !== null ? durationSec * 1000 : null,
      isPaused: Boolean(state.current) && this.isPlayerPaused(state),
    };
  }
}

export const playerManager = new PlayerManager();
