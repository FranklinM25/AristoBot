import { Track } from './library';

export interface OrphanTrackInfo {
  trackId: string;
  title: string;
  fileName: string;
}

export interface BrokenPlaylistRef {
  playlistId: string;
  playlistName: string;
  ownerId: string;
  missingTrackId: string;
}

export interface ScanTracksOptions {
  /** If true, renames unregistered .mp3 files to trk_<id>.mp3 and registers them in library.json. */
  registerMissing?: boolean;
}

export interface ScanTracksReport {
  totalMp3Files: number;
  registeredCount: number;
  unregisteredFiles: string[];
  newlyRegisteredTracks: Track[];
  missingFiles: OrphanTrackInfo[];
  brokenPlaylistRefs: BrokenPlaylistRef[];
}

export interface TrackMetadataUpdates {
  title?: string;
  artists?: string[];
  genres?: string[];
  durationSec?: number | null;
  markReady?: boolean;
}
