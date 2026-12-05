import {
  ChatInputCommandInteraction,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';

import { handleLibraryCommandError } from '../../lib/discordErrorHandler';
import { scanTracksDirectory } from '../../lib/trackScanner';
import { BaseCommand } from '../../types';

const scanTracksCommand: BaseCommand = {
  data: new SlashCommandBuilder()
    .setName('scan-tracks')
    .setDescription(
      'Scan the configured tracks directory and verify whether all audio tracks are registered.',
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addBooleanOption((option) =>
      option
        .setName('register')
        .setDescription(
          'If true, renames and registers new .mp3 files with pending metadata.',
        )
        .setRequired(false),
    ),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (
      !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
    ) {
      await interaction.reply({
        content: '🚫 Only administrators can run this command.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const shouldRegister = interaction.options.getBoolean('register') ?? false;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const report = await scanTracksDirectory({
        registerMissing: shouldRegister,
      });

      const embed = new EmbedBuilder()
        .setTitle('🔎 Local Library Scan')
        .setColor(
          report.missingFiles.length > 0 || report.brokenPlaylistRefs.length > 0
            ? 0xf59e0b
            : 0x22c55e,
        )
        .addFields(
          {
            name: '.mp3 files on disk',
            value: String(report.totalMp3Files),
            inline: true,
          },
          {
            name: 'Valid registered',
            value: String(report.registeredCount),
            inline: true,
          },
          {
            name: 'Unregistered',
            value: String(report.unregisteredFiles.length),
            inline: true,
          },
        )
        .setTimestamp();

      if (report.newlyRegisteredTracks.length > 0) {
        const list = report.newlyRegisteredTracks
          .map((t) => `• \`${t.id}\` — **${t.title}** (\`pending_metadata\`)`)
          .join('\n')
          .slice(0, 1024);

        embed.addFields({
          name: `✅ Newly registered (${report.newlyRegisteredTracks.length})`,
          value: list,
        });
      } else if (report.unregisteredFiles.length > 0) {
        const list = report.unregisteredFiles
          .map((f) => `• \`${f}\``)
          .join('\n')
          .slice(0, 1024);

        embed.addFields({
          name: '⚠️ Unregistered files (run with register:True)',
          value: list,
        });
      }

      if (report.missingFiles.length > 0) {
        const list = report.missingFiles
          .map(
            (m) =>
              `• \`${m.trackId}\` (${m.title}) — missing \`${m.fileName}\``,
          )
          .join('\n')
          .slice(0, 1024);

        embed.addFields({
          name: '❌ Orphan entries in library.json',
          value: list,
        });
      }

      if (report.brokenPlaylistRefs.length > 0) {
        const list = report.brokenPlaylistRefs
          .map(
            (ref) =>
              `• Playlist **${ref.playlistName}** (<@${ref.ownerId}>) references missing \`${ref.missingTrackId}\``,
          )
          .join('\n')
          .slice(0, 1024);

        embed.addFields({
          name: '🔗 Broken playlist references',
          value: list,
        });
      }

      await interaction.editReply({ embeds: [embed] });
    } catch (error) {
      const handled = await handleLibraryCommandError(interaction, error);
      if (!handled) throw error;
    }
  },
};

export default scanTracksCommand;
