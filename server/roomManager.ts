import crypto from 'crypto';
import type { WebSocket } from 'ws';
import {
  DEFAULT_SCHEDULE_LEAD_MS,
  MAX_PARTICIPANTS_PER_ROOM,
  MAX_TRACKS_PER_ROOM,
  MAX_FILE_SIZE_BYTES,
  MAX_TRACK_DURATION_SEC,
  RECONNECT_GRACE_MS,
  ROOM_TTL_MS,
  type ConnectionState,
  type DownloadState,
  type ParticipantView,
  type PlaybackState,
  type PlaybackStatus,
  type RoomSnapshot,
  type ServerWsMessage,
  type SyncQuality,
  type TrackMeta,
} from '../shared/protocol';
import { computeScheduleLeadMs, getExpectedPlaybackOffsetSec } from '../shared/syncMath';
import { TempAudioStorage } from './storage';
import { generateRoomCode, generateSecretToken, tokensEqual } from './validation';

interface ParticipantInternal {
  id: string;
  name: string;
  isHost: boolean;
  token: string;
  ws: WebSocket | null;
  connectionState: ConnectionState;
  lastSeenServerMs: number;
  disconnectedAtServerMs: number | null;
  downloadTrackId: string | null;
  downloadState: DownloadState;
  downloadProgress: number;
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

export interface RoomInternal {
  roomCode: string;
  hostToken: string;
  createdAtServerMs: number;
  expiresAtServerMs: number;
  stateVersion: number;
  playlist: TrackMeta[];
  currentTrackIndex: number;
  playback: PlaybackState;
  participants: Map<string, ParticipantInternal>;
}

/** Monotonic server clock in milliseconds (immune to wall-clock jumps). */
export function serverNowMs(): number {
  return performance.now();
}

export class RoomManager {
  private rooms = new Map<string, RoomInternal>();
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(private readonly storage: TempAudioStorage) {}

  startSweepLoop(intervalMs = 30_000): void {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => {
      void this.sweepExpired();
    }, intervalMs);
    this.cleanupTimer.unref?.();
  }

