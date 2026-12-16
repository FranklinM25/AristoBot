import {
  ChatInputCommandInteraction,
  GuildMember,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';

import { handleLibraryCommandError } from '../../lib/discordErrorHandler';
import { playerManager } from '../../lib/playerManager';
import { formatTrackArtists } from '../../lib/trackSearch';
import { BaseCommand } from '../../types';

/**
 * Pauses the currently playing track in the guild's voice channel
 * while preserving the remaining queue and voice connection.
 */
const pauseCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('pause')
    .setDescription(
      'Pause the current track without clearing the queue or disconnecting.',
    ),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.inGuild() || !interaction.guildId) {
      await interaction.reply({
        content: '⚠️ This command can only be used inside a server.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const activeChannelId = playerManager.getVoiceChannelId(
      interaction.guildId,
    );
    const guildMember =
      interaction.guild?.members.cache.get(interaction.user.id) ??
      (interaction.member as GuildMember | null);
    const memberChannelId = guildMember?.voice?.channelId ?? undefined;

    if (activeChannelId && memberChannelId !== activeChannelId) {
      await interaction.reply({
        content: `🎙️ You must be in <#${activeChannelId}> to pause playback.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    try {
      const { item, alreadyPaused } = playerManager.pause(
        interaction.guildId,
        memberChannelId,
      );

      if (alreadyPaused) {
        await interaction.reply({
          content: `⏸️ **${item.track.title}** is already paused. Use \`/resume\` to continue.`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await interaction.reply(
        `⏸️ Paused **${item.track.title}** — *${formatTrackArtists(item.track)}*. Use \`/resume\` to continue.`,
      );
    } catch (error) {
      const handled = await handleLibraryCommandError(interaction, error);
      if (!handled) throw error;
    }
  },
};

export default pauseCommand;
