import {
  ActionRowBuilder,
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

import { handleLibraryCommandError } from '../../lib/discordErrorHandler';
import { updateTrackMetadata } from '../../lib/trackScanner';
import { findTrackByIdOrQuery, searchTracks } from '../../lib/trackSearch';
import { validateDurationSec } from '../../lib/validators';
import { BaseCommand } from '../../types';

const trackEditCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('track-edit')
    .setDescription(
      'Edit or complete title, artist, and duration for a registered track.',
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((option) =>
      option
        .setName('cancion')
        .setDescription('Search track by title, artist, or ID')
        .setAutocomplete(true)
        .setRequired(true),
    ),

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const focused = interaction.options.getFocused();
    const results = await searchTracks(focused, 25);

    await interaction.respond(
      results.map((track) => {
        const prefix = track.status === 'pending_metadata' ? '[Pending] ' : '';
        const label =
          `${prefix}${track.title} — ${track.artist} (${track.id})`.slice(
            0,
            100,
          );
        return {
          name: label,
          value: track.id,
        };
      }),
    );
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

    const modalId = `track_edit_modal_${interaction.id}`;

    const modal = new ModalBuilder()
      .setCustomId(modalId)
      .setTitle(`Edit: ${track.id}`.slice(0, 45));

    const titleInput = new TextInputBuilder()
      .setCustomId('track_title')
      .setLabel('Track title')
      .setStyle(TextInputStyle.Short)
      .setValue(track.title.slice(0, 120))
      .setMaxLength(120)
      .setRequired(true);

    const artistInput = new TextInputBuilder()
      .setCustomId('track_artist')
      .setLabel('Author or artist')
      .setStyle(TextInputStyle.Short)
      .setValue(track.artist.slice(0, 120))
      .setMaxLength(120)
      .setRequired(true);

    const durationInput = new TextInputBuilder()
      .setCustomId('track_duration')
      .setLabel('Duration in seconds (optional)')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('e.g., 194')
      .setMaxLength(6)
      .setRequired(false);

    if (track.durationSec !== null) {
      durationInput.setValue(String(track.durationSec));
    }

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
        time: 5 * 60 * 1000,
      });
    } catch {
      return;
    }

    await modalSubmission.deferReply({ flags: MessageFlags.Ephemeral });

    const newTitle = modalSubmission.fields.getTextInputValue('track_title');
    const newArtist = modalSubmission.fields.getTextInputValue('track_artist');
    const rawDuration = modalSubmission.fields
      .getTextInputValue('track_duration')
      .trim();

    try {
      let durationSec: number | null = null;
      if (rawDuration) {
        const parsed = Number(rawDuration);
        durationSec = validateDurationSec(parsed);
      }

      const updated = await updateTrackMetadata(track.id, {
        title: newTitle,
        artist: newArtist,
        durationSec,
        markReady: true,
      });

      await modalSubmission.editReply({
        content: [
          '✅ **Metadata updated**',
          `• **ID:** \`${updated.id}\``,
          `• **Title:** ${updated.title}`,
          `• **Artist:** ${updated.artist}`,
          `• **Duration:** ${updated.durationSec !== null ? `${updated.durationSec}s` : 'Not set'}`,
          `• **Status:** \`${updated.status}\``,
        ].join('\n'),
      });
    } catch (error) {
      const handled = await handleLibraryCommandError(modalSubmission, error);
      if (!handled) {
        console.error(error);
        await modalSubmission.editReply({
          content: '❌ An unexpected error occurred while updating the track.',
        });
      }
    }
  },
};

export default trackEditCommand;