  stopSweepLoop(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  createRoom(hostName: string): {
    roomCode: string;
    hostToken: string;
    participantId: string;
    snapshot: RoomSnapshot;
  } {
    const existingCodes = new Set(this.rooms.keys());
    const roomCode = generateRoomCode(existingCodes);
    const hostToken = generateSecretToken(24);
    const participantId = `p_${crypto.randomBytes(6).toString('hex')}`;
    const now = serverNowMs();

    const hostParticipant: ParticipantInternal = {
      id: participantId,
      name: hostName.trim() || 'Host',
      isHost: true,
      token: hostToken,
      ws: null,
      connectionState: 'reconnecting',
      lastSeenServerMs: now,
      disconnectedAtServerMs: null,
      downloadTrackId: null,
      downloadState: 'idle',
      downloadProgress: 0,
      isReady: false,
      audioContextState: 'suspended',
      playbackStatus: 'stopped',
      clockOffsetMs: null,
      rttMs: null,
      jitterMs: null,
      syncQuality: 'unsynced',
      deviceDelayMs: 0,
      driftMs: null,
    };

    const room: RoomInternal = {
      roomCode,
      hostToken,
      createdAtServerMs: now,
      expiresAtServerMs: now + ROOM_TTL_MS,
      stateVersion: 1,
      playlist: [],
      currentTrackIndex: -1,
      playback: {
        status: 'stopped',
        trackId: null,
        anchorServerMs: now,
        anchorOffsetSec: 0,
        commandSeq: 1,
        scheduledLeadMs: DEFAULT_SCHEDULE_LEAD_MS,
      },
      participants: new Map([[participantId, hostParticipant]]),
    };

    this.storage.ensureRoomDir(roomCode);
    this.rooms.set(roomCode, room);

    return {
      roomCode,
      hostToken,
      participantId,
      snapshot: this.buildSnapshot(room),
    };
  }

  joinRoom(
    roomCode: string,
    name: string,
    existingSessionToken?: string
  ): {
    participantId: string;
    sessionToken: string;
    role: 'host' | 'participant';
    snapshot: RoomSnapshot;
    reconnected: boolean;
  } | { error: string; status: number } {
    const room = this.rooms.get(roomCode);
    if (!room) {
      return { error: 'Room not found or has expired.', status: 404 };
    }

    const now = serverNowMs();
    room.expiresAtServerMs = now + ROOM_TTL_MS;

    // Support reconnect with valid existing token
    if (existingSessionToken) {
      for (const participant of room.participants.values()) {
        if (tokensEqual(participant.token, existingSessionToken)) {
          participant.name = name.trim() || participant.name;
          participant.lastSeenServerMs = now;
          participant.disconnectedAtServerMs = null;
          room.stateVersion++;
          return {
            participantId: participant.id,
            sessionToken: participant.token,
            role: participant.isHost ? 'host' : 'participant',
            snapshot: this.buildSnapshot(room),
            reconnected: true,
          };
        }
      }
    }

    if (room.participants.size >= MAX_PARTICIPANTS_PER_ROOM) {
      return { error: `Room is full (max ${MAX_PARTICIPANTS_PER_ROOM} devices).`, status: 409 };
    }

    const participantId = `p_${crypto.randomBytes(6).toString('hex')}`;
    const sessionToken = generateSecretToken(24);
    const participant: ParticipantInternal = {
      id: participantId,
      name: name.trim(),
      isHost: false,
      token: sessionToken,
      ws: null,
      connectionState: 'reconnecting',
      lastSeenServerMs: now,
      disconnectedAtServerMs: null,
      downloadTrackId: null,
      downloadState: 'idle',
      downloadProgress: 0,
      isReady: false,
      audioContextState: 'suspended',
      playbackStatus: 'stopped',
      clockOffsetMs: null,
      rttMs: null,
      jitterMs: null,
      syncQuality: 'unsynced',
      deviceDelayMs: 0,
      driftMs: null,
    };

    room.participants.set(participantId, participant);
    room.stateVersion++;
    this.broadcastParticipants(room);

    return {
      participantId,
      sessionToken,
      role: 'participant',
      snapshot: this.buildSnapshot(room),
      reconnected: false,
    };
  }

  authenticateHttpToken(
    roomCode: string,
    token: string | undefined,
    requireHost = false
  ): { room: RoomInternal; participant: ParticipantInternal } | null {
    if (!token) return null;
    const room = this.rooms.get(roomCode);
    if (!room) return null;

    if (requireHost) {
      if (!tokensEqual(room.hostToken, token)) return null;
      const host = [...room.participants.values()].find((p) => p.isHost);
      return host ? { room, participant: host } : null;
    }

    for (const participant of room.participants.values()) {
      if (tokensEqual(participant.token, token)) {
        return { room, participant };
      }
    }
    return null;
  }

  attachWebSocket(
    roomCode: string,
    token: string,
    role: 'host' | 'participant',
    ws: WebSocket
  ): { room: RoomInternal; participant: ParticipantInternal } | null {
    const auth = this.authenticateHttpToken(roomCode, token, role === 'host');
    if (!auth) return null;

    const { room, participant } = auth;
    if (participant.ws && participant.ws !== ws) {
      try {
        participant.ws.close(4001, 'Replaced by new connection');
      } catch {
        // Ignore close errors
      }
    }

    const now = serverNowMs();
    participant.ws = ws;
    participant.connectionState = 'connected';
    participant.lastSeenServerMs = now;
    participant.disconnectedAtServerMs = null;
    room.expiresAtServerMs = now + ROOM_TTL_MS;
    room.stateVersion++;

    // Send authoritative full snapshot to the reconnecting/joining client
    this.sendTo(ws, {
      type: 'room:snapshot',
      snapshot: this.buildSnapshot(room),
      youParticipantId: participant.id,
      role: participant.isHost ? 'host' : 'participant',
    });

    this.broadcastParticipants(room);
    return auth;
  }

  detachWebSocket(roomCode: string, participantId: string, ws: WebSocket): void {
    const room = this.rooms.get(roomCode);
    if (!room) return;
    const participant = room.participants.get(participantId);
    if (!participant || participant.ws !== ws) return;

    const now = serverNowMs();
    participant.ws = null;
    participant.connectionState = 'disconnected';
    participant.disconnectedAtServerMs = now;
    participant.lastSeenServerMs = now;
    room.stateVersion++;
    this.broadcastParticipants(room);
  }

  getRoomAndParticipant(
    roomCode: string,
    participantId: string
  ): { room: RoomInternal; participant: ParticipantInternal } | null {
    const room = this.rooms.get(roomCode);
    if (!room) return null;
    const participant = room.participants.get(participantId);
    if (!participant) return null;
    return { room, participant };
  }

  updateParticipantStatus(
    room: RoomInternal,
    participant: ParticipantInternal,
    patch: Partial<{
      downloadTrackId: string | null;
      downloadState: DownloadState;
      downloadProgress: number;
      isReady: boolean;
      audioContextState: string;
      playbackStatus: PlaybackStatus;
      clockOffsetMs: number | null;
      rttMs: number | null;
      jitterMs: number | null;
      syncQuality: SyncQuality;
      deviceDelayMs: number;
      driftMs: number | null;
    }>
  ): void {
    const now = serverNowMs();
    participant.lastSeenServerMs = now;
    room.expiresAtServerMs = now + ROOM_TTL_MS;

    if (patch.downloadTrackId !== undefined) participant.downloadTrackId = patch.downloadTrackId;
    if (patch.downloadState !== undefined) participant.downloadState = patch.downloadState;
    if (patch.downloadProgress !== undefined) {
      participant.downloadProgress = Math.max(0, Math.min(100, Math.round(patch.downloadProgress)));
    }
    if (patch.isReady !== undefined) participant.isReady = patch.isReady;
    if (patch.audioContextState !== undefined) participant.audioContextState = patch.audioContextState;
    if (patch.playbackStatus !== undefined) participant.playbackStatus = patch.playbackStatus;
    if (patch.clockOffsetMs !== undefined) participant.clockOffsetMs = patch.clockOffsetMs;
    if (patch.rttMs !== undefined) participant.rttMs = patch.rttMs;
    if (patch.jitterMs !== undefined) participant.jitterMs = patch.jitterMs;
    if (patch.syncQuality !== undefined) participant.syncQuality = patch.syncQuality;
    if (patch.deviceDelayMs !== undefined) participant.deviceDelayMs = patch.deviceDelayMs;
    if (patch.driftMs !== undefined) participant.driftMs = patch.driftMs;

    room.stateVersion++;
    this.broadcastParticipants(room);
  }

  async addTrack(
    room: RoomInternal,
    track: TrackMeta,
    options?: { autoPlay?: boolean; selectImmediately?: boolean }
  ): Promise<{ ok: true; autoPlayed: boolean } | { error: string; status: number }> {
    const isSpotify = track.format === 'spotify';
    const autoPlay = !isSpotify && options?.autoPlay === true;
    const selectImmediately = options?.selectImmediately === true;

    if (room.playlist.length >= MAX_TRACKS_PER_ROOM) {
      if ((autoPlay || selectImmediately) && room.playlist.length > 0) {
        const [evicted] = room.playlist.splice(0, 1);
        if (evicted.format === 'mp3' || evicted.format === 'wav') {
          await this.storage.deleteTrack(room.roomCode, evicted.id, evicted.format);
        }
        if (room.currentTrackIndex > 0) {
          room.currentTrackIndex -= 1;
        }
      } else {
        return { error: `Playlist limit reached (${MAX_TRACKS_PER_ROOM} tracks max).`, status: 409 };
      }
    }

    room.playlist.push(track);
    room.expiresAtServerMs = serverNowMs() + ROOM_TTL_MS;

    const wasEmpty = room.currentTrackIndex === -1;
    if (autoPlay) {
      const targetIdx = room.playlist.length - 1;
      room.currentTrackIndex = targetIdx;
      this.resetReadinessForNewTrack(room, track.id);
      room.stateVersion++;
      this.broadcastPlaylist(room);
      this.broadcastParticipants(room);
      // Extra head start so connected phones can download & decode before the beat starts
      const hasPendingParticipants = [...room.participants.values()].some(
        (p) =>
          p.connectionState === 'connected' &&
          !p.isHost &&
          p.downloadTrackId !== track.id
      );
      this.schedulePlay(room, track.id, 0, hasPendingParticipants ? 3200 : 2600);
      return { ok: true, autoPlayed: true };
    }

    if (selectImmediately) {
      room.currentTrackIndex = room.playlist.length - 1;
      room.playback = {
        status: 'stopped',
        trackId: track.id,
        anchorServerMs: serverNowMs(),
        anchorOffsetSec: 0,
        commandSeq: room.playback.commandSeq + 1,
        scheduledLeadMs: DEFAULT_SCHEDULE_LEAD_MS,
      };
      this.resetReadinessForNewTrack(room, track.id);
      room.stateVersion++;
      this.broadcastPlaylist(room);
      this.broadcastParticipants(room);
      this.broadcastPlayback(room, 'track_change');
      return { ok: true, autoPlayed: false };
    }

    if (wasEmpty) {
      room.currentTrackIndex = 0;
      room.playback = {
        status: 'stopped',
        trackId: track.id,
        anchorServerMs: serverNowMs(),
        anchorOffsetSec: 0,
        commandSeq: room.playback.commandSeq + 1,
        scheduledLeadMs: DEFAULT_SCHEDULE_LEAD_MS,
      };
    }

    room.stateVersion++;
    this.broadcastPlaylist(room);
    if (wasEmpty) {
      this.broadcastPlayback(room, 'track_change');
    }
    return { ok: true, autoPlayed: false };
  }

  selectTrack(room: RoomInternal, trackId: string): boolean {
    const idx = room.playlist.findIndex((t) => t.id === trackId);
    if (idx === -1) return false;

    const now = serverNowMs();
    room.currentTrackIndex = idx;
    room.playback = {
      status: 'stopped',
      trackId,
      anchorServerMs: now,
      anchorOffsetSec: 0,
      commandSeq: room.playback.commandSeq + 1,
      scheduledLeadMs: DEFAULT_SCHEDULE_LEAD_MS,
    };
    this.resetReadinessForNewTrack(room, trackId);
    room.stateVersion++;
    this.broadcastPlaylist(room);
    this.broadcastParticipants(room);
    this.broadcastPlayback(room, 'track_change');
    return true;
  }

  async removeTrack(room: RoomInternal, trackId: string): Promise<boolean> {
    const idx = room.playlist.findIndex((t) => t.id === trackId);
    if (idx === -1) return false;

    const [removed] = room.playlist.splice(idx, 1);
    if (removed.format === 'mp3' || removed.format === 'wav') {
      await this.storage.deleteTrack(room.roomCode, removed.id, removed.format);
    }

    const wasCurrent = idx === room.currentTrackIndex;
    if (room.playlist.length === 0) {
      room.currentTrackIndex = -1;
      room.playback = {
        status: 'stopped',
        trackId: null,
        anchorServerMs: serverNowMs(),
        anchorOffsetSec: 0,
        commandSeq: room.playback.commandSeq + 1,
        scheduledLeadMs: DEFAULT_SCHEDULE_LEAD_MS,
      };
    } else if (wasCurrent) {
      room.currentTrackIndex = Math.min(idx, room.playlist.length - 1);
      const nextTrack = room.playlist[room.currentTrackIndex];
      room.playback = {
        status: 'stopped',
        trackId: nextTrack.id,
        anchorServerMs: serverNowMs(),
        anchorOffsetSec: 0,
        commandSeq: room.playback.commandSeq + 1,
        scheduledLeadMs: DEFAULT_SCHEDULE_LEAD_MS,
      };
      this.resetReadinessForNewTrack(room, nextTrack.id);
    } else if (idx < room.currentTrackIndex) {
      room.currentTrackIndex -= 1;
    }

    room.stateVersion++;
    this.broadcastPlaylist(room);
    if (wasCurrent) {
      this.broadcastParticipants(room);
      this.broadcastPlayback(room, 'track_change');
    }
    return true;
  }

  moveTrack(room: RoomInternal, trackId: string, direction: 'up' | 'down'): boolean {
    const idx = room.playlist.findIndex((t) => t.id === trackId);
    if (idx === -1) return false;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= room.playlist.length) return false;

    const currentTrackId = room.playlist[room.currentTrackIndex]?.id ?? null;
    const [moved] = room.playlist.splice(idx, 1);
    room.playlist.splice(targetIdx, 0, moved);
    if (currentTrackId) {
      room.currentTrackIndex = room.playlist.findIndex((t) => t.id === currentTrackId);
    }

    room.stateVersion++;
    this.broadcastPlaylist(room);
    return true;
  }

