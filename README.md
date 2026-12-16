# AristoBot

A modular Discord bot built with TypeScript, Node.js, and `discord.js` for server utilities, local audio catalog and playlist management, and voice channel playback.

## Project Status

**Current Version:** `v1.2.1`

The core Discord bot in `/bot` is operational and includes:

- **Utility Slash Commands:** `/ping`, `/server`, and `/user`.
- **Audio Library & Playlists:** Local `.mp3` track ingestion (`/track-upload`, `/scan-tracks`), metadata editing (`/track-edit`), track deletion (`/track-delete`), searchable catalog listing with autocomplete (`/tracks`), and per-user playlists (`/playlist`).
- **Voice Channel Playback:** Per-guild queue management and inspection (`/queue`), track/playlist/random playback (`/play`, `/play-random`, `/playlist-play`), pausing/resuming (`/pause`, `/resume`), seeking (`/seek`), skipping (`/skip`), stopping (`/stop`), and automatic idle disconnect.
- **Storage & Extensibility:** JSON-backed catalog (`library.json` + `tracks/`), stored in a cross-platform Docker named volume (`aristobot_media` at `/app/media`) when running via Docker Compose, or in `../media` relative to `/bot` by default when running natively (configurable via `MEDIA_DIR`). Includes an `AudioProvider` interface (`LocalAudioProvider` implemented, with `DriveTrackSource` typed for future Google Drive integration).
- **Containerization:** Multi-stage `Dockerfile` (`node:24-slim` + static `ffmpeg`) and `docker-compose.yml` for OS-independent deployment.

## Repository Structure

This repository is organized to separate the core bot application from potential future modules or client interfaces:

```text
AristoBot/
├── README.md        # Repository overview (this file)
├── .gitignore       # Ignores root media/ and .env
├── media/           # Default media directory for native (non-Docker) runs (gitignored)
└── bot/             # Core Discord bot application (TypeScript / Node.js)
    ├── README.md        # Setup, prerequisites, Docker deployment, and command reference
    ├── ARCHITECTURE.md  # End-to-end architecture, Mermaid flowcharts, and command flows
    ├── Dockerfile       # Multi-stage production container image
    ├── docker-compose.yml # Service definition with persistent aristobot_media volume
    └── src/             # Bot source code (commands, lib services, types)
```

## Tech Stack

- **Runtime & Containers:** Node.js (v20.6+ for native `--env-file`, or Docker with `node:24-slim`)
- **Language:** TypeScript
- **Discord API & Voice:** `discord.js`, `@discordjs/voice`, `ffmpeg-static`, `prism-media`
- **Code Quality:** ESLint & `typescript-eslint`

## Getting Started

See [bot/README.md](./bot/README.md) for installation, environment configuration, command deployment, and runtime instructions, and [bot/ARCHITECTURE.md](./bot/ARCHITECTURE.md) for a detailed breakdown of the internal execution flow.
