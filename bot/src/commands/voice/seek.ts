import {
  ChatInputCommandInteraction,
  GuildMember,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';

import { handleLibraryCommandError } from '../../lib/discordErrorHandler';
import { playerManager } from '../../lib/playerManager';
import { formatDuration, formatTrackArtists } from '../../lib/trackSearch';
import { parseSeekPosition } from '../../lib/validators';
import { BaseCommand } from '../../types';

/**
 * Seeks the currently playing track to an exact timestamp (`MM:SS`, `HH:MM:SS`, or seconds)
 * within the track's duration.
 */
const seekCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('seek')
    .setDescription(
      'Jump to an exact timestamp in the currently playing track.',
    )
    .addStringOption((option) =>
      option
        .setName('position')
        .setDescription(
          'Timestamp as MM:SS, HH:MM:SS, or seconds (e.g., 1:30 or 90)',
        )
        .setRequired(true),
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
        content: `🎙️ You must be in <#${activeChannelId}> to seek in the current track.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const rawPosition = interaction.options.getString('position', true);

    try {
      const targetSec = parseSeekPosition(rawPosition);
      await interaction.deferReply();

      const { item, positionSec } = await playerManager.seek(
        interaction.guildId,
        targetSec,
        memberChannelId,
      );

      await interaction.editReply(
        `⏩ Seeked **${item.track.title}** — *${formatTrackArtists(item.track)}* to \`${formatDuration(positionSec)} / ${formatDuration(item.track.durationSec)}\`.`,
      );
    } catch (error) {
      const handled = await handleLibraryCommandError(interaction, error);
      if (!handled) throw error;
    }
  },
};

export default seekCommand;