  schedulePlay(
    room: RoomInternal,
    trackId?: string,
    offsetSec?: number,
    minLeadMs?: number
  ): boolean {
    if (room.playlist.length === 0) return false;
    let targetIdx = room.currentTrackIndex;
    if (trackId) {
      const found = room.playlist.findIndex((t) => t.id === trackId);
      if (found === -1) return false;
      targetIdx = found;
    }
    if (targetIdx < 0 || targetIdx >= room.playlist.length) targetIdx = 0;

    const track = room.playlist[targetIdx];
    if (track.format === 'spotify') {
      // Official Spotify Embed does not expose reliable remote play/pause/seek sync
      return this.selectTrack(room, track.id);
    }
    const trackChanged = room.currentTrackIndex !== targetIdx || room.playback.trackId !== track.id;
    room.currentTrackIndex = targetIdx;

    const now = serverNowMs();
    const computedLead = this.computeRoomLeadMs(room);
    const leadMs = minLeadMs ? Math.max(computedLead, minLeadMs) : computedLead;
    const startOffset =
      offsetSec !== undefined
        ? this.clampOffset(track, offsetSec)
        : trackChanged
          ? 0
          : this.clampOffset(track, getExpectedPlaybackOffsetSec(room.playback, now));

    room.playback = {
      status: 'playing',
      trackId: track.id,
      anchorServerMs: now + leadMs,
      anchorOffsetSec: startOffset,
      commandSeq: room.playback.commandSeq + 1,
      scheduledLeadMs: leadMs,
    };

    if (trackChanged) {
      this.resetReadinessForNewTrack(room, track.id);
      this.broadcastPlaylist(room);
      this.broadcastParticipants(room);
    }

    room.expiresAtServerMs = now + ROOM_TTL_MS;
    room.stateVersion++;
    this.broadcastPlayback(room, 'play', leadMs);
    return true;
  }

