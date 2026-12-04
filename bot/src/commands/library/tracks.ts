import {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';

import { handleLibraryCommandError } from '../../lib/discordErrorHandler';
import { readLibrary } from '../../lib/libraryStore';
import {
  formatTrackArtists,
  getUniqueArtists,
  getUniqueGenres,
} from '../../lib/trackSearch';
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
  const artistsLabel = formatTrackArtists(track);
  const genresLabel =
    track.genres.length > 0 ? ` • *${track.genres.join(', ')}*` : '';
  return `${index + 1}. ${statusBadge} **${track.title}** — *${artistsLabel}*${genresLabel} \`[${duration}]\` (\`${track.id}\`)`;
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
    .addStringOption((option) =>
      option
        .setName('autor')
        .setDescription('Filter by artist (optional)')
        .setAutocomplete(true)
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName('genero')
        .setDescription('Filter by genre (optional)')
        .setAutocomplete(true)
        .setRequired(false),
    )
    .addIntegerOption((option) =>
      option
        .setName('pagina')
        .setDescription('Page number (10 tracks per page)')
        .setMinValue(1)
        .setRequired(false),
    ),

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const focused = interaction.options.getFocused(true);

    if (focused.name === 'autor') {
      const artists = await getUniqueArtists(String(focused.value));
      await interaction.respond(
        artists.slice(0, 25).map((artist) => ({
          name: artist.slice(0, 100),
          value: artist.slice(0, 100),
        })),
      );
      return;
    }

    if (focused.name === 'genero') {
      const genres = await getUniqueGenres(String(focused.value));
      await interaction.respond(
        genres.slice(0, 25).map((genre) => ({
          name: genre.slice(0, 100),
          value: genre.slice(0, 100),
        })),
      );
    }
  },

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const filterStatus = (interaction.options.getString('estado') ?? 'all') as
      | 'all'
      | TrackStatus;
    const artistFilter =
      interaction.options.getString('autor')?.trim().toLowerCase() ?? '';
    const genreFilter =
      interaction.options.getString('genero')?.trim().toLowerCase() ?? '';
    const requestedPage = interaction.options.getInteger('pagina') ?? 1;

    try {
      const library = await readLibrary();

      const filtered = library.tracks.filter((track) => {
        if (filterStatus !== 'all' && track.status !== filterStatus) {
          return false;
        }
        if (
          artistFilter &&
          !track.artists.some((a) => a.toLowerCase().includes(artistFilter))
        ) {
          return false;
        }
        if (
          genreFilter &&
          !track.genres.some((g) => g.toLowerCase().includes(genreFilter))
        ) {
          return false;
        }
        return true;
      });

      if (filtered.length === 0) {
        await interaction.reply({
          content:
            '📭 No matching tracks found for the selected filters. Use `/track-upload` or `/scan-tracks` to add tracks.',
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
          text: `Page ${currentPage}/${totalPages} • Showing ${filtered.length} of ${library.tracks.length} (${readyCount} ready, ${pendingCount} pending)`,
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
