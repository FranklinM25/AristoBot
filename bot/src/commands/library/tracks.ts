import {
  ChatInputCommandInteraction,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';

import { handleLibraryCommandError } from '../../lib/discordErrorHandler';
import { readLibrary } from '../../lib/libraryStore';
import { BaseCommand, Track, TrackStatus } from '../../types';

const PAGE_SIZE = 10;

function formatDuration(seconds: number | null): string {
  if (seconds === null) return '--:--';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatTrackLine(track: Track, index: number): string {
  const statusBadge = track.status === 'ready' ? '✅' : '⏳';
  const duration = formatDuration(track.durationSec);
  return `${index + 1}. ${statusBadge} **${track.title}** — *${track.artist}* \`[${duration}]\` (\`${track.id}\`)`;
}

const tracksCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('tracks')
    .setDescription('List registered tracks in the local catalog.')
    .addStringOption((option) =>
      option
        .setName('estado')
        .setDescription('Filter by track status (optional)')
        .addChoices(
          { name: 'All', value: 'all' },
          { name: 'Ready (ready)', value: 'ready' },
          { name: 'Pending (pending_metadata)', value: 'pending_metadata' },
        )
        .setRequired(false),
    )
    .addIntegerOption((option) =>
      option
        .setName('pagina')
        .setDescription('Page number (10 tracks per page)')
        .setMinValue(1)
        .setRequired(false),
    ),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const filterStatus = (interaction.options.getString('estado') ?? 'all') as
      | 'all'
      | TrackStatus;
    const requestedPage = interaction.options.getInteger('pagina') ?? 1;

    try {
      const library = await readLibrary();

      const filtered =
        filterStatus === 'all'
          ? library.tracks
          : library.tracks.filter((track) => track.status === filterStatus);

      if (filtered.length === 0) {
        const emptyMessage =
          filterStatus === 'all'
            ? '📭 The catalog is empty. Use `/track-upload` or `/scan-tracks` to add tracks.'
            : `📭 No tracks found with status \`${filterStatus}\`.`;

        await interaction.reply({
          content: emptyMessage,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
      const currentPage = Math.min(requestedPage, totalPages);
      const startIndex = (currentPage - 1) * PAGE_SIZE;
      const pageItems = filtered.slice(startIndex, startIndex + PAGE_SIZE);

      const readyCount = library.tracks.filter(
        (t) => t.status === 'ready',
      ).length;
      const pendingCount = library.tracks.filter(
        (t) => t.status === 'pending_metadata',
      ).length;

      const embed = new EmbedBuilder()
        .setTitle('📚 Track Catalog')
        .setColor(0x6366f1)
        .setDescription(
          pageItems
            .map((track, idx) => formatTrackLine(track, startIndex + idx))
            .join('\n'),
        )
        .setFooter({
          text: `Page ${currentPage}/${totalPages} • Total: ${library.tracks.length} (${readyCount} ready, ${pendingCount} pending)`,
        });

      await interaction.reply({
        embeds: [embed],
        flags: MessageFlags.Ephemeral,
      });
    } catch (error) {
      const handled = await handleLibraryCommandError(interaction, error);
      if (!handled) throw error;
    }
  },
};

export default tracksCommand;