  pausePlayback(room: RoomInternal, reportedOffsetSec?: number): void {
    const now = serverNowMs();
    const track = room.playlist[room.currentTrackIndex];
    const currentOffset =
      reportedOffsetSec !== undefined && track
        ? this.clampOffset(track, reportedOffsetSec)
        : track
          ? this.clampOffset(track, getExpectedPlaybackOffsetSec(room.playback, now))
          : 0;

    room.playback = {
      status: 'paused',
      trackId: room.playback.trackId,
      anchorServerMs: now,
      anchorOffsetSec: currentOffset,
      commandSeq: room.playback.commandSeq + 1,
      scheduledLeadMs: 0,
    };
    room.stateVersion++;
    this.broadcastPlayback(room, 'pause', 0);
  }

  resumePlayback(room: RoomInternal): boolean {
    if (!room.playback.trackId) return false;
    return this.schedulePlay(room, room.playback.trackId, room.playback.anchorOffsetSec);
  }

  seekPlayback(room: RoomInternal, offsetSec: number): boolean {
    const track = room.playlist[room.currentTrackIndex];
    if (!track) return false;
    const clamped = this.clampOffset(track, offsetSec);
    const now = serverNowMs();

    if (room.playback.status === 'playing' || room.playback.status === 'scheduled') {
      const leadMs = this.computeRoomLeadMs(room);
      room.playback = {
        status: 'playing',
        trackId: track.id,
        anchorServerMs: now + leadMs,
        anchorOffsetSec: clamped,
        commandSeq: room.playback.commandSeq + 1,
        scheduledLeadMs: leadMs,
      };
      room.stateVersion++;
      this.broadcastPlayback(room, 'seek', leadMs);
    } else {
      room.playback = {
        status: 'paused',
        trackId: track.id,
        anchorServerMs: now,
        anchorOffsetSec: clamped,
        commandSeq: room.playback.commandSeq + 1,
        scheduledLeadMs: 0,
      };
      room.stateVersion++;
      this.broadcastPlayback(room, 'seek', 0);
    }
    return true;
  }

