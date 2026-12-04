import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import {
  ActionRowBuilder,
  ChatInputCommandInteraction,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

import { handleLibraryCommandError } from '../../lib/discordErrorHandler';
import { LibraryError } from '../../lib/libraryErrors';
import {
  createLocalTrack,
  ensureMediaDirectories,
  pathsConfig,
} from '../../lib/libraryStore';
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
        .setName('archivo')
        .setDescription('Audio file in .mp3 format')
        .setRequired(true),
    ),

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

    const attachment = interaction.options.getAttachment('archivo', true);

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

    const modalId = `track_upload_modal_${interaction.id}`;
    const defaultTitle = path
      .basename(attachment.name, path.extname(attachment.name))
      .slice(0, 100);

    const modal = new ModalBuilder()
      .setCustomId(modalId)
      .setTitle('Register new track');

    const titleInput = new TextInputBuilder()
      .setCustomId('track_title')
      .setLabel('Track title')
      .setStyle(TextInputStyle.Short)
      .setValue(defaultTitle)
      .setMaxLength(120)
      .setRequired(true);

    const artistInput = new TextInputBuilder()
      .setCustomId('track_artist')
      .setLabel('Author or artist')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('e.g., Linkin Park')
      .setMaxLength(120)
      .setRequired(true);

    const durationInput = new TextInputBuilder()
      .setCustomId('track_duration')
      .setLabel('Duration in seconds (optional)')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('e.g., 215')
      .setMaxLength(6)
      .setRequired(false);

    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(titleInput),
      new ActionRowBuilder<TextInputBuilder>().addComponents(artistInput),
      new ActionRowBuilder<TextInputBuilder>().addComponents(durationInput),
    );

    await interaction.showModal(modal);

    let modalSubmission;
    try {
      modalSubmission = await interaction.awaitModalSubmit({
        filter: (i) =>
          i.customId === modalId && i.user.id === interaction.user.id,
        time: 5 * 60 * 1000, // 5 minutes to submit
      });
    } catch {
      // Modal dismissed or timed out
      return;
    }

    await modalSubmission.deferReply({ flags: MessageFlags.Ephemeral });

    const title = modalSubmission.fields.getTextInputValue('track_title');
    const artist = modalSubmission.fields.getTextInputValue('track_artist');
    const rawDuration = modalSubmission.fields
      .getTextInputValue('track_duration')
      .trim();

    let durationSec: number | null = null;
    if (rawDuration) {
      const parsed = Number(rawDuration);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        await modalSubmission.editReply({
          content:
            '⚠️ Duration must be a positive integer number of seconds (e.g., `180`).',
        });
        return;
      }
      durationSec = parsed;
    }

    const trackId = `trk_${crypto.randomUUID().slice(0, 8)}`;
    const fileName = `${trackId}.mp3`;
    const destinationPath = path.join(pathsConfig.tracksDir, fileName);

    try {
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
        artist,
        durationSec,
        fileName,
        markPendingMetadata: false,
      });

      await modalSubmission.editReply({
        content: [
          '✅ **Track registered**',
          `• **ID:** \`${savedTrack.id}\``,
          `• **Title:** ${savedTrack.title}`,
          `• **Artist:** ${savedTrack.artist}`,
          `• **File:** \`${savedTrack.source.kind === 'local' ? savedTrack.source.relativePath : ''}\``,
        ].join('\n'),
      });
    } catch (error) {
      // Remove downloaded file if catalog registration fails
      await fs.unlink(destinationPath).catch(() => undefined);

      const handled = await handleLibraryCommandError(modalSubmission, error);
      if (!handled) {
        console.error(error);
        await modalSubmission.editReply({
          content: '❌ An unexpected error occurred while saving the track.',
        });
      }
    }
  },
};

export default trackUploadCommand;
