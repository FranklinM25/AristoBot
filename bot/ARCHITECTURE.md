# AristoBot Architecture (`/bot`)

This document explains how AristoBot works end-to-end: from startup and command registration, through Discord interaction routing and library/playlist storage, to audio stream resolution and voice channel queue playback.

---

## 1. High-Level End-to-End Flowchart

```mermaid
flowchart TD
    Startup["1. Startup: src/index.ts"] --> LoadCmds["discoverCommands() loads src/commands/*/* into client.commands"]
    LoadCmds --> Login["client.login(DISCORD_TOKEN) with Guilds + GuildVoiceStates intents"]
    Login --> Event["Discord InteractionCreate Event"]

    Event --> TypeCheck{"Interaction Type?"}
    TypeCheck -- "isAutocomplete()" --> AC["Lookup command.autocomplete(interaction)"]
    AC --> ACRead["trackSearch / playlistService reads MEDIA_DIR/library.json"]
    ACRead --> ACResp["interaction.respond(choices <= 25)"]

    TypeCheck -- "isChatInputCommand()" --> Exec["Lookup command.execute(interaction)"]
    Exec --> Route{"Command Category"}

    Route -- "Basics: /ping /server /user" --> BasicReply["Read Guild/User context -> interaction.reply()"]

    Route -- "Library: /tracks /track-upload /track-edit /track-delete /scan-tracks /playlist" --> LibLayer["Validators + libraryStore / trackScanner / playlistService"]
    LibLayer --> DiskIO["Atomic temp-file write to MEDIA_DIR/library.json & MEDIA_DIR/tracks/*.mp3"]
    DiskIO --> LibReply["interaction.reply / editReply"]

    Route -- "Voice: /play /play-random /playlist-play /pause /resume /seek /queue /skip /stop" --> VoiceCheck{"In Guild & Valid Voice Channel?"}
    VoiceCheck -- "No" --> EphemeralWarn["Ephemeral warning reply"]
    VoiceCheck -- "Yes (/queue)" --> QueueRead["playerManager.getQueueSnapshot(guildId) -> Ephemeral paginated embed"]
    VoiceCheck -- "Yes (/play, /play-random, or /playlist-play)" --> ResolveTracks["Resolve ready Track(s) from MEDIA_DIR/library.json (shuffled for /play-random)"]
    ResolveTracks --> Enqueue["playerManager.enqueueAndPlay()"]

    Enqueue --> VoiceConn["ensureVoiceConnection(): joinVoiceChannel + Ready check"]
    VoiceConn --> PushQueue["Push QueuedTrack(s) to state.queue"]
    PushQueue --> WasIdle{"Player Idle?"}
    WasIdle -- "No (Already Playing)" --> QueuedReply["Reply: Added to queue"]
    WasIdle -- "Yes" --> PlayNext["playNextInQueue(): shift next track"]

    PlayNext --> EmptyCheck{"Queue Empty?"}
    EmptyCheck -- "Yes" --> IdleTimer["scheduleIdleDisconnect(30_000 ms)"]
    IdleTimer --> AutoLeave["Timeout -> playerManager.disconnect()"]

    EmptyCheck -- "No" --> Provider["AudioProvider.getAudioStream(track)"]
    Provider --> SourceCheck{"track.source.kind?"}
    SourceCheck -- "'local'" --> LocalStream["LocalAudioProvider: resolveLocalTrackPath(track) -> fs.createReadStream()"]
    SourceCheck -- "'drive' (planned / not yet implemented)" --> DriveErr["Throws LibraryError(INVALID_INPUT)"]

    LocalStream --> Resource["createAudioResource(stream) + FFMPEG_PATH / ffmpeg-static"]
    Resource --> PlayAudio["state.player.play(resource) -> Discord Voice"]
    PlayAudio --> TrackEnd["AudioPlayerStatus.Idle or 'error'"]
    TrackEnd --> HandleFinish["handleTrackFinished() -> playNextInQueue()"]

    VoiceCheck -- "Yes (/pause or /resume)" --> PauseResume["playerManager.pause() / resume(): assertSameVoiceChannel -> player.pause(true) / unpause()"]

    VoiceCheck -- "Yes (/seek)" --> SeekAction["playerManager.seek(): validate targetSec < durationSec -> FFmpeg PCM stream -> player.play()"]

    VoiceCheck -- "Yes (/skip)" --> SkipAction["playerManager.skip(): assertSameVoiceChannel -> player.stop(true)"]
    SkipAction --> TrackEnd

    VoiceCheck -- "Yes (/stop)" --> StopAction["playerManager.disconnect(): clear queue/timer -> player.stop(true) -> connection.destroy()"]

    LibLayer -. "Throws LibraryError" .-> ErrHandler["handleLibraryCommandError() -> Ephemeral error reply"]
    Enqueue -. "Throws LibraryError" .-> ErrHandler
    PauseResume -. "Throws LibraryError" .-> ErrHandler
    SeekAction -. "Throws LibraryError" .-> ErrHandler
    SkipAction -. "Throws LibraryError" .-> ErrHandler
    StopAction -. "Throws LibraryError" .-> ErrHandler
```