  stepTrack(room: RoomInternal, delta: 1 | -1): boolean {
    if (room.playlist.length === 0) return false;
    const nextIdx =
      (room.currentTrackIndex + delta + room.playlist.length) % room.playlist.length;
    const track = room.playlist[nextIdx];
    const shouldAutoPlay = room.playback.status === 'playing';
    if (shouldAutoPlay) {
      return this.schedulePlay(room, track.id, 0);
    }
    return this.selectTrack(room, track.id);
  }

  scheduleBeep(room: RoomInternal, customLeadMs?: number): {
    beepId: string;
    serverStartMs: number;
    leadMs: number;
  } {
    const now = serverNowMs();
    const leadMs = customLeadMs ?? Math.max(1200, this.computeRoomLeadMs(room));
    const beepId = `beep_${crypto.randomBytes(4).toString('hex')}`;
    const commandSeq = room.playback.commandSeq + 1;
    room.playback.commandSeq = commandSeq;

    const msg: ServerWsMessage = {
      type: 'sync:beep',
      beepId,
      serverStartMs: now + leadMs,
      serverNowMs: now,
      leadMs,
      frequencyHz: 880,
      durationMs: 140,
      commandSeq,
    };
    this.broadcast(room, msg);
    return { beepId, serverStartMs: now + leadMs, leadMs };
  }

