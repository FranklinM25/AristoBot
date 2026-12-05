import {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  GuildMember,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';

import { handleLibraryCommandError } from '../../lib/discordErrorHandler';
import { playerManager } from '../../lib/playerManager';
import {
  formatTrackArtists,
  getUniqueArtists,
  getUniqueGenres,
  searchTracks,
} from '../../lib/trackSearch';
import { BaseCommand } from '../../types';

function shuffleTracks<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function formatFilterSummary(artist: string, genre: string): string {
  const parts: string[] = [];
  if (artist) parts.push(`artist: **${artist}**`);
  if (genre) parts.push(`genre: **${genre}**`);
  return parts.length > 0 ? ` (${parts.join(', ')})` : '';
}

const playRandomCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('play-random')
    .setDescription(
      'Shuffle and queue all available tracks, optionally filtered by artist or genre.',
    )
    .addStringOption((option) =>
      option
        .setName('artist')
        .setDescription('Filter tracks by artist (optional)')
        .setAutocomplete(true)
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName('genre')
        .setDescription('Filter tracks by genre (optional)')
        .setAutocomplete(true)
        .setRequired(false),
    ),

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const focused = interaction.options.getFocused(true);

    if (focused.name === 'artist') {
      const artists = await getUniqueArtists(String(focused.value));
      await interaction.respond(
        artists.slice(0, 25).map((artist) => ({
          name: artist.slice(0, 100),
          value: artist.slice(0, 100),
        })),
      );
      return;
    }

    if (focused.name === 'genre') {
      const genres = await getUniqueGenres(String(focused.value));
      await interaction.respond(
        genres.slice(0, 25).map((genre) => ({
          name: genre.slice(0, 100),
          value: genre.slice(0, 100),
        })),
      );
    }
  },

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.inGuild() || !interaction.guildId) {
      await interaction.reply({
        content: '⚠️ This command can only be used inside a server.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const member = interaction.member as GuildMember | null;
    const voiceChannel = member?.voice?.channel;

    if (!voiceChannel) {
      await interaction.reply({
        content:
          '🎙️ You must be connected to a voice channel to use `/play-random`.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const artistFilter = interaction.options.getString('artist')?.trim() ?? '';
    const genreFilter = interaction.options.getString('genre')?.trim() ?? '';

    await interaction.deferReply();

    try {
      const matches = await searchTracks('', Number.MAX_SAFE_INTEGER, {
        artist: artistFilter || undefined,
        genre: genreFilter || undefined,
      });
      const readyTracks = matches.filter((t) => t.status === 'ready');
      const filterSummary = formatFilterSummary(artistFilter, genreFilter);

      if (readyTracks.length === 0) {
        await interaction.editReply(
          `⚠️ No ready tracks found${filterSummary} to play.`,
        );
        return;
      }

      const shuffled = shuffleTracks(readyTracks);
      const result = await playerManager.enqueueAndPlay({
        guildId: interaction.guildId,
        channel: voiceChannel,
        tracks: shuffled,
        requestedById: interaction.user.id,
      });

      const firstTrack = shuffled[0];
      if (result.startedImmediately) {
        await interaction.editReply(
          `🔀 Shuffled **${shuffled.length}** track(s)${filterSummary} and started playing in **${voiceChannel.name}**. Starting with **${firstTrack.title}** — *${formatTrackArtists(firstTrack)}*.`,
        );
      } else {
        await interaction.editReply(
          `🔀 Shuffled and added **${shuffled.length}** track(s)${filterSummary} to the queue.`,
        );
      }
    } catch (error) {
      const handled = await handleLibraryCommandError(interaction, error);
      if (!handled) throw error;
    }
  },
};

export default playRandomCommand;
