import {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';

import { handleLibraryCommandError } from '../../lib/discordErrorHandler';
import { deleteTrackFromLibrary } from '../../lib/libraryStore';
import { playerManager } from '../../lib/playerManager';
import {
  findTrackByIdOrQuery,
  formatTrackArtists,
  searchTracks,
} from '../../lib/trackSearch';
import { BaseCommand } from '../../types';

/**
 * Administrator command that permanently deletes a track from local storage,
 * removes its metadata from `library.json`, and cleans playlist references.
 */
const trackDeleteCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('track-delete')
    .setDescription(
      'Permanently delete a track from disk, the catalog, and any playlists.',
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((option) =>
      option
        .setName('track')
        .setDescription('Search track by title, artist, genre, or ID')
        .setAutocomplete(true)
        .setRequired(true),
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
    }
  },

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (
      !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
    ) {
      await interaction.reply({
        content: '🚫 Only administrators can delete tracks.',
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

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const playbackImpact = playerManager.removeTrackFromAllQueues(track.id);
      if (playbackImpact.stoppedCurrentCount > 0) {
        await new Promise((resolve) => setTimeout(resolve, 150));
      }

      const result = await deleteTrackFromLibrary(track.id);

      const fileStatus = result.fileDeleted
        ? 'Deleted from disk'
        : result.fileMissing
          ? 'File was already missing on disk (catalog entry removed)'
          : 'No local file to delete';

      const details = [
        '🗑️ **Track deleted**',
        `• **ID:** \`${result.track.id}\``,
        `• **Title:** ${result.track.title}`,
        `• **Artists:** ${formatTrackArtists(result.track)}`,
        `• **Audio file:** ${fileStatus}`,
        `• **Playlists cleaned:** ${result.cleanedPlaylistsCount}`,
      ];

      if (
        playbackImpact.stoppedCurrentCount > 0 ||
        playbackImpact.removedQueuedCount > 0
      ) {
        details.push(
          `• **Active playback:** Stopped ${playbackImpact.stoppedCurrentCount} active stream(s) and removed ${playbackImpact.removedQueuedCount} queued item(s).`,
        );
      }

      await interaction.editReply({
        content: details.join('\n'),
      });
    } catch (error) {
      const handled = await handleLibraryCommandError(interaction, error);
      if (!handled) {
        console.error(error);
        await interaction.editReply({
          content: '❌ An unexpected error occurred while deleting the track.',
        });
      }
    }
  },
};

export default trackDeleteCommand;
