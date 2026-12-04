// src/lib/discordErrorHandler.ts
import {
  ChatInputCommandInteraction,
  MessageFlags,
  ModalSubmitInteraction,
} from 'discord.js';
import { LibraryError } from './libraryErrors';

export async function handleLibraryCommandError(
  interaction: ChatInputCommandInteraction | ModalSubmitInteraction,
  error: unknown,
): Promise<boolean> {
  if (!(error instanceof LibraryError)) {
    return false;
  }

  const message = `⚠️ **Library Error (${error.code}):** ${error.message}`;

  if (interaction.replied || interaction.deferred) {
    await interaction.followUp({
      content: message,
      flags: MessageFlags.Ephemeral,
    });
  } else {
    await interaction.reply({
      content: message,
      flags: MessageFlags.Ephemeral,
    });
  }

  return true;
}