---

## 2. Startup & Command Registration

Both `src/deploy-commands.ts` and `src/index.ts` share `discoverCommands()` from `src/lib/commandLoader.ts`:
- Filters subdirectories under `commands/` and loads only runnable `.ts`/`.js` files (ignoring `.d.ts`/`.d.mts`/`.d.cts` declarations and `.map` source maps).
- Unwraps single or double `.default` exports via `unwrapDefaultExport()` so dynamic `import()` works identically in development (`tsx` over `src/*.ts`) and compiled production (`node dist/*.js`).
- Validates each command with the `isBaseCommand()` type guard (`data` object + `execute` function).

### A. Command Deployment (`src/deploy-commands.ts`)
1. Reads `CLIENT_ID`, `GUILD_ID`, and `DISCORD_TOKEN` from environment variables (fails fast if any are missing).
2. Calls `discoverCommands()` to load all commands under `commands/`.
3. Serializes each command with `command.data.toJSON()` and sends a `PUT` request to `Routes.applicationGuildCommands(clientId, guildId)` via Discord's REST API.

### B. Runtime Boot (`src/index.ts`)
1. Validates `DISCORD_TOKEN` and instantiates `ExtendedClient` (`src/types/extendedClient.ts`) with `GatewayIntentBits.Guilds` and `GatewayIntentBits.GuildVoiceStates`.
2. `loadCommands()` calls `discoverCommands()` and stores each command in `client.commands` (`Collection<string, BaseCommand>`).
3. Logs in to Discord and listens for `Events.InteractionCreate`:
   - **Autocomplete (`interaction.isAutocomplete()`):** Dispatches to `command.autocomplete(interaction)`.
   - **Slash Command (`interaction.isChatInputCommand()`):** Dispatches to `command.execute(interaction)`. Any uncaught error falls back to an ephemeral error message.

---

## 3. Data Storage & Audio Source Model

All persistent catalog and playlist data is decoupled from `/bot` source code and stored under `MEDIA_DIR` (resolved via `path.resolve(BOT_ROOT, process.env.MEDIA_DIR?.trim() || '../media')`):
- **Docker Compose Deployment:** Uses the Docker-managed named volume `aristobot_media` mounted at `/app/media` (`MEDIA_DIR=/app/media`). Because Docker manages the volume internally rather than binding a host path, storage works identically on Windows, Linux, and macOS.
- **Native Host Runs:** Defaults to `../media` at the repository root (or any custom relative/absolute path set in `MEDIA_DIR`).

This storage layer is managed by `src/lib/libraryStore.ts` (`LibraryData` in `src/types/library.ts`):

- **Automatic Initialization:** `ensureMediaDirectories()` creates `MEDIA_DIR` and `MEDIA_DIR/tracks/` automatically if they do not exist, and `readLibrary()` initializes an empty `library.json` when missing.
- **Atomic Writes:** `writeLibrary()` writes JSON to a temporary file (`library.json.<pid>.<uuid>.tmp`) and renames it over `MEDIA_DIR/library.json` to avoid corruption on partial writes.
- **Tracks (`Track`):**
  - Identified by `trk_<8-char-uuid>`.
  - Fields: `id`, `title`, `artists[]`, `genres[]`, `durationSec`, `status` (`'ready' | 'pending_metadata'`), `source`, `createdAt`, `updatedAt`.
- **Track Sources (`TrackSource`):**
  - `LocalTrackSource` (`kind: 'local'`): Points to `<fileName>` inside `MEDIA_DIR/tracks/` (`relativePath`: `tracks/<fileName>`). Resolved safely via `resolveLocalTrackPath(track)`.
  - `DriveTrackSource` (`kind: 'drive'`): Typed in `src/types/library.ts` with `fileId: string` as the extension point for future Google Drive streaming.
