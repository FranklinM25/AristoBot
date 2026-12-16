import {
  ChatInputCommandInteraction,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';

import { playerManager } from '../../lib/playerManager';
import { formatDuration, formatTrackArtists } from '../../lib/trackSearch';
import { BaseCommand } from '../../types';

const PAGE_SIZE = 10;

const queueCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('queue')
    .setDescription(
      'Show the currently playing track and pending tracks in the queue.',
    )
    .addIntegerOption((option) =>
      option
        .setName('page')
        .setDescription('Page number for upcoming tracks (10 per page)')
        .setMinValue(1)
        .setRequired(false),
    ),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.inGuild() || !interaction.guildId) {
      await interaction.reply({
        content: '⚠️ This command can only be used inside a server.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const snapshot = playerManager.getQueueSnapshot(interaction.guildId);

    if (!snapshot.current && snapshot.queue.length === 0) {
      await interaction.reply({
        content: '📭 The queue is currently empty and nothing is playing.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const requestedPage = interaction.options.getInteger('page') ?? 1;

    const embed = new EmbedBuilder()
      .setTitle('🎶 Playback Queue')
      .setColor(0x3b82f6);

    if (snapshot.current) {
      const { track, requestedById } = snapshot.current;
      const elapsed = formatDuration(snapshot.elapsedSec);
      const total = formatDuration(track.durationSec);
      const channelSuffix = snapshot.voiceChannelId
        ? ` • <#${snapshot.voiceChannelId}>`
        : '';

      embed.addFields({
        name: snapshot.isPaused ? '⏸️ Now Playing (Paused)' : '▶️ Now Playing',
        value: `**${track.title}** — *${formatTrackArtists(track)}*\n\`[${elapsed} / ${total}]\` • Requested by <@${requestedById}>${channelSuffix}`,
      });
    }

    if (snapshot.queue.length === 0) {
      embed.setDescription('*No upcoming tracks in the queue.*');
      embed.setFooter({ text: '0 upcoming tracks' });
    } else {
      const totalPages = Math.max(
        1,
        Math.ceil(snapshot.queue.length / PAGE_SIZE),
      );
      const currentPage = Math.min(requestedPage, totalPages);
      const startIndex = (currentPage - 1) * PAGE_SIZE;
      const pageItems = snapshot.queue.slice(
        startIndex,
        startIndex + PAGE_SIZE,
      );

      const upcomingLines = pageItems
        .map(
          (item, idx) =>
            `**${startIndex + idx + 1}.** ${item.track.title} — *${formatTrackArtists(item.track)}* \`[${formatDuration(item.track.durationSec)}]\` • <@${item.requestedById}>`,
        )
        .join('\n')
        .slice(0, 3900);

      embed.setDescription(
        `**⏭️ Up Next (${snapshot.queue.length})**\n${upcomingLines}`,
      );

      const knownDurations = snapshot.queue.filter(
        (item) => item.track.durationSec !== null,
      );
      const totalPendingSec = knownDurations.reduce(
        (sum, item) => sum + (item.track.durationSec ?? 0),
        0,
      );
      const durationSummary =
        knownDurations.length === snapshot.queue.length
          ? ` • Total upcoming: ${formatDuration(totalPendingSec)}`
          : '';

      embed.setFooter({
        text: `Page ${currentPage}/${totalPages} • ${snapshot.queue.length} upcoming track(s)${durationSummary}`,
      });
    }

    await interaction.reply({
      embeds: [embed],
      flags: MessageFlags.Ephemeral,
    });
  },
};

export default queueCommand;
