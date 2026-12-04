import {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';

import { handleLibraryCommandError } from '../../lib/discordErrorHandler';
import { updateTrackMetadata } from '../../lib/trackScanner';
import {
  buildCommaAutocompleteChoices,
  findTrackByIdOrQuery,
  formatTrackArtists,
  getUniqueArtists,
  getUniqueGenres,
  searchTracks,
} from '../../lib/trackSearch';
import { normalizeTagList, validateDurationSec } from '../../lib/validators';
import { BaseCommand } from '../../types';

const trackEditCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('track-edit')
    .setDescription(
      'Edit title, artists, genres, or duration for a registered track.',
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((option) =>
      option
        .setName('cancion')
        .setDescription('Search track by title, artist, genre, or ID')
        .setAutocomplete(true)
        .setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('autores')
        .setDescription('Artist(s), comma-separated (optional)')
        .setAutocomplete(true)
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName('generos')
        .setDescription('Genre(s), comma-separated (optional)')
        .setAutocomplete(true)
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName('titulo')
        .setDescription('New track title (optional)')
        .setMaxLength(120)
        .setRequired(false),
    )
    .addIntegerOption((option) =>
      option
        .setName('duracion')
        .setDescription('Duration in seconds (optional)')
        .setMinValue(1)
        .setMaxValue(86_400)
        .setRequired(false),
    ),

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const focused = interaction.options.getFocused(true);

    if (focused.name === 'cancion') {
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

    if (focused.name === 'autores') {
      const artists = await getUniqueArtists();
      await interaction.respond(
        buildCommaAutocompleteChoices(String(focused.value), artists, 25),
      );
      return;
    }

    if (focused.name === 'generos') {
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

    const query = interaction.options.getString('cancion', true);
    const track = await findTrackByIdOrQuery(query);

    if (!track) {
      await interaction.reply({
        content: `⚠️ No track found matching \`${query}\`.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const rawTitle = interaction.options.getString('titulo');
    const rawArtists = interaction.options.getString('autores');
    const rawGenres = interaction.options.getString('generos');
    const rawDuration = interaction.options.getInteger('duracion');

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const durationSec =
        rawDuration !== null && rawDuration !== undefined
          ? validateDurationSec(rawDuration)
          : undefined;

      const artists =
        rawArtists !== null
          ? normalizeTagList(rawArtists, 'autores', {
              minItems: 1,
              maxItems: 10,
            })
          : undefined;

      const genres =
        rawGenres !== null
          ? normalizeTagList(rawGenres, 'generos', {
              minItems: 0,
              maxItems: 8,
            })
          : undefined;

      const updated = await updateTrackMetadata(track.id, {
        ...(rawTitle !== null ? { title: rawTitle } : {}),
        ...(artists !== undefined ? { artists } : {}),
        ...(genres !== undefined ? { genres } : {}),
        ...(durationSec !== undefined ? { durationSec } : {}),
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
          `• **Duration:** ${updated.durationSec !== null ? `${updated.durationSec}s` : 'Not set'}`,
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