- **Playlists (`Playlist`):**
  - Identified by `pl_<8-char-uuid>`, scoped to `ownerId` (Discord user ID) and normalized `name` (lowercase, spaces replaced by `-`, matching `/^[a-z0-9_-]+$/`), holding an ordered `trackIds[]` array.

---

## 4. End-to-End Flows by Command Group

### A. Utility Commands (`src/commands/basics/`)
| Command | Flow |
| :--- | :--- |
| `/ping` | Immediately replies `"Pong!"`. |
| `/server` | Checks `interaction.guild`; replies with `guild.name` and `guild.memberCount` (or an ephemeral warning if used outside a server). |
| `/user` | Checks `interaction.inGuild()`; casts `interaction.member` to `GuildMember` and replies with `user.username` and `member.joinedAt`. |

### B. Catalog & Metadata Commands (`src/commands/library/`)

1. **`/track-upload`** *(Admin only)*
   - Validates admin permission, `.mp3` extension, and `<= 25 MB` file size.
   - Normalizes `artists` (1–10 items), `genres` (0–8 items), and `title` via `src/lib/validators.ts` (preserving canonical casing of existing artists/genres in `library.json`).
   - Ensures storage directories exist and verifies available disk space via `assertSufficientDiskSpace()` (`fs.statfs` against `MEDIA_DIR/tracks` with a 1 MB metadata buffer) both before downloading and before writing.
   - Downloads the Discord attachment via `fetch(attachment.url)`, writes to a temporary file, renames it atomically to `MEDIA_DIR/tracks/trk_<id>.mp3`, and extracts `durationSec` automatically via `getAudioDurationSec()` (`src/lib/audioMetadata.ts` using `FFMPEG_PATH` or `ffmpeg-static`).
   - Calls `createLocalTrack(..., { markPendingMetadata: false })` so the track is saved in `MEDIA_DIR/library.json` with `status: 'ready'`.
   - If any step fails (including `ENOSPC`), both the temporary file and target `.mp3` are deleted so no incomplete file remains, and `handleLibraryCommandError()` sends an ephemeral error.

2. **`/scan-tracks`** *(Admin only)*
   - Calls `scanTracksDirectory({ registerMissing })` in `src/lib/trackScanner.ts`.
   - Compares `.mp3` files in `MEDIA_DIR/tracks/` against `library.tracks`:
     - Reports unregistered `.mp3` files on disk, orphan entries in `library.json` whose files are missing, and broken `trackIds` inside playlists.
     - When `register: true`, renames each unregistered `.mp3` to `trk_<id>.mp3`, extracts `durationSec` via `getAudioDurationSec()`, and registers it via `createLocalTrack()` with `artists: ['Unknown']` and `status: 'pending_metadata'`.

3. **`/track-edit`** *(Admin only)*
   - Uses autocomplete on `track` (prioritizing `pending_metadata` tracks via `searchTracks()`), `artists`, and `genres` (comma-aware autocomplete via `buildCommaAutocompleteChoices()`).
   - Resolves the target track via `findTrackByIdOrQuery()`, automatically recalculates `durationSec` from the local `.mp3` via `getAudioDurationSec()`, validates updates, and calls `updateTrackMetadata(track.id, { ..., markReady: true })`, transitioning `pending_metadata` tracks to `ready`.

4. **`/track-delete`** *(Admin only)*
   - Validates admin permission and resolves the target track via `findTrackByIdOrQuery()` (with autocomplete across all tracks, including `pending_metadata`).
   - Calls `playerManager.removeTrackFromAllQueues(track.id)` to remove any queued occurrences and stop active playback if that track is currently playing (allowing the file stream to close cleanly before unlinking).
   - Calls `deleteTrackFromLibrary(track.id)` in `src/lib/libraryStore.ts`, which unlinks the `.mp3` file from `MEDIA_DIR/tracks/` (tolerating `ENOENT` and retrying briefly on `EBUSY`/`EPERM`), removes the entry from `library.tracks`, cleans `track.id` from all `library.playlists`, and writes `library.json` atomically.

5. **`/tracks`**
   - Reads `MEDIA_DIR/library.json` and filters by `status`, `artist`, and/or `genre`.
   - Paginates results (`PAGE_SIZE = 10`) into an ephemeral embed showing track status badges (`✅` / `⏳`), artists, genres, duration, and track ID.

