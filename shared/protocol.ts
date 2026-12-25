import { z } from 'zod';

/**
 * Shared limits and constants for PulseSync MVP.
 * Tuned for reliable mobile decoding (AudioBuffer PCM RAM budget).
 */
export const ROOM_CODE_LENGTH = 6;
export const MAX_PARTICIPANTS_PER_ROOM = 20;
export const MAX_TRACKS_PER_ROOM = 20;
export const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB per file
export const MAX_TRACK_DURATION_SEC = 10 * 60; // 10 minutes
export const ROOM_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours inactivity expiration
export const RECONNECT_GRACE_MS = 5 * 60 * 1000; // 5 minutes before dropping offline participant
export const DEFAULT_SCHEDULE_LEAD_MS = 1200; // Base future scheduling lead time
export const MIN_SCHEDULE_LEAD_MS = 700;
export const MAX_SCHEDULE_LEAD_MS = 3500;
export const DEVICE_DELAY_MIN_MS = -250;
export const DEVICE_DELAY_MAX_MS = 250;

export type ConnectionState = 'connected' | 'reconnecting' | 'disconnected';
export type DownloadState = 'idle' | 'downloading' | 'ready' | 'error';
export type PlaybackStatus = 'stopped' | 'scheduled' | 'playing' | 'paused';
export type SyncQuality = 'excellent' | 'good' | 'fair' | 'poor' | 'unsynced';

export interface TrackMeta {
  id: string;
  title: string;
  artist?: string | null;
  hasArtwork?: boolean;
  artworkMimeType?: string | null;
  originalName: string;
  mimeType: string;
  format: 'mp3' | 'wav' | 'youtube' | 'spotify';
  youtubeVideoId?: string;
  spotifyType?: 'track' | 'album' | 'playlist';
  spotifyId?: string;
  thumbnailUrl?: string | null;
  sizeBytes: number;
  durationSec: number | null;
  uploadedAtServerMs: number;
}

export interface ParticipantView {
  id: string;
  name: string;
  isHost: boolean;
  connectionState: ConnectionState;
  lastSeenServerMs: number;
  downloadTrackId: string | null;
  downloadState: DownloadState;
  downloadProgress: number; // 0..100
  isReady: boolean;
  audioContextState: string;
  playbackStatus: PlaybackStatus;
  clockOffsetMs: number | null;
  rttMs: number | null;
  jitterMs: number | null;
  syncQuality: SyncQuality;
  deviceDelayMs: number;
  driftMs: number | null;
}

export interface PlaybackState {
  status: PlaybackStatus;
  trackId: string | null;
  /** Monotonic server timestamp (ms) when track offset == anchorOffsetSec */
  anchorServerMs: number;
  /** Track offset in seconds at anchorServerMs */
  anchorOffsetSec: number;
  /** Monotonic command sequence number — clients ignore older commands */
  commandSeq: number;
  /** Lead time used for the latest scheduled command */
  scheduledLeadMs: number;
}

export interface RoomSnapshot {
  roomCode: string;
  createdAtServerMs: number;
  expiresAtServerMs: number;
  stateVersion: number;
  serverNowMs: number;
  playlist: TrackMeta[];
  currentTrackIndex: number;
  playback: PlaybackState;
  participants: ParticipantView[];
  hostConnected: boolean;
  limits: {
    maxParticipants: number;
    maxTracks: number;
    maxFileSizeBytes: number;
    maxTrackDurationSec: number;
  };
}

// ---------------------------------------------------------------------------
// Zod Validation Schemas (HTTP + WebSocket)
// ---------------------------------------------------------------------------

export const roomCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Room code must be exactly 6 digits');

export const displayNameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(32, 'Name must be 32 characters or fewer');

export const createRoomRequestSchema = z.object({
  hostName: displayNameSchema.optional().default('Host'),
});

export const joinRoomRequestSchema = z.object({
  roomCode: roomCodeSchema,
  name: displayNameSchema,
  sessionToken: z.string().min(10).max(128).optional(),
});

export const createDemoTrackSchema = z.object({
  preset: z.enum(['groove', 'pulse', 'chord']).optional().default('groove'),
});

