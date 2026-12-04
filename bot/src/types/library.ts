export type TrackStatus = 'ready' | 'pending_metadata';

export interface LocalTrackSource {
  kind: 'local';
  /** File name inside media/tracks, e.g., trk_01j8x9k2m4.mp3 */
  fileName: string;
  /** Relative path from project root, e.g., media/tracks/trk_01j8x9k2m4.mp3 */
  relativePath: string;
}

export interface DriveTrackSource {
  kind: 'drive';
  fileId: string;
}

export type TrackSource = LocalTrackSource | DriveTrackSource;

export interface Track {
  id: string;
  title: string;
  artists: string[];
  genres: string[];
  durationSec: number | null;
  status: TrackStatus;
  source: TrackSource;
  createdAt: string;
  updatedAt: string;
}

export interface Playlist {
  id: string;
  ownerId: string;
  name: string;
  trackIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface LibraryData {
  version: 1;
  tracks: Track[];
  playlists: Playlist[];
}