6. **`/playlist` (`create` | `add` | `remove` | `view` | `delete`)**
   - **`create`:** Normalizes `name` (`normalizePlaylistName`) and creates an empty playlist in `library.json` for `interaction.user.id`.
   - **`add`:** Resolves the track (`findTrackByIdOrQuery`), rejects tracks in `pending_metadata`, and appends `track.id` to the user's playlist via `addTrackToUserPlaylist()`.
   - **`remove`:** Autocompletes tracks inside the selected playlist and removes `track.id` via `removeTrackFromUserPlaylist()` (owner-only; leaves `.mp3` files untouched).
   - **`view`:** Lists all playlists for the target `user` (defaults to caller) or displays the tracklist of a specific playlist.
   - **`delete`:** Deletes the playlist entry from `library.json` via `deleteUserPlaylist()` (owner-only) without deleting any `.mp3` files.

### C. Voice Playback & Queue Management (`src/commands/voice/` + `src/lib/playerManager.ts`)

```mermaid
sequenceDiagram
    actor User
    participant Cmd as Voice Command (/play, /play-random, /playlist-play, /pause, /resume, /seek, /skip, /stop)
    participant Store as libraryStore / playlistService
    participant PM as PlayerManager (per-guild state)
    participant Prov as AudioProvider (LocalAudioProvider)
    participant Voice as "@discordjs/voice + ffmpeg"

    User->>Cmd: /play, /play-random, or /playlist-play
    Cmd->>Cmd: Validate guild & caller voiceChannel
    Cmd->>Store: Load track(s) & filter status === 'ready'
    Cmd->>PM: enqueueAndPlay({ guildId, channel, tracks, requestedById })
    PM->>PM: Reject if active in a different voice channel
    PM->>Voice: joinVoiceChannel() + wait Ready (15s timeout)
    PM->>PM: Push QueuedTrack(s) to state.queue
    alt Player was idle
        PM->>PM: playNextInQueue() shifts next QueuedTrack
        PM->>Prov: getAudioStream(track)
        Prov->>Prov: resolveLocalTrackPath(track) inside MEDIA_DIR/tracks & fs.R_OK
        Prov-->>PM: Node Readable stream
        PM->>Voice: createAudioResource(stream) + player.play(resource)
        Cmd-->>User: "Playing <track> in <channel>"
    else Player already active
        Cmd-->>User: "Added to queue"
    end

    Note over Voice,PM: When track ends (Idle) or errors
    Voice->>PM: AudioPlayerStatus.Idle / error
    PM->>PM: handleTrackFinished() -> playNextInQueue()
    alt state.queue is empty
        PM->>PM: scheduleIdleDisconnect(30,000 ms)
        PM->>Voice: After 30s idle -> disconnect() & destroy connection
    end
```

1. **Per-Guild State (`GuildPlaybackState`):**
   - `PlayerManager` maintains a `Map<string, GuildPlaybackState>` keyed by `guildId`, storing `voiceChannelId`, `connection`, `player` (`NoSubscriberBehavior.Pause`), `current`, `currentResource`, `seekOffsetMs`, `queue`, and `idleTimer`.
2. **Channel & Connection Guards:**
   - If the bot is already playing or has a non-empty queue in another voice channel of the same server, `enqueueAndPlay()` throws a `LibraryError('INVALID_INPUT', ...)` instead of interrupting playback.
   - `ensureVoiceConnection()` checks `channel.joinable`, joins with `selfDeaf: true`, waits up to 15 seconds for `VoiceConnectionStatus.Ready`, and handles unexpected disconnections (attempting reconnection for 5s before cleaning up).
3. **Audio Provider Abstraction (`src/lib/audioProvider.ts`):**
   - `PlayerManager` depends on the `AudioProvider` interface (`getAudioStream(track: Track, options?: { seekSec?: number }): Promise<AudioStreamResult>`), defaulting to `LocalAudioProvider`.
   - **Local Playback (Implemented):** `LocalAudioProvider` calls `resolveLocalTrackPath(track)` (in `src/lib/libraryStore.ts`), which validates `track.source.kind === 'local'`, resolves `track.source.fileName` inside `MEDIA_DIR/tracks`, prevents path traversal outside the tracks directory, and checks `fs.constants.R_OK`. When `seekSec === 0`, it returns `fs.createReadStream(fullPath)` with `StreamType.Arbitrary`. When `seekSec > 0`, it spawns FFmpeg (`FFMPEG_PATH` / `ffmpeg-static`) at `-ss <seekSec>` outputting `48 kHz` stereo Ogg/Opus (`StreamType.OggOpus`, demuxed directly via `OggOpusDemuxer` with no JS/native Opus encoder required), killing the child process cleanly if the consumer destroys the stream early.
   - **Google Drive Playback (Extension Point):** `DriveTrackSource` (`kind: 'drive'`, `fileId`) is already defined in `src/types/library.ts`. Currently, passing a non-local track to `LocalAudioProvider` throws `LibraryError('INVALID_INPUT', 'Track "<id>" does not have a local source...')`. Supporting Google Drive playback only requires implementing a `DriveAudioProvider` (or composite `AudioProvider` router) that returns an `AudioStreamResult` for `track.source.kind === 'drive'` and injecting it into `PlayerManager`.