  async closeRoom(roomCode: string, reason: 'host_closed' | 'expired' = 'host_closed'): Promise<boolean> {
    const room = this.rooms.get(roomCode);
    if (!room) return false;

    this.broadcast(room, { type: 'room:closed', reason });
    for (const participant of room.participants.values()) {
      if (participant.ws) {
        try {
          participant.ws.close(1000, reason);
        } catch {
          // Ignore close errors
        }
        participant.ws = null;
      }
    }
    this.rooms.delete(roomCode);
    await this.storage.deleteRoom(roomCode);
    return true;
  }

  private async sweepExpired(): Promise<void> {
    const now = serverNowMs();
    for (const [code, room] of this.rooms.entries()) {
      if (now >= room.expiresAtServerMs) {
        await this.closeRoom(code, 'expired');
        continue;
      }

      // Drop non-host participants disconnected past grace period
      let removedAny = false;
      for (const [pid, p] of room.participants.entries()) {
        if (
          !p.isHost &&
          p.connectionState === 'disconnected' &&
          p.disconnectedAtServerMs !== null &&
          now - p.disconnectedAtServerMs > RECONNECT_GRACE_MS
        ) {
          room.participants.delete(pid);
          removedAny = true;
        }
      }
      if (removedAny) {
        room.stateVersion++;
        this.broadcastParticipants(room);
      }
    }
  }

  private computeRoomLeadMs(room: RoomInternal): number {
    const rtts = [...room.participants.values()]
      .filter((p) => p.connectionState === 'connected')
      .map((p) => p.rttMs);
    return computeScheduleLeadMs(rtts);
  }

