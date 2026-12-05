# AristoBot Core (`/bot`)

This directory contains the core source code, slash commands, library management services, and voice playback engine for AristoBot, built with Node.js, TypeScript, `discord.js`, and `@discordjs/voice`.

For a detailed walkthrough of how interactions, audio streaming, and queues work end-to-end, see [ARCHITECTURE.md](./ARCHITECTURE.md).

## Prerequisites

Make sure you have the following before setting up the bot:

- **Node.js** `v20.6.0+` (required for the built-in `--env-file=.env` flag used in `package.json` scripts)
- **npm** (bundled with Node.js)
- **A Discord Application & Bot** created in the [Discord Developer Portal](https://discord.com/developers/applications) with:
  - Bot token, Application Client ID, and a target Guild (Server) ID for command deployment
  - Bot permissions in your server: **View Channels**, **Send Messages**, **Embed Links**, **Connect**, **Speak**, and **Use Application Commands** (plus **Administrator** for users running admin catalog commands)
  - Standard non-privileged Gateway Intents (`Guilds` and `GuildVoiceStates`)

> **Note:** `ffmpeg-static` and `prism-media` are installed as npm dependencies, so you do not need a separate system-wide FFmpeg installation for local `.mp3` playback (though you can override it with `FFMPEG_PATH` if desired).

## Installation

1. Navigate to the `/bot` directory and install dependencies:

   ```bash
   cd bot
   npm install
   ```

2. Create a `.env` file in `/bot` based on `.env.example`:

   ```env
   DISCORD_TOKEN=your_secret_token_here
   CLIENT_ID=your_client_id
   GUILD_ID=your_guild_id
   ```

3. Deploy the slash commands to your Discord guild:

   ```bash
   npm run deploy
   ```

   > Re-run `npm run deploy` whenever you add, rename, or change slash command definitions, subcommands, or options.

## Running the Bot

### Development Mode

Runs the bot with `tsx watch`, hot-reloading on file changes and loading environment variables from `.env`:

```bash
npm run dev
```

### Production Mode

Compiles TypeScript to `dist/` and starts the compiled JavaScript entry point:

```bash
npm run build
npm start
```

## Available Scripts

| Script | Command | Description |
| :--- | :--- | :--- |
| `npm run dev` | `tsx watch --env-file=.env src/index.ts` | Runs the bot in watch mode with `.env` loaded. |
| `npm run deploy` | `tsx --env-file=.env src/deploy-commands.ts` | Registers/updates guild slash commands via Discord REST API. |
| `npm run build` | `tsc` | Compiles `src/` into `dist/`. |
| `npm start` | `node --env-file=.env dist/index.js` | Runs the compiled production build from `dist/`. |
| `npm run lint` | `eslint .` | Lints the codebase with ESLint (requires `jiti` if loading `eslint.config.mts`). |
| `npm run lint:fix` | `eslint . --fix` | Automatically fixes lint issues where supported. |

## Project Structure

```text
bot/
├── .env.example              # Environment variable template
├── eslint.config.mts         # ESLint flat config
├── package.json              # Dependencies and npm scripts
├── tsconfig.json             # TypeScript configuration (ES2022 / NodeNext)
├── media/                    # Created automatically at runtime (gitignored)
│   ├── library.json          # Track catalog and user playlists store
│   └── tracks/               # Local audio files (trk_<id>.mp3)
└── src/
    ├── index.ts              # Bot bootstrap, command loader, InteractionCreate router
    ├── deploy-commands.ts    # Guild slash command registration script
    ├── commands/
    │   ├── basics/           # /ping, /server, /user
    │   ├── library/          # /tracks, /track-upload, /track-edit, /scan-tracks, /playlist
    │   └── voice/            # /play, /playlist-play, /skip, /stop
    ├── lib/
    │   ├── audioProvider.ts      # AudioProvider implementation (LocalAudioProvider)
    │   ├── discordErrorHandler.ts# Ephemeral LibraryError formatter for interactions
    │   ├── libraryErrors.ts      # Typed LibraryError class
    │   ├── libraryStore.ts       # Atomic JSON read/write & catalog mutations
    │   ├── playerManager.ts      # Per-guild voice connections, queue, and AudioPlayer
    │   ├── playlistService.ts    # User playlist queries and mutations
    │   ├── trackScanner.ts       # Disk scanner for media/tracks and metadata updates
    │   ├── trackSearch.ts        # Search, filtering, and autocomplete helpers
    │   └── validators.ts         # Input normalization and validation helpers
    └── types/                # TypeScript interfaces and type exports
```

## Slash Commands Overview

### Basics
- `/ping` — Verifies the bot is online and responsive.
- `/server` — Displays the server name and member count.
- `/user` — Displays the invoking user's username and server join date.

### Library & Playlists
- `/tracks [status] [artist] [genre] [page]` — Lists registered tracks in `media/library.json` (10 per page) with optional filters and autocomplete.
- `/track-upload <file> <artists> [genres] [title] [duration]` *(Admin)* — Uploads a `.mp3` attachment (max 25 MB), saves it as `media/tracks/trk_<id>.mp3`, and registers it as `ready`.
- `/track-edit <track> [artists] [genres] [title] [duration]` *(Admin)* — Edits metadata for an existing track and marks it `ready`.
- `/scan-tracks [register]` *(Admin)* — Scans `media/tracks/` against `media/library.json` to detect unregistered files, orphan entries, or broken playlist references. With `register: true`, renames unregistered `.mp3` files to `trk_<id>.mp3` and registers them as `pending_metadata`.
- `/playlist create <name>` — Creates a personal playlist (`[a-z0-9_-]+`, max 50 chars).
- `/playlist add <playlist> <track>` — Adds a `ready` track to one of your playlists.
- `/playlist remove <playlist> <track>` — Removes a track from one of your playlists.
- `/playlist view [playlist] [user]` — Lists playlists or shows the tracks inside a specific playlist.
- `/playlist delete <playlist>` — Deletes a personal playlist without removing the audio files.

### Voice Playback
- `/play <track>` — Joins your voice channel and plays or queues a `ready` track.
- `/playlist-play <playlist> [user]` — Plays or queues all `ready` tracks from a playlist.
- `/skip` — Skips the currently playing track in your voice channel.
- `/stop` — Stops playback, clears the guild queue, and disconnects from the voice channel.