4. **Transcoding & Resource Creation:**
   - `createTrackResource()` sets `process.env.FFMPEG_PATH` from `ffmpeg-static` if not already set (in Docker, `FFMPEG_PATH=/usr/bin/ffmpeg` points to the standalone static binary from `mwader/static-ffmpeg:7.1`), wraps the stream with `createAudioResource(stream, { inputType, inlineVolume: false })`, and calls `state.player.play(resource)`.
5. **Queue Inspection, Exact Progress, Pause/Resume, Seeking, Advancement, `/skip`, `/stop`, and Idle Disconnect:**
   - **`/queue`:** Calls `playerManager.getQueueSnapshot(guildId)` to read `current`, `elapsedSec`, `elapsedMs`, `durationMs`, `isPaused`, `voiceChannelId`, and a copy of `queue` without mutating state, returning an ephemeral paginated embed (10 upcoming tracks per page).
   - **Exact Progress Tracking:** `getElapsedMs()` computes `seekOffsetMs + (currentResource?.playbackDuration ?? 0)`, counting actual Opus frames dispatched by `@discordjs/voice` (so it automatically excludes FFmpeg startup buffering and freezes during `Paused`, `AutoPaused`, and `Buffering`) and clamping to `[0, durationSec * 1000]`.
   - **`/pause` & `/resume`:** Verify a track is active and the caller is in the same voice channel (`assertSameVoiceChannel`), then call `state.player.pause(true)` or `state.player.unpause()`. Pausing does not emit `AudioPlayerStatus.Idle`, so the queue, voice connection, and idle timer remain intact while `AudioResource.playbackDuration` freezes automatically.
   - **`/seek`:** Parses `position` (`MM:SS`, `HH:MM:SS`, or seconds) via `parseSeekPosition()`, verifies `0 <= targetSec < durationSec`, opens a seeked stream via `createTrackResource(track, targetSec)`, updates `state.currentResource` and `state.seekOffsetMs = targetSec * 1000`, and calls `state.player.play(resource)` (which replaces the active resource without emitting `Idle`).
   - **`/skip`:** Verifies a track is playing (or paused) and the caller is in the same voice channel (`assertSameVoiceChannel`), then calls `state.player.stop(true)`. Stopping the player emits `AudioPlayerStatus.Idle`, triggering `handleTrackFinished()` -> `playNextInQueue()`.
   - **`/stop`:** Verifies the caller is in the same voice channel (when connected), clears `idleTimer`, empties `state.queue`, resets `current`, `currentResource`, and `seekOffsetMs`, stops the player, and destroys the `VoiceConnection`.
   - **Auto-Disconnect:** When `playNextInQueue()` finds `state.queue` empty, it starts a 30-second timer (`scheduleIdleDisconnect`). If no new track starts within 30 seconds, `disconnect()` runs automatically.

---

## 5. Error Handling Flow

- Domain and validation failures raise `LibraryError` (`src/lib/libraryErrors.ts`) with one of five codes: `INVALID_INPUT`, `NOT_FOUND`, `ALREADY_EXISTS`, `CORRUPT_LIBRARY`, or `IO_ERROR`.
- Commands wrap execution in `try/catch` and pass errors to `handleLibraryCommandError(interaction, error)` (`src/lib/discordErrorHandler.ts`).
- If the error is a `LibraryError`, it replies (or follows up if deferred/replied) with an ephemeral message formatted as:
  `⚠️ **Library Error (<CODE>):** <message>`
- Non-`LibraryError` exceptions bubble up to the global interaction handler in `src/index.ts`, which logs the stack trace and sends a generic ephemeral error message.
