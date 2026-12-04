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
  findTrackByIdOrQuery,
  formatTrackArtists,
  searchTracks,
} from '../../lib/trackSearch';
import { BaseCommand } from '../../types';

const playCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('play')
    .setDescription('Play a track from the catalog in your voice channel.')
    .addStringOption((option) =>
      option
        .setName('cancion')
        .setDescription('Search track by title, artist, or ID')
        .setAutocomplete(true)
        .setRequired(true),
    ),

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const focused = interaction.options.getFocused();
    const results = await searchTracks(focused, 25);
    const readyOnly = results.filter((t) => t.status === 'ready');

    await interaction.respond(
      readyOnly.slice(0, 25).map((track) => ({
        name: `${track.title} — ${formatTrackArtists(track)} (${track.id})`.slice(
          0,
          100,
        ),
        value: track.id,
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
        content: '🎙️ You must be connected to a voice channel to use `/play`.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const query = interaction.options.getString('cancion', true);
    const track = await findTrackByIdOrQuery(query);

    if (!track) {
      await interaction.reply({
        content: `⚠️ No track found matching \`${query}\`.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (track.status !== 'ready') {
      await interaction.reply({
        content: `⚠️ Track **${track.title}** is in \`pending_metadata\` and is not ready to play yet.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();

    try {
      const result = await playerManager.enqueueAndPlay({
        guildId: interaction.guildId,
        channel: voiceChannel,
        tracks: [track],
        requestedById: interaction.user.id,
      });

      const artistsLabel = formatTrackArtists(track);

      if (result.startedImmediately) {
        await interaction.editReply(
          `▶️ Playing **${track.title}** — *${artistsLabel}* in **${voiceChannel.name}**.`,
        );
      } else {
        await interaction.editReply(
          `➕ Added to queue: **${track.title}** — *${artistsLabel}*.`,
        );
      }
    } catch (error) {
      const handled = await handleLibraryCommandError(interaction, error);
      if (!handled) throw error;
    }
  },
};

export default playCommand;
