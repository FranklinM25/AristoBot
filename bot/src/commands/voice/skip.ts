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

const skipCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('skip')
    .setDescription('Skip to the next track in the queue.'),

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
        content: `🎙️ You must be in <#${activeChannelId}> to skip tracks.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    try {
      const skipped = playerManager.skip(interaction.guildId, memberChannelId);
      await interaction.reply(
        `⏭️ Skipped **${skipped.track.title}** — *${formatTrackArtists(skipped.track)}*.`,
      );
    } catch (error) {
      const handled = await handleLibraryCommandError(interaction, error);
      if (!handled) throw error;
    }
  },
};

export default skipCommand;