  private clampOffset(track: TrackMeta, offsetSec: number): number {
    const safe = Math.max(0, Number.isFinite(offsetSec) ? offsetSec : 0);
    if (track.durationSec !== null && track.durationSec > 0) {
      return Math.min(Math.max(0, track.durationSec - 0.1), safe);
    }
    return safe;
  }

  private resetReadinessForNewTrack(room: RoomInternal, trackId: string): void {
    for (const p of room.participants.values()) {
      if (p.downloadTrackId !== trackId) {
        p.downloadState = 'idle';
        p.downloadProgress = 0;
        p.isReady = false;
      }
    }
  }

  private toParticipantView(p: ParticipantInternal): ParticipantView {
    return {
      id: p.id,
      name: p.name,
      isHost: p.isHost,
      connectionState: p.connectionState,
      lastSeenServerMs: p.lastSeenServerMs,
      downloadTrackId: p.downloadTrackId,
      downloadState: p.downloadState,
      downloadProgress: p.downloadProgress,
      isReady: p.isReady,
      audioContextState: p.audioContextState,
      playbackStatus: p.playbackStatus,
      clockOffsetMs: p.clockOffsetMs,
      rttMs: p.rttMs,
      jitterMs: p.jitterMs,
      syncQuality: p.syncQuality,
      deviceDelayMs: p.deviceDelayMs,
      driftMs: p.driftMs,
    };
  }

  buildSnapshot(room: RoomInternal): RoomSnapshot {
    const participants = [...room.participants.values()].map((p) => this.toParticipantView(p));
    const hostConnected = [...room.participants.values()].some(
      (p) => p.isHost && p.connectionState === 'connected'
    );
    return {
      roomCode: room.roomCode,
      createdAtServerMs: room.createdAtServerMs,
      expiresAtServerMs: room.expiresAtServerMs,
      stateVersion: room.stateVersion,
      serverNowMs: serverNowMs(),
      playlist: [...room.playlist],
      currentTrackIndex: room.currentTrackIndex,
      playback: { ...room.playback },
      participants,
      hostConnected,
      limits: {
        maxParticipants: MAX_PARTICIPANTS_PER_ROOM,
        maxTracks: MAX_TRACKS_PER_ROOM,
        maxFileSizeBytes: MAX_FILE_SIZE_BYTES,
        maxTrackDurationSec: MAX_TRACK_DURATION_SEC,
      },
    };
  }

  private sendTo(ws: WebSocket, msg: ServerWsMessage): void {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(msg));
    }
  }

  private broadcast(room: RoomInternal, msg: ServerWsMessage): void {
    const payload = JSON.stringify(msg);
    for (const p of room.participants.values()) {
      if (p.ws && p.ws.readyState === 1) {
        p.ws.send(payload);
      }
    }
  }

  private broadcastParticipants(room: RoomInternal): void {
    const participants = [...room.participants.values()].map((p) => this.toParticipantView(p));
    const hostConnected = [...room.participants.values()].some(
      (p) => p.isHost && p.connectionState === 'connected'
    );
    this.broadcast(room, {
      type: 'participants:update',
      participants,
      hostConnected,
      stateVersion: room.stateVersion,
    });
  }

  private broadcastPlaylist(room: RoomInternal): void {
    this.broadcast(room, {
      type: 'playlist:update',
      playlist: [...room.playlist],
      currentTrackIndex: room.currentTrackIndex,
      stateVersion: room.stateVersion,
    });
  }

  private broadcastPlayback(
    room: RoomInternal,
    command: 'play' | 'pause' | 'seek' | 'stop' | 'track_change',
    leadMs: number = room.playback.scheduledLeadMs
  ): void {
    this.broadcast(room, {
      type: 'playback:command',
      command,
      playback: { ...room.playback },
      currentTrackIndex: room.currentTrackIndex,
      serverNowMs: serverNowMs(),
      leadMs,
    });
  }
}
