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
 * Resumes a paused track in the guild's active voice channel.
 */
const resumeCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('resume')
    .setDescription('Resume playback of the paused track.'),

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
        content: `🎙️ You must be in <#${activeChannelId}> to resume playback.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    try {
      const { item, alreadyPlaying } = playerManager.resume(
        interaction.guildId,
        memberChannelId,
      );

      if (alreadyPlaying) {
        await interaction.reply({
          content: 'ℹ️ Playback is not paused.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await interaction.reply(
        `▶️ Resumed **${item.track.title}** — *${formatTrackArtists(item.track)}*.`,
      );
    } catch (error) {
      const handled = await handleLibraryCommandError(interaction, error);
      if (!handled) throw error;
    }
  },
};

export default resumeCommand;
