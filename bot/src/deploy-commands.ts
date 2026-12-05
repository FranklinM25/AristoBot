import {
  REST,
  Routes,
  RESTPostAPIApplicationCommandsJSONBody,
} from 'discord.js';
import path from 'node:path';
import { discoverCommands } from './lib/commandLoader';

const clientId = process.env.CLIENT_ID;
const guildId = process.env.GUILD_ID;
const token = process.env.DISCORD_TOKEN;

// Fail fast if required Discord credentials are missing from the enviroment
if (!clientId || !guildId || !token) {
  console.error(
    'Error! Missing CLIENT_ID, GUILD_ID, or DISCORD_TOKEN in your environment variables.',
  );
  process.exit(1);
}

// Holds serialized slash command payloads matching Discord's REST API schema
const foldersPath = path.join(__dirname, 'commands');

/**
 * Discovers all slash command modules under `src/commands`, validates their structure,
 * and registers them with the target Discord guild via the REST API.
 */
(async () => {
  try {
    const loadedCommands = await discoverCommands(foldersPath);
    const commands: RESTPostAPIApplicationCommandsJSONBody[] =
      loadedCommands.map((command) => command.data.toJSON());

    const rest = new REST().setToken(token);

    console.log(
      `Started refreshing ${commands.length} application (/) commands.`,
    );

    // Synchronize the full guild command set with Discord
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), {
      body: commands,
    });

    console.log(
      `Successfully reloaded ${commands.length} application (/) commands.`,
    );
  } catch (error) {
    console.error(error);
  }
})();
