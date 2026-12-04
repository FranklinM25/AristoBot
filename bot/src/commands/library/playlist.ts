import {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';

import { handleLibraryCommandError } from '../../lib/discordErrorHandler';
import {
  addTrackToUserPlaylist,
  createUserPlaylist,
  deleteUserPlaylist,
  getUserPlaylistByName,
  getUserPlaylists,
  removeTrackFromUserPlaylist,
} from '../../lib/playlistService';
import {
  findTrackByIdOrQuery,
  formatTrackArtists,
  searchTracks,
} from '../../lib/trackSearch';
import { BaseCommand } from '../../types';

function formatDuration(seconds: number | null): string {
  if (seconds === null) return '--:--';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

const playlistCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('playlist')
    .setDescription(
      'Create and manage personal playlists using tracks from the catalog.',
    )
    .addSubcommand((sub) =>
      sub
        .setName('crear')
        .setDescription('Create a new personal playlist.')
        .addStringOption((opt) =>
          opt
            .setName('nombre')
            .setDescription('Playlist name (letters, numbers, - or _)')
            .setMaxLength(50)
            .setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('agregar')
        .setDescription('Add a registered track to one of your playlists.')
        .addStringOption((opt) =>
          opt
            .setName('playlist')
            .setDescription('Your playlist')
            .setAutocomplete(true)
            .setRequired(true),
        )
        .addStringOption((opt) =>
          opt
            .setName('cancion')
            .setDescription('Search track by title, artist, or ID')
            .setAutocomplete(true)
            .setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('quitar')
        .setDescription('Remove a track from one of your playlists.')
        .addStringOption((opt) =>
          opt
            .setName('playlist')
            .setDescription('Your playlist')
            .setAutocomplete(true)
            .setRequired(true),
        )
        .addStringOption((opt) =>
          opt
            .setName('cancion')
            .setDescription('Track inside that playlist')
            .setAutocomplete(true)
            .setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('ver')
        .setDescription(
          'Show your playlists or the tracks inside a specific playlist.',
        )
        .addStringOption((opt) =>
          opt
            .setName('playlist')
            .setDescription('Playlist name (optional; lists all if omitted)')
            .setAutocomplete(true)
            .setRequired(false),
        )
        .addUserOption((opt) =>
          opt
            .setName('usuario')
            .setDescription('View another server member playlists (optional)')
            .setRequired(false),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('eliminar')
        .setDescription('Delete one of your playlists.')
        .addStringOption((opt) =>
          opt
            .setName('playlist')
            .setDescription('Your playlist to delete')
            .setAutocomplete(true)
            .setRequired(true),
        ),
    ),

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const subcommand = interaction.options.getSubcommand();
    const focusedOption = interaction.options.getFocused(true);

    if (focusedOption.name === 'playlist') {
      const targetUserId =
        subcommand === 'ver'
          ? ((interaction.options.get('usuario')?.value as
              | string
              | undefined) ?? interaction.user.id)
          : interaction.user.id;

      const playlists = await getUserPlaylists(targetUserId);
      const query = focusedOption.value.trim().toLowerCase();

      const filtered = query
        ? playlists.filter((pl) => pl.name.toLowerCase().includes(query))
        : playlists;

      await interaction.respond(
        filtered.slice(0, 25).map((pl) => ({
          name: `${pl.name} (${pl.trackIds.length} tracks)`.slice(0, 100),
          value: pl.name,
        })),
      );
      return;
    }

    if (focusedOption.name === 'cancion') {
      if (subcommand === 'quitar') {
        const selectedPlaylistName = interaction.options.getString('playlist');
        if (!selectedPlaylistName) {
          await interaction.respond([]);
          return;
        }

        try {
          const { tracks } = await getUserPlaylistByName(
            interaction.user.id,
            selectedPlaylistName,
          );
          const query = focusedOption.value.trim().toLowerCase();
          const filtered = query
            ? tracks.filter(
                (t) =>
                  t.title.toLowerCase().includes(query) ||
                  t.artists.some((a) => a.toLowerCase().includes(query)) ||
                  t.genres.some((g) => g.toLowerCase().includes(query)) ||
                  t.id.toLowerCase().includes(query),
              )
            : tracks;

          await interaction.respond(
            filtered.slice(0, 25).map((t) => ({
              name: `${t.title} — ${formatTrackArtists(t)} (${t.id})`.slice(
                0,
                100,
              ),
              value: t.id,
            })),
          );
        } catch {
          await interaction.respond([]);
        }
        return;
      }

      const results = await searchTracks(focusedOption.value, 25);
      const readyTracks = results.filter((t) => t.status === 'ready');
      const pool = readyTracks.length > 0 ? readyTracks : results;

      await interaction.respond(
        pool.slice(0, 25).map((t) => ({
          name: `${t.title} — ${formatTrackArtists(t)} (${t.id})`.slice(0, 100),
          value: t.id,
        })),
      );
    }
  },

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const subcommand = interaction.options.getSubcommand();

    try {
      if (subcommand === 'crear') {
        const rawName = interaction.options.getString('nombre', true);
        const created = await createUserPlaylist(interaction.user.id, rawName);

        await interaction.reply({
          content: `✅ Playlist **${created.name}** created. Use \`/playlist agregar\` to add tracks.`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (subcommand === 'agregar') {
        const playlistName = interaction.options.getString('playlist', true);
        const trackQuery = interaction.options.getString('cancion', true);

        const track = await findTrackByIdOrQuery(trackQuery);
        if (!track) {
          await interaction.reply({
            content: `⚠️ No registered track found matching \`${trackQuery}\`.`,
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        if (track.status !== 'ready') {
          await interaction.reply({
            content: `⚠️ Track **${track.title}** (\`${track.id}\`) is still in \`pending_metadata\`. An administrator must complete its metadata with \`/track-edit\` before adding it to playlists.`,
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        const updated = await addTrackToUserPlaylist(
          interaction.user.id,
          playlistName,
          track.id,
        );

        await interaction.reply({
          content: `🎵 Added **${track.title} — ${formatTrackArtists(track)}** to playlist **${updated.name}** (${updated.trackIds.length} total tracks).`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (subcommand === 'quitar') {
        const playlistName = interaction.options.getString('playlist', true);
        const trackQuery = interaction.options.getString('cancion', true);

        const resolved = await findTrackByIdOrQuery(trackQuery);
        const targetTrackId = resolved ? resolved.id : trackQuery.trim();

        const { playlist, removedTrackTitle } =
          await removeTrackFromUserPlaylist(
            interaction.user.id,
            playlistName,
            targetTrackId,
          );

        await interaction.reply({
          content: `🗑️ Removed **${removedTrackTitle}** from playlist **${playlist.name}** (${playlist.trackIds.length} remaining).`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (subcommand === 'ver') {
        const playlistName = interaction.options.getString('playlist');
        const targetUser =
          interaction.options.getUser('usuario') ?? interaction.user;

        if (!playlistName) {
          const playlists = await getUserPlaylists(targetUser.id);
          if (playlists.length === 0) {
            await interaction.reply({
              content:
                targetUser.id === interaction.user.id
                  ? '📭 You do not have any playlists yet. Use `/playlist crear` to create one.'
                  : `📭 **${targetUser.username}** does not have any playlists yet.`,
              flags: MessageFlags.Ephemeral,
            });
            return;
          }

          const embed = new EmbedBuilder()
            .setTitle(`📂 Playlists for ${targetUser.username}`)
            .setColor(0x3b82f6)
            .setDescription(
              playlists
                .map(
                  (pl, idx) =>
                    `${idx + 1}. **${pl.name}** — ${pl.trackIds.length} track(s)`,
                )
                .join('\n'),
            );

          await interaction.reply({
            embeds: [embed],
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        const { playlist, tracks } = await getUserPlaylistByName(
          targetUser.id,
          playlistName,
        );

        const embed = new EmbedBuilder()
          .setTitle(`🎶 Playlist: ${playlist.name}`)
          .setColor(0x3b82f6)
          .setFooter({
            text: `Owner: ${targetUser.username} • ${tracks.length} track(s)`,
          });

        if (tracks.length === 0) {
          embed.setDescription('*This playlist has no tracks yet.*');
        } else {
          const lines = tracks
            .map(
              (t, idx) =>
                `**${idx + 1}.** ${t.title} — *${formatTrackArtists(t)}* \`[${formatDuration(t.durationSec)}]\``,
            )
            .join('\n')
            .slice(0, 4000);
          embed.setDescription(lines);
        }

        await interaction.reply({
          embeds: [embed],
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (subcommand === 'eliminar') {
        const playlistName = interaction.options.getString('playlist', true);
        const deleted = await deleteUserPlaylist(
          interaction.user.id,
          playlistName,
        );

        await interaction.reply({
          content: `🗑️ Deleted playlist **${deleted.name}**. Audio files remain untouched in the catalog.`,
          flags: MessageFlags.Ephemeral,
        });
      }
    } catch (error) {
      const handled = await handleLibraryCommandError(interaction, error);
      if (!handled) throw error;
    }
  },
};

export default playlistCommand;
