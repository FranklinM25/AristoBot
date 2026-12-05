import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';

import { handleLibraryCommandError } from '../../lib/discordErrorHandler';
import { LibraryError } from '../../lib/libraryErrors';
import {
  createLocalTrack,
  ensureMediaDirectories,
  pathsConfig,
} from '../../lib/libraryStore';
import {
  buildCommaAutocompleteChoices,
  formatTrackArtists,
  getUniqueArtists,
  getUniqueGenres,
} from '../../lib/trackSearch';
import { normalizeTagList, validateDurationSec } from '../../lib/validators';
import { BaseCommand } from '../../types';

const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB

const trackUploadCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('track-upload')
    .setDescription(
      'Upload an .mp3 file and register its metadata in the catalog.',
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addAttachmentOption((option) =>
      option
        .setName('file')
        .setDescription('Audio file in .mp3 format')
        .setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('artists')
        .setDescription('Artist(s), comma-separated (e.g., Artist A, Artist B)')
        .setAutocomplete(true)
        .setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('genres')
        .setDescription(
          'Genre(s), comma-separated (optional, e.g., Rock, Indie)',
        )
        .setAutocomplete(true)
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName('title')
        .setDescription('Track title (defaults to file name if omitted)')
        .setMaxLength(120)
        .setRequired(false),
    )
    .addIntegerOption((option) =>
      option
        .setName('duration')
        .setDescription('Duration in seconds (optional)')
        .setMinValue(1)
        .setMaxValue(86_400)
        .setRequired(false),
    ),

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const focused = interaction.options.getFocused(true);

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
        content: '🚫 Only administrators can upload tracks.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const attachment = interaction.options.getAttachment('file', true);

    if (!attachment.name.toLowerCase().endsWith('.mp3')) {
      await interaction.reply({
        content: '⚠️ File must have a `.mp3` extension.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (attachment.size > MAX_FILE_SIZE_BYTES) {
      await interaction.reply({
        content: '⚠️ File exceeds the 25 MB size limit.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const rawArtists = interaction.options.getString('artists', true);
    const rawGenres = interaction.options.getString('genres') ?? '';
    const customTitle = interaction.options.getString('title');
    const rawDuration = interaction.options.getInteger('duration');

    const defaultTitle = path
      .basename(attachment.name, path.extname(attachment.name))
      .slice(0, 120);
    const title = (customTitle ?? defaultTitle).trim() || defaultTitle;

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const trackId = `trk_${crypto.randomUUID().slice(0, 8)}`;
    const fileName = `${trackId}.mp3`;
    const destinationPath = path.join(pathsConfig.tracksDir, fileName);

    try {
      const durationSec = validateDurationSec(rawDuration ?? null);
      const artists = normalizeTagList(rawArtists, 'artists', {
        minItems: 1,
        maxItems: 10,
      });
      const genres = normalizeTagList(rawGenres, 'genres', {
        minItems: 0,
        maxItems: 8,
      });

      await ensureMediaDirectories();

      const response = await fetch(attachment.url);
      if (!response.ok) {
        throw new LibraryError(
          'IO_ERROR',
          `Failed to download file from Discord (HTTP ${response.status}).`,
        );
      }

      const arrayBuffer = await response.arrayBuffer();
      await fs.writeFile(destinationPath, Buffer.from(arrayBuffer));

      const savedTrack = await createLocalTrack({
        id: trackId,
        title,
        artists,
        genres,
        durationSec,
        fileName,
        markPendingMetadata: false,
      });

      const genreText =
        savedTrack.genres.length > 0 ? savedTrack.genres.join(', ') : 'None';

      await interaction.editReply({
        content: [
          '✅ **Track registered**',
          `• **ID:** \`${savedTrack.id}\``,
          `• **Title:** ${savedTrack.title}`,
          `• **Artists:** ${formatTrackArtists(savedTrack)}`,
          `• **Genres:** ${genreText}`,
          `• **File:** \`${savedTrack.source.kind === 'local' ? savedTrack.source.relativePath : ''}\``,
        ].join('\n'),
      });
    } catch (error) {
      await fs.unlink(destinationPath).catch(() => undefined);

      const handled = await handleLibraryCommandError(interaction, error);
      if (!handled) {
        console.error(error);
        await interaction.editReply({
          content: '❌ An unexpected error occurred while saving the track.',
        });
      }
    }
  },
};

export default trackUploadCommand;