export const addYoutubeTrackSchema = z.object({
  url: z.string().trim().min(5, 'Paste a YouTube link').max(500),
  title: z.string().trim().max(80).optional(),
  autoPlay: z.boolean().optional().default(true),
});

export const addSpotifyTrackSchema = z.object({
  url: z.string().trim().min(10, 'Paste a Spotify track, album, or playlist link').max(500),
  title: z.string().trim().max(80).optional(),
  selectImmediately: z.boolean().optional().default(true),
});

export const clientWsMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('auth:hello'),
    roomCode: roomCodeSchema,
    token: z.string().min(10).max(128),
    role: z.enum(['host', 'participant']),
  }),
  z.object({
    type: z.literal('sync:ping'),
    seq: z.number().int().nonnegative(),
    t0: z.number().finite(),
  }),
  z.object({
    type: z.literal('participant:status'),
    downloadTrackId: z.string().max(64).nullable().optional(),
    downloadState: z.enum(['idle', 'downloading', 'ready', 'error']).optional(),
    downloadProgress: z.number().min(0).max(100).optional(),
    isReady: z.boolean().optional(),
    audioContextState: z.string().max(32).optional(),
    playbackStatus: z.enum(['stopped', 'scheduled', 'playing', 'paused']).optional(),
    clockOffsetMs: z.number().finite().nullable().optional(),
    rttMs: z.number().finite().min(0).max(60000).nullable().optional(),
    jitterMs: z.number().finite().min(0).max(60000).nullable().optional(),
    syncQuality: z.enum(['excellent', 'good', 'fair', 'poor', 'unsynced']).optional(),
    deviceDelayMs: z.number().finite().min(DEVICE_DELAY_MIN_MS).max(DEVICE_DELAY_MAX_MS).optional(),
    driftMs: z.number().finite().min(-60000).max(60000).nullable().optional(),
  }),
  z.object({
    type: z.literal('host:select_track'),
    trackId: z.string().min(1).max(64),
  }),
  z.object({
    type: z.literal('host:remove_track'),
    trackId: z.string().min(1).max(64),
  }),
  z.object({
    type: z.literal('host:move_track'),
    trackId: z.string().min(1).max(64),
    direction: z.enum(['up', 'down']),
  }),
  z.object({
    type: z.literal('host:play'),
    trackId: z.string().min(1).max(64).optional(),
    offsetSec: z.number().finite().min(0).optional(),
  }),
  z.object({
    type: z.literal('host:pause'),
    offsetSec: z.number().finite().min(0).optional(),
  }),
  z.object({
    type: z.literal('host:resume'),
  }),
  z.object({
    type: z.literal('host:seek'),
    offsetSec: z.number().finite().min(0),
  }),
  z.object({
    type: z.literal('host:next'),
  }),
  z.object({
    type: z.literal('host:prev'),
  }),
  z.object({
    type: z.literal('host:schedule_beep'),
    leadMs: z.number().finite().min(500).max(5000).optional(),
  }),
  z.object({
    type: z.literal('host:close_room'),
  }),
]);

export type ClientWsMessage = z.infer<typeof clientWsMessageSchema>;

export type ServerWsMessage =
  | {
      type: 'room:snapshot';
      snapshot: RoomSnapshot;
      youParticipantId: string;
      role: 'host' | 'participant';
    }
  | {
      type: 'participants:update';
      participants: ParticipantView[];
      hostConnected: boolean;
      stateVersion: number;
    }
  | {
      type: 'playlist:update';
      playlist: TrackMeta[];
      currentTrackIndex: number;
      stateVersion: number;
    }
  | {
      type: 'sync:pong';
      seq: number;
      t0: number;
      t1: number;
      t2: number;
    }
  | {
      type: 'playback:command';
      command: 'play' | 'pause' | 'seek' | 'stop' | 'track_change';
      playback: PlaybackState;
      currentTrackIndex: number;
      serverNowMs: number;
      leadMs: number;
    }
  | {
      type: 'sync:beep';
      beepId: string;
      serverStartMs: number;
      serverNowMs: number;
      leadMs: number;
      frequencyHz: number;
      durationMs: number;
      commandSeq: number;
    }
  | {
      type: 'room:closed';
      reason: 'host_closed' | 'expired';
    }
  | {
      type: 'error';
      code: string;
      message: string;
    };
