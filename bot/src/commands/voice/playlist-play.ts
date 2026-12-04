import {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  GuildMember,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';

import { handleLibraryCommandError } from '../../lib/discordErrorHandler';
import { playerManager } from '../../lib/playerManager';
import {
  getUserPlaylistByName,
  getUserPlaylists,
} from '../../lib/playlistService';
import { BaseCommand } from '../../types';

const playlistPlayCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('playlist-play')
    .setDescription('Play a playlist in your voice channel.')
    .addStringOption((option) =>
      option
        .setName('playlist')
        .setDescription('Playlist name')
        .setAutocomplete(true)
        .setRequired(true),
    )
    .addUserOption((option) =>
      option
        .setName('usuario')
        .setDescription('Playlist owner (defaults to you)')
        .setRequired(false),
    ),

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const targetUserId =
      (interaction.options.get('usuario')?.value as string | undefined) ??
      interaction.user.id;
    const playlists = await getUserPlaylists(targetUserId);
    const query = interaction.options.getFocused().trim().toLowerCase();

    const filtered = query
      ? playlists.filter((pl) => pl.name.toLowerCase().includes(query))
      : playlists;

    await interaction.respond(
      filtered.slice(0, 25).map((pl) => ({
        name: `${pl.name} (${pl.trackIds.length} tracks)`.slice(0, 100),
        value: pl.name,
      })),
    );
  },

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.inGuild() || !interaction.guildId) {
      await interaction.reply({
        content: '⚠️ This command can only be used inside a server.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const member = interaction.member as GuildMember | null;
    const voiceChannel = member?.voice?.channel;

    if (!voiceChannel) {
      await interaction.reply({
        content:
          '🎙️ You must be connected to a voice channel to play a playlist.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const playlistName = interaction.options.getString('playlist', true);
    const targetUser =
      interaction.options.getUser('usuario') ?? interaction.user;

    await interaction.deferReply();

    try {
      const { playlist, tracks } = await getUserPlaylistByName(
        targetUser.id,
        playlistName,
      );
      const readyTracks = tracks.filter((t) => t.status === 'ready');

      if (readyTracks.length === 0) {
        await interaction.editReply(
          `⚠️ Playlist **${playlist.name}** has no ready tracks to play.`,
        );
        return;
      }

      const result = await playerManager.enqueueAndPlay({
        guildId: interaction.guildId,
        channel: voiceChannel,
        tracks: readyTracks,
        requestedById: interaction.user.id,
      });

      const firstTrack = readyTracks[0];
      if (result.startedImmediately) {
        await interaction.editReply(
          `🎶 Playing playlist **${playlist.name}** (${readyTracks.length} track(s)) in **${voiceChannel.name}**. Starting with **${firstTrack.title}**.`,
        );
      } else {
        await interaction.editReply(
          `➕ Added ${readyTracks.length} track(s) from playlist **${playlist.name}** to the queue.`,
        );
      }
    } catch (error) {
      const handled = await handleLibraryCommandError(interaction, error);
      if (!handled) throw error;
    }
  },
};

export default playlistPlayCommand;
