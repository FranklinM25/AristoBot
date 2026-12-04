import {
  ChatInputCommandInteraction,
  GuildMember,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';

import { handleLibraryCommandError } from '../../lib/discordErrorHandler';
import { playerManager } from '../../lib/playerManager';
import { BaseCommand } from '../../types';

const stopCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('stop')
    .setDescription(
      'Stop playback, clear the queue, and disconnect the bot from voice.',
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
        content: `🎙️ You must be in <#${activeChannelId}> to stop playback.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    try {
      const disconnected = playerManager.disconnect(
        interaction.guildId,
        memberChannelId,
      );

      if (!disconnected) {
        await interaction.reply({
          content: 'ℹ️ The bot is not playing audio in this server.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await interaction.reply(
        '⏹️ Playback stopped and disconnected from the voice channel.',
      );
    } catch (error) {
      const handled = await handleLibraryCommandError(interaction, error);
      if (!handled) throw error;
    }
  },
};

export default stopCommand;
