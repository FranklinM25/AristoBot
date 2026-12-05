import {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';

import { getAudioDurationSec } from '../../lib/audioMetadata';
import { handleLibraryCommandError } from '../../lib/discordErrorHandler';
import { resolveLocalTrackPath } from '../../lib/libraryStore';
import { updateTrackMetadata } from '../../lib/trackScanner';
import {
  buildCommaAutocompleteChoices,
  findTrackByIdOrQuery,
  formatDuration,
  formatTrackArtists,
  getUniqueArtists,
  getUniqueGenres,
  searchTracks,
} from '../../lib/trackSearch';
import { normalizeTagList } from '../../lib/validators';
import { BaseCommand } from '../../types';

const trackEditCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('track-edit')
    .setDescription(
      'Edit title, artists, or genres for a registered track (duration is recalculated automatically).',
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((option) =>
      option
        .setName('track')
        .setDescription('Search track by title, artist, genre, or ID')
        .setAutocomplete(true)
        .setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('artists')
        .setDescription('Artist(s), comma-separated (optional)')
        .setAutocomplete(true)
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName('genres')
        .setDescription('Genre(s), comma-separated (optional)')
        .setAutocomplete(true)
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName('title')
        .setDescription('New track title (optional)')
        .setMaxLength(120)
        .setRequired(false),
    ),

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const focused = interaction.options.getFocused(true);

    if (focused.name === 'track') {
      const results = await searchTracks(String(focused.value), 25);
      await interaction.respond(
        results.map((track) => {
          const prefix =
            track.status === 'pending_metadata' ? '[Pending] ' : '';
          const label =
            `${prefix}${track.title} — ${formatTrackArtists(track)} (${track.id})`.slice(
              0,
              100,
            );
          return {
            name: label,
            value: track.id,
          };
        }),
      );
      return;
    }

    if (focused.name === 'artists') {
      const artists = await getUniqueArtists();
      await interaction.respond(
        buildCommaAutocompleteChoices(String(focused.value), artists, 25),
      );
      return;
    }

    if (focused.name === 'genres') {
      const genres = await getUniqueGenres();
      await interaction.respond(
        buildCommaAutocompleteChoices(String(focused.value), genres, 25),
      );
    }
  },

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (
      !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
    ) {
      await interaction.reply({
        content: '🚫 Only administrators can edit track metadata.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const query = interaction.options.getString('track', true);
    const track = await findTrackByIdOrQuery(query);

    if (!track) {
      await interaction.reply({
        content: `⚠️ No track found matching \`${query}\`.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const rawTitle = interaction.options.getString('title');
    const rawArtists = interaction.options.getString('artists');
    const rawGenres = interaction.options.getString('genres');

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const detectedDuration =
        track.source.kind === 'local'
          ? await getAudioDurationSec(resolveLocalTrackPath(track))
          : null;

      const artists =
        rawArtists !== null
          ? normalizeTagList(rawArtists, 'artists', {
              minItems: 1,
              maxItems: 10,
            })
          : undefined;

      const genres =
        rawGenres !== null
          ? normalizeTagList(rawGenres, 'genres', {
              minItems: 0,
              maxItems: 8,
            })
          : undefined;

      const updated = await updateTrackMetadata(track.id, {
        ...(rawTitle !== null ? { title: rawTitle } : {}),
        ...(artists !== undefined ? { artists } : {}),
        ...(genres !== undefined ? { genres } : {}),
        ...(detectedDuration !== null ? { durationSec: detectedDuration } : {}),
        markReady: true,
      });

      const genreText =
        updated.genres.length > 0 ? updated.genres.join(', ') : 'None';

      await interaction.editReply({
        content: [
          '✅ **Metadata updated**',
          `• **ID:** \`${updated.id}\``,
          `• **Title:** ${updated.title}`,
          `• **Artists:** ${formatTrackArtists(updated)}`,
          `• **Genres:** ${genreText}`,
          `• **Duration:** ${updated.durationSec !== null ? `${formatDuration(updated.durationSec)} (${updated.durationSec}s)` : 'Not set'}`,
          `• **Status:** \`${updated.status}\``,
        ].join('\n'),
      });
    } catch (error) {
      const handled = await handleLibraryCommandError(interaction, error);
      if (!handled) {
        console.error(error);
        await interaction.editReply({
          content: '❌ An unexpected error occurred while updating the track.',
        });
      }
    }
  },
};

export default trackEditCommand;
