# AristoBot

A modular Discord bot built with TypeScript, Node.js, and `discord.js` for server utilities, local audio catalog and playlist management, and voice channel playback.

## Project Status

**Current Version:** `v0.1.0-alpha`

The core Discord bot in `/bot` is operational and includes:

- **Utility Slash Commands:** `/ping`, `/server`, and `/user`.
- **Audio Library & Playlists:** Local `.mp3` track ingestion (`/track-upload`, `/scan-tracks`), metadata editing (`/track-edit`), searchable catalog listing with autocomplete (`/tracks`), and per-user playlists (`/playlist`).
- **Voice Channel Playback:** Per-guild queue management and inspection (`/queue`), track/playlist/random playback (`/play`, `/play-random`, `/playlist-play`), skipping (`/skip`), stopping (`/stop`), and automatic idle disconnect.
- **Storage & Extensibility:** JSON-backed catalog (`media/library.json` outside `/bot`, configurable via `MEDIA_DIR`) and an `AudioProvider` interface (`LocalAudioProvider` implemented, with `DriveTrackSource` typed for future Google Drive integration).

## Repository Structure

This repository is organized to separate the core bot application from potential future modules or client interfaces:

```text
AristoBot/
├── README.md        # Repository overview (this file)
├── .gitignore       # Ignores root media/ and .env
├── media/           # Default external data directory (library.json + tracks/, gitignored)
└── bot/             # Core Discord bot application (TypeScript / Node.js)
    ├── README.md    # Setup, prerequisites, scripts, and command reference
    ├── ARCHITECTURE.md  # End-to-end architecture, Mermaid flowcharts, and command flows
    └── src/         # Bot source code (commands, lib services, types)
```

## Tech Stack

- **Runtime:** Node.js (v20.6+ recommended for native `--env-file` support)
- **Language:** TypeScript
- **Discord API & Voice:** `discord.js`, `@discordjs/voice`, `ffmpeg-static`, `prism-media`
- **Code Quality:** ESLint & `typescript-eslint`

## Getting Started

See [bot/README.md](./bot/README.md) for installation, environment configuration, command deployment, and runtime instructions, and [bot/ARCHITECTURE.md](./bot/ARCHITECTURE.md) for a detailed breakdown of the internal execution flow.
