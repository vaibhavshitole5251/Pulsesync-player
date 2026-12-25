import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Disc3,
  Download,
  ListMusic,
  LogOut,
  Sparkles,
  Users,
  Volume2,
  WifiOff,
} from 'lucide-react';
import type {
  DownloadState,
  ParticipantView,
  PlaybackStatus,
  RoomSnapshot,
  ServerWsMessage,
} from '../shared/protocol';
import {
  clientTimeToServerTime,
  getExpectedPlaybackOffsetSec,
  serverTimeToClientTime,
} from '../shared/syncMath';
import { SyncAudioEngine, type AudioDiagnostics } from './lib/audioEngine';
import { formatRoomCode, formatSignedMs, syncQualityLabel } from './lib/format';
import {
  clearRecentTracks,
  loadRecentTracks,
  recordRecentTrack,
  type RecentTrackEntry,
} from './lib/recentTracks';
import { PulseSyncWsClient, type SyncTelemetry } from './lib/wsClient';
import { DelaySlider } from './components/DelaySlider';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { HomeView } from './components/HomeView';
import { InstantPlayBar } from './components/InstantPlayBar';
import { ParticipantsList } from './components/ParticipantsList';
import { PlaybackControls } from './components/PlaybackControls';
import { PlaylistPanel } from './components/PlaylistPanel';
import { QrCodeCard } from './components/QrCodeCard';
import { SpotifyEmbedPlayer } from './components/SpotifyEmbedPlayer';
import { YoutubeSyncPlayer } from './components/YoutubeSyncPlayer';

const DELAY_STORAGE_KEY = 'pulsesync_device_delay_ms';

interface SessionState {
  roomCode: string;
  token: string;
  role: 'host' | 'participant';
  participantId: string;
}

type RoomTab = 'play' | 'playlist' | 'people' | 'sync';

function loadSavedDelayMs(): number {
  try {
    const raw = window.localStorage.getItem(DELAY_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= -250 && parsed <= 250) {
      return Math.round(parsed);
    }
  } catch {
    // Ignore storage errors
  }
  return 0;
}

export default function App() {
  const initialRoomCode = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('room') || '').replace(/\D/g, '').slice(0, 6);
  }, []);

  const [session, setSession] = useState<SessionState | null>(null);
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [wsState, setWsState] = useState<'connecting' | 'connected' | 'reconnecting' | 'closed'>('closed');
  const [activeTab, setActiveTab] = useState<RoomTab>('play');

  const [homeLoading, setHomeLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [joinedToast, setJoinedToast] = useState<string | null>(null);
  const [roomClosedReason, setRoomClosedReason] = useState<'host_closed' | 'expired' | null>(null);
  const [recentTracks, setRecentTracks] = useState<RecentTrackEntry[]>(() => loadRecentTracks());

  const [downloadState, setDownloadState] = useState<DownloadState>('idle');
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadedTrackId, setDownloadedTrackId] = useState<string | null>(null);
  const [artworkUrl, setArtworkUrl] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [localPlaybackStatus, setLocalPlaybackStatus] = useState<PlaybackStatus>('stopped');
  const [positionSec, setPositionSec] = useState(0);
  const [youtubeDurationSec, setYoutubeDurationSec] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [deviceDelayMs, setDeviceDelayMs] = useState<number>(() => loadSavedDelayMs());

  const [syncTelemetry, setSyncTelemetry] = useState<SyncTelemetry>({
    estimate: null,
    recentSamples: [],
    isBursting: false,
  });

  const [audioDiag, setAudioDiag] = useState<AudioDiagnostics>({
    contextState: 'uninitialized',
    sampleRate: null,
    baseLatencyMs: null,
    outputLatencyMs: null,
    decodedTrackId: null,
    decodedDurationSec: null,
    decodedApproxMemoryMb: null,
    lastDriftMs: null,
    currentPlaybackRate: 1,
    lastCorrectionMode: 'none',
    rescheduleCount: 0,
    wakeLockActive: false,
    wakeLockSupported: false,
    blockedByAutoplay: false,
    waitingForClockSync: false,
    downloadPhase: 'idle',
  });

  const [countdownMs, setCountdownMs] = useState<number | null>(null);
  const [beepServerStartMs, setBeepServerStartMs] = useState<number | null>(null);
  const [beepCountdownMs, setBeepCountdownMs] = useState<number | null>(null);

  const engineRef = useRef<SyncAudioEngine | null>(null);
  const wsClientRef = useRef<PulseSyncWsClient | null>(null);
  const lastCommandSeqRef = useRef<number>(0);
  const syncOffsetRef = useRef<number>(0);
  const noticeTimerRef = useRef<number | null>(null);
  const joinedToastTimerRef = useRef<number | null>(null);
  const knownParticipantIdsRef = useRef<Set<string>>(new Set());
  const snapshotRef = useRef<RoomSnapshot | null>(null);
  const sessionRef = useRef<SessionState | null>(null);
  const lastAutoAdvancedTrackIdRef = useRef<string | null>(null);
  const artworkBlobUrlRef = useRef<string | null>(null);
  const deviceDelayMsRef = useRef<number>(deviceDelayMs);

  snapshotRef.current = snapshot;
  sessionRef.current = session;
  deviceDelayMsRef.current = deviceDelayMs;

  const showNotice = useCallback((msg: string) => {
    setNoticeMsg(msg);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNoticeMsg(null), 3200);
  }, []);

  const showJoinedToast = useCallback((name: string) => {
    setJoinedToast(`${name} joined the room`);
    if (joinedToastTimerRef.current !== null) window.clearTimeout(joinedToastTimerRef.current);
    joinedToastTimerRef.current = window.setTimeout(() => setJoinedToast(null), 3400);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
      if (joinedToastTimerRef.current !== null) window.clearTimeout(joinedToastTimerRef.current);
      if (artworkBlobUrlRef.current) {
        URL.revokeObjectURL(artworkBlobUrlRef.current);
        artworkBlobUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const engine = new SyncAudioEngine();
    engine.setDeviceDelayMs(deviceDelayMs);
    engine.setVolume(volume);
    engineRef.current = engine;

    const unsubDiag = engine.onDiagnostics((diag) => setAudioDiag(diag));
    const unsubStatus = engine.onPlaybackStatus((status, driftMs) => {
      setLocalPlaybackStatus(status);
      wsClientRef.current?.send({
        type: 'participant:status',
        playbackStatus: status,
        driftMs,
      });
    });
    const unsubEnded = engine.onTrackEnded((finishedTrackId) => {
      const sess = sessionRef.current;
      const snap = snapshotRef.current;
      if (!sess || sess.role !== 'host' || !snap) return;
      if (snap.playlist.length <= 1) return;
      const activeTrack =
        snap.currentTrackIndex >= 0 ? snap.playlist[snap.currentTrackIndex] ?? null : null;
      if (!activeTrack || activeTrack.id !== finishedTrackId) return;
      if (lastAutoAdvancedTrackIdRef.current === finishedTrackId) return;
      lastAutoAdvancedTrackIdRef.current = finishedTrackId;
      wsClientRef.current?.send({ type: 'host:next' });
    });

    return () => {
      unsubDiag();
      unsubStatus();
      unsubEnded();
      engine.destroy();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setVolume(volume);
  }, [volume]);

  const handleDeviceDelayChange = useCallback((nextMs: number) => {
    const clamped = Math.max(-250, Math.min(250, Math.round(nextMs)));
    setDeviceDelayMs(clamped);
    try {
      window.localStorage.setItem(DELAY_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage error
    }
    engineRef.current?.setDeviceDelayMs(clamped);
    wsClientRef.current?.send({
      type: 'participant:status',
      deviceDelayMs: clamped,
    });
  }, []);

  const reportStatus = useCallback(
    (patch: Parameters<PulseSyncWsClient['send']>[0] & { type: 'participant:status' }) => {
      wsClientRef.current?.send(patch);
    },
    []
  );

  useEffect(() => {
    if (!session) return;
    lastCommandSeqRef.current = 0;
    lastAutoAdvancedTrackIdRef.current = null;

    const client = new PulseSyncWsClient(session.roomCode, session.token, session.role, {
      onConnectionChange: (state) => {
        setWsState(state);
      },
      onSyncUpdate: (telemetry) => {
        setSyncTelemetry(telemetry);
        if (telemetry.estimate) {
          syncOffsetRef.current = telemetry.estimate.offsetMs;
          engineRef.current?.setClockOffset(telemetry.estimate.offsetMs);
          client.send({
            type: 'participant:status',
            clockOffsetMs: Math.round(telemetry.estimate.offsetMs * 10) / 10,
            rttMs: Math.round(telemetry.estimate.rttMs * 10) / 10,
            jitterMs: Math.round(telemetry.estimate.jitterMs * 10) / 10,
            syncQuality: telemetry.estimate.quality,
            deviceDelayMs: deviceDelayMsRef.current,
          });
        }
      },
      onMessage: (msg: ServerWsMessage) => {
        if (msg.type === 'room:snapshot') {
          knownParticipantIdsRef.current = new Set(msg.snapshot.participants.map((p) => p.id));
          setSnapshot(msg.snapshot);
          if (msg.snapshot.playback.commandSeq >= lastCommandSeqRef.current) {
            lastCommandSeqRef.current = msg.snapshot.playback.commandSeq;
            engineRef.current?.applyPlaybackState(msg.snapshot.playback);
          }
          const decodedId = engineRef.current?.getDecodedTrackId() || null;
          client.send({
            type: 'participant:status',
            audioContextState: engineRef.current?.getDiagnostics().contextState || 'uninitialized',
            deviceDelayMs: deviceDelayMsRef.current,
            downloadTrackId: decodedId,
            downloadState: decodedId ? 'ready' : 'idle',
            downloadProgress: decodedId ? 100 : 0,
          });
          return;
        }

        if (msg.type === 'participants:update') {
          const prevIds = knownParticipantIdsRef.current;
          const newcomer = msg.participants.find(
            (p) => !prevIds.has(p.id) && p.id !== session.participantId && p.connectionState === 'connected'
          );
          knownParticipantIdsRef.current = new Set(msg.participants.map((p) => p.id));
          if (newcomer) {
            showJoinedToast(newcomer.name);
          }

          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  participants: msg.participants,
                  hostConnected: msg.hostConnected,
                  stateVersion: msg.stateVersion,
                }
              : prev
          );
          return;
        }

        if (msg.type === 'playlist:update') {
          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  playlist: msg.playlist,
                  currentTrackIndex: msg.currentTrackIndex,
                  stateVersion: msg.stateVersion,
                }
              : prev
          );
          return;
        }

        if (msg.type === 'playback:command') {
          if (msg.playback.commandSeq < lastCommandSeqRef.current) return;
          lastCommandSeqRef.current = msg.playback.commandSeq;
          lastAutoAdvancedTrackIdRef.current = null;

          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  playback: msg.playback,
                  currentTrackIndex: msg.currentTrackIndex,
                }
              : prev
          );
          engineRef.current?.applyPlaybackState(msg.playback);
          return;
        }

        if (msg.type === 'sync:beep') {
          setBeepServerStartMs(msg.serverStartMs);
          if (engineRef.current) {
            engineRef.current
              .scheduleTestBeep(msg.serverStartMs, msg.frequencyHz, msg.durationMs)
              .then(() => {
                showNotice('Sync beep scheduled on all devices');
              })
              .catch(() => {
                showNotice('Tap "Ready" or "Enable audio" to hear the scheduled beep');
              });
          }
          return;
        }

        if (msg.type === 'room:closed') {
          setRoomClosedReason(msg.reason);
          engineRef.current?.unloadTrack();
          setSnapshot(null);
          return;
        }

        if (msg.type === 'error') {
          setErrorMsg(msg.message);
        }
      },
    });

    wsClientRef.current = client;
    client.connect();

    return () => {
      client.disconnect();
      wsClientRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const currentTrack =
    snapshot && snapshot.currentTrackIndex >= 0
      ? snapshot.playlist[snapshot.currentTrackIndex] ?? null
      : null;

  const isYoutubeTrack = currentTrack?.format === 'youtube';
  const isSpotifyTrack = currentTrack?.format === 'spotify';

  // Fetch authenticated embedded ID3 artwork as a Blob URL (never put auth token in <img src>)
  useEffect(() => {
    let cancelled = false;
    const revokePrev = () => {
      if (artworkBlobUrlRef.current) {
        URL.revokeObjectURL(artworkBlobUrlRef.current);
        artworkBlobUrlRef.current = null;
      }
    };

    if (!session || !currentTrack || !currentTrack.hasArtwork) {
      revokePrev();
      setArtworkUrl(null);
      return;
    }

    const controller = new AbortController();
    fetch(
      `/api/rooms/${encodeURIComponent(session.roomCode)}/tracks/${encodeURIComponent(currentTrack.id)}/artwork`,
      {
        headers: { Authorization: `Bearer ${session.token}` },
        signal: controller.signal,
      }
    )
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (cancelled || !blob) return;
        revokePrev();
        const url = URL.createObjectURL(blob);
        artworkBlobUrlRef.current = url;
        setArtworkUrl(url);
      })
      .catch(() => {
        if (!cancelled) {
          revokePrev();
          setArtworkUrl(null);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [session, currentTrack]);

  // Persist non-sensitive recently played metadata locally once playback starts
  const playbackStatus = snapshot?.playback.status;
  useEffect(() => {
    if (!currentTrack || !playbackStatus) return;
    if (
      playbackStatus === 'playing' ||
      playbackStatus === 'scheduled' ||
      currentTrack.format === 'spotify'
    ) {
      setRecentTracks(recordRecentTrack(currentTrack));
    }
  }, [currentTrack, playbackStatus]);

  const downloadCurrentTrack = useCallback(async () => {
    if (!session || !currentTrack || !engineRef.current) return;
    const isLocalAudio = currentTrack.format !== 'youtube' && currentTrack.format !== 'spotify';
    const engineHasTrack = engineRef.current.getDecodedTrackId() === currentTrack.id;
    if (
      downloadedTrackId === currentTrack.id &&
      downloadState === 'ready' &&
      (!isLocalAudio || engineHasTrack)
    ) {
      return;
    }

    if (currentTrack.format === 'youtube' || currentTrack.format === 'spotify') {
      engineRef.current.unloadTrack();
      setDownloadedTrackId(currentTrack.id);
      setDownloadState('ready');
      setDownloadProgress(100);
      setDownloadError(null);
      setPositionSec(0);
      setYoutubeDurationSec(0);
      if (currentTrack.format === 'youtube') {
        reportStatus({
          type: 'participant:status',
          downloadTrackId: currentTrack.id,
          downloadState: 'ready',
          downloadProgress: 100,
          isReady: true,
        });
        setIsReady(true);
      } else {
        setLocalPlaybackStatus('stopped');
        reportStatus({
          type: 'participant:status',
          downloadTrackId: currentTrack.id,
          downloadState: 'ready',
          downloadProgress: 100,
          isReady: false,
          playbackStatus: 'stopped',
          driftMs: null,
        });
        setIsReady(false);
      }
      return;
    }

    setDownloadState('downloading');
    setDownloadProgress(0);
    setDownloadError(null);
    setIsReady(false);

    reportStatus({
      type: 'participant:status',
      downloadTrackId: currentTrack.id,
      downloadState: 'downloading',
      downloadProgress: 0,
      isReady: false,
    });

    try {
      const url = `/api/rooms/${encodeURIComponent(session.roomCode)}/tracks/${encodeURIComponent(currentTrack.id)}/audio`;
      await engineRef.current.loadTrack(url, currentTrack.id, session.token, (pct) => {
        setDownloadProgress(pct);
        if (pct === 100 || pct % 20 === 0) {
          reportStatus({
            type: 'participant:status',
            downloadTrackId: currentTrack.id,
            downloadState: pct === 100 ? 'ready' : 'downloading',
            downloadProgress: pct,
          });
        }
      });

      setDownloadedTrackId(currentTrack.id);
      setDownloadState('ready');
      setDownloadProgress(100);
      reportStatus({
        type: 'participant:status',
        downloadTrackId: currentTrack.id,
        downloadState: 'ready',
        downloadProgress: 100,
      });

      if (engineRef.current.getDiagnostics().contextState === 'running') {
        setIsReady(true);
        reportStatus({
          type: 'participant:status',
          isReady: true,
          audioContextState: 'running',
        });
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : 'Failed to download audio track.';
      setDownloadState('error');
      setDownloadError(msg);
      reportStatus({
        type: 'participant:status',
        downloadTrackId: currentTrack.id,
        downloadState: 'error',
        downloadProgress: 0,
        isReady: false,
      });
    }
  }, [session, currentTrack, downloadedTrackId, downloadState, reportStatus]);

  useEffect(() => {
    if (!currentTrack) {
      setDownloadedTrackId(null);
      setDownloadState('idle');
      setDownloadProgress(0);
      setDownloadError(null);
      return;
    }
    const isLocalAudio = currentTrack.format !== 'youtube' && currentTrack.format !== 'spotify';
    const engineMissingTrack =
      isLocalAudio && engineRef.current?.getDecodedTrackId() !== currentTrack.id;
    if (downloadedTrackId !== currentTrack.id || (downloadState === 'ready' && engineMissingTrack)) {
      void downloadCurrentTrack();
    }
  }, [currentTrack, downloadedTrackId, downloadState, downloadCurrentTrack]);

  // Catch up playback when mobile tab returns from background
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const snap = snapshotRef.current;
      const engine = engineRef.current;
      if (!snap || !engine) return;
      wsClientRef.current?.runClockSyncBurst(6, 90);
      if (snap.playback.status === 'playing' || snap.playback.status === 'scheduled') {
        engine.applyPlaybackState(snap.playback);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  useEffect(() => {
    if (!snapshot) {
      setPositionSec(0);
      setCountdownMs(null);
      setBeepCountdownMs(null);
      return;
    }

    const id = window.setInterval(() => {
      const nowClient = performance.now();
      const offset = syncOffsetRef.current;

      if (isYoutubeTrack) {
        // YoutubeSyncPlayer updates positionSec smoothly from its iframe loop
      } else if (engineRef.current) {
        setPositionSec(engineRef.current.getCurrentPlaybackPositionSec());
      } else {
        const nowServer = clientTimeToServerTime(nowClient, offset);
        setPositionSec(getExpectedPlaybackOffsetSec(snapshot.playback, nowServer));
      }

      if (snapshot.playback.status === 'playing' || snapshot.playback.status === 'scheduled') {
        const targetClient = serverTimeToClientTime(snapshot.playback.anchorServerMs, offset);
        const remaining = targetClient + deviceDelayMs - nowClient;
        setCountdownMs(remaining > 0 ? remaining : null);
      } else {
        setCountdownMs(null);
      }

      if (beepServerStartMs !== null) {
        const targetBeepClient = serverTimeToClientTime(beepServerStartMs, offset);
        const rem = targetBeepClient + deviceDelayMs - nowClient;
        if (rem > 0) {
          setBeepCountdownMs(rem);
        } else {
          setBeepCountdownMs(null);
          setBeepServerStartMs(null);
        }
      }
    }, 100);

    return () => window.clearInterval(id);
  }, [snapshot, deviceDelayMs, beepServerStartMs, isYoutubeTrack]);

  useEffect(() => {
    if (!session) return;
    reportStatus({
      type: 'participant:status',
      audioContextState: audioDiag.contextState,
    });
  }, [audioDiag.contextState, session, reportStatus]);

  const handleUnlockAndReady = async () => {
    if (!engineRef.current) return;
    try {
      const state = await engineRef.current.unlockContext();
      if (state === 'running') {
        const snap = snapshotRef.current;
        const active =
          snap && snap.currentTrackIndex >= 0
            ? snap.playlist[snap.currentTrackIndex] ?? null
            : null;
        const isLocal = active && active.format !== 'youtube' && active.format !== 'spotify';
        const trackReady =
          !active ||
          !isLocal ||
          engineRef.current.getDecodedTrackId() === active.id;

        setIsReady(trackReady);
        reportStatus({
          type: 'participant:status',
          isReady: trackReady,
          audioContextState: state,
        });
        // engine.unlockContext() already reschedules active playback internally;
        // ensure latest server snapshot is applied if audio wasn't previously scheduled.
        if (snap && (snap.playback.status === 'playing' || snap.playback.status === 'scheduled')) {
          engineRef.current.applyPlaybackState(snap.playback);
        }
        showNotice(
          trackReady
            ? 'Audio unlocked — playing in sync'
            : 'Audio unlocked — waiting for track download to finish'
        );
      }
    } catch {
      setErrorMsg('Browser blocked audio playback. Please tap Join Audio again.');
    }
  };

  const handleToggleWakeLock = async () => {
    if (!engineRef.current) return;
    const next = !audioDiag.wakeLockActive;
    const active = await engineRef.current.setWakeLock(next);
    showNotice(active ? 'Screen wake lock enabled' : 'Wake lock released');
  };

  const handleCreateRoom = async (hostName: string) => {
    setHomeLoading(true);
    setErrorMsg(null);
    setRoomClosedReason(null);
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostName }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data?.error || 'Could not create room.');
        return;
      }
      knownParticipantIdsRef.current = new Set(
        (data.snapshot?.participants || []).map((p: ParticipantView) => p.id)
      );
      setSnapshot(data.snapshot);
      setSession({
        roomCode: data.roomCode,
        token: data.hostToken,
        role: 'host',
        participantId: data.participantId,
      });
      setActiveTab('play');
      window.history.replaceState(null, '', `/?room=${encodeURIComponent(data.roomCode)}`);
      void engineRef.current?.unlockContext().catch(() => {});
    } catch {
      setErrorMsg('Unable to reach server. Please try again.');
    } finally {
      setHomeLoading(false);
    }
  };

  const handleJoinRoom = async (roomCode: string, displayName: string) => {
    setHomeLoading(true);
    setErrorMsg(null);
    setRoomClosedReason(null);
    try {
      const res = await fetch('/api/rooms/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomCode, name: displayName }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data?.error || 'Could not join room.');
        return;
      }
      knownParticipantIdsRef.current = new Set(
        (data.snapshot?.participants || []).map((p: ParticipantView) => p.id)
      );
      setSnapshot(data.snapshot);
      setSession({
        roomCode,
        token: data.sessionToken,
        role: data.role,
        participantId: data.participantId,
      });
      setActiveTab('play');
      window.history.replaceState(null, '', `/?room=${encodeURIComponent(roomCode)}`);
    } catch {
      setErrorMsg('Unable to reach server. Please try again.');
    } finally {
      setHomeLoading(false);
    }
  };

  const handleLeaveOrCloseRoom = async () => {
    if (!session) return;
    if (session.role === 'host') {
      try {
        await fetch(`/api/rooms/${encodeURIComponent(session.roomCode)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${session.token}` },
        });
      } catch {
        wsClientRef.current?.send({ type: 'host:close_room' });
      }
    }
    engineRef.current?.unloadTrack();
    wsClientRef.current?.disconnect();
    knownParticipantIdsRef.current = new Set();
    setSession(null);
    setSnapshot(null);
    setIsReady(false);
    setDownloadedTrackId(null);
    setDownloadState('idle');
    setErrorMsg(null);
    setJoinedToast(null);
    setRoomClosedReason(null);
    window.history.replaceState(null, '', '/');
  };

  const handleClearRecent = () => {
    clearRecentTracks();
    setRecentTracks([]);
  };

  const isHost = session?.role === 'host';
  const audioNeedsUnlock = audioDiag.contextState !== 'running';

  const handleHostPlay = async () => {
    if (audioNeedsUnlock) {
      await handleUnlockAndReady();
    }
    wsClientRef.current?.send({ type: 'host:play' });
  };

  const handleHostResume = async () => {
    if (audioNeedsUnlock) {
      await handleUnlockAndReady();
    }
    wsClientRef.current?.send({ type: 'host:resume' });
  };

  const handleHostPause = () => {
    const pos = isYoutubeTrack
      ? positionSec
      : engineRef.current?.getCurrentPlaybackPositionSec();
    wsClientRef.current?.send({
      type: 'host:pause',
      offsetSec: pos !== undefined && Number.isFinite(pos) ? pos : undefined,
    });
  };

  const handleHostSeek = (offsetSec: number) => {
    wsClientRef.current?.send({ type: 'host:seek', offsetSec });
  };

  const myParticipant: ParticipantView | undefined = snapshot?.participants.find(
    (p) => p.id === session?.participantId
  );
  const hostParticipant: ParticipantView | undefined = snapshot?.participants.find(
    (p) => p.isHost
  );

  if (roomClosedReason) {
    return (
      <div className="min-h-screen bg-[#050508] text-[#F5F7FF] flex flex-col">
        <header className="h-14 border-b border-white/[0.08] px-4 sm:px-6 flex items-center justify-between gap-6">
          <div className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-[#8B5CF6] to-[#38BDF8] flex items-center justify-center">
              <Disc3 className="w-4 h-4 text-white" />
            </span>
            <span className="font-display text-lg font-semibold tracking-tight">PulseSync</span>
          </div>
        </header>
        <main className="flex-1 flex items-center justify-center px-4">
          <div className="max-w-md w-full glass-panel rounded-3xl p-7 text-center space-y-4 animate-view-enter">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 flex items-center justify-center text-[#C4B5FD]">
              <Disc3 className="w-6 h-6" />
            </div>
            <h1 className="font-display text-2xl font-semibold">
              {roomClosedReason === 'expired' ? 'Room expired' : 'Room closed'}
            </h1>
            <p className="text-sm text-[#9AA3BA]">
              All temporary audio files for this room have been deleted from the server.
            </p>
            <button
              type="button"
              onClick={() => {
                setRoomClosedReason(null);
                setSession(null);
                setSnapshot(null);
                window.history.replaceState(null, '', '/');
              }}
              className="w-full min-h-[48px] rounded-2xl btn-neon-primary font-semibold text-sm cursor-pointer"
            >
              Back to home
            </button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050508] text-[#F5F7FF] flex flex-col relative overflow-x-clip">
      {/* Subtle ambient glow inside active room */}
      {session && snapshot && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 overflow-hidden -z-0"
        >
          <div className="absolute -top-32 -left-24 w-[28rem] h-[28rem] rounded-full bg-[#8B5CF6]/14 blur-[120px] animate-ambient-drift" />
          <div
            className="absolute top-1/3 -right-32 w-[26rem] h-[26rem] rounded-full bg-[#38BDF8]/12 blur-[120px] animate-ambient-drift"
            style={{ animationDelay: '-6s' }}
          />
        </div>
      )}

      {/* Top Bar */}
      <header className="sticky top-0 z-30 h-14 bg-[#050508]/80 backdrop-blur-xl border-b border-white/[0.08]">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-6">
          <a
            href="/"
            onClick={(e) => {
              if (!session) return;
              e.preventDefault();
            }}
            className="inline-flex items-center gap-2.5 text-[#F5F7FF] whitespace-nowrap shrink-0"
          >
            <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-[#8B5CF6] via-[#6366F1] to-[#38BDF8] flex items-center justify-center shadow-[0_0_18px_rgba(139,92,246,0.45)]">
              <Disc3 className="w-4 h-4 text-white" />
            </span>
            <span className="font-display text-lg font-semibold tracking-tight">PulseSync</span>
          </a>

          {session ? (
            <nav
              className="hidden md:flex items-center gap-6 text-sm font-medium"
              aria-label="Room sections"
            >
              {([
                ['play', 'Playback'],
                ['playlist', 'Playlist'],
                ['people', 'Devices'],
                ['sync', 'Sync diagnostics'],
              ] as const).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === tab
                      ? 'border-[#8B5CF6] text-[#F5F7FF]'
                      : 'border-transparent text-[#9AA3BA] hover:text-[#F5F7FF]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </nav>
          ) : (
            <div className="hidden md:flex items-center gap-6 text-sm text-[#9AA3BA]">
              <span className="whitespace-nowrap shrink-0">Local MP3/WAV sync</span>
              <span className="whitespace-nowrap shrink-0">QR room join</span>
              <span className="whitespace-nowrap shrink-0">No sign-up</span>
            </div>
          )}

          <div className="flex items-center gap-3 shrink-0">
            {session ? (
              <button
                type="button"
                onClick={() => void handleLeaveOrCloseRoom()}
                className="min-h-[38px] inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-white/[0.05] border border-white/[0.1] text-xs font-medium text-[#F5F7FF] hover:border-[#FB7185]/60 hover:text-[#FECDD3] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{isHost ? 'Close room' : 'Leave'}</span>
              </button>
            ) : (
              <span className="text-xs font-mono text-[#9AA3BA] whitespace-nowrap shrink-0">
                Multi-device audio
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Home screen */}
      {!session || !snapshot ? (
        <HomeView
          initialRoomCode={initialRoomCode}
          loading={homeLoading}
          error={errorMsg}
          recentTracks={recentTracks}
          onCreateRoom={(name) => void handleCreateRoom(name)}
          onJoinRoom={(code, name) => void handleJoinRoom(code, name)}
          onClearError={() => setErrorMsg(null)}
          onClearRecent={handleClearRecent}
        />
      ) : (
        <main className="relative z-10 flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-5 pb-24 md:pb-10 space-y-5 animate-view-enter">
          {/* Room meta strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9AA3BA]">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="font-mono font-semibold text-[#F5F7FF]">
                Room {formatRoomCode(session.roomCode)}
              </span>
              <span aria-hidden="true">·</span>
              <span className={isHost ? 'text-[#C4B5FD] font-medium' : 'text-[#9AA3BA]'}>
                {isHost ? 'Host' : 'Participant'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`w-2 h-2 rounded-full ${
                    wsState === 'connected' ? 'bg-[#2DD4BF]' : 'bg-[#FBBF24] animate-pulse'
                  }`}
                />
                <span className={wsState === 'connected' ? 'text-[#2DD4BF]' : 'text-[#FBBF24]'}>
                  {wsState === 'connected'
                    ? 'Connected'
                    : wsState === 'reconnecting'
                      ? 'Reconnecting…'
                      : 'Connecting…'}
                </span>
              </span>
              {syncTelemetry.estimate && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">
                    {formatSignedMs(syncTelemetry.estimate.offsetMs)} ·{' '}
                    {syncQualityLabel(syncTelemetry.estimate.quality)}
                  </span>
                </>
              )}
            </div>

            {!snapshot.hostConnected && !isHost && (
              <span className="text-[#FBBF24] font-medium">
                Host disconnected — waiting to reconnect
              </span>
            )}
          </div>

          {wsState === 'reconnecting' && (
            <div
              role="status"
              className="rounded-2xl bg-[#FBBF24]/12 border border-[#FBBF24]/35 px-4 py-3 flex items-center gap-3 text-sm text-[#FDE68A]"
            >
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>Connection dropped. Reconnecting and syncing room state…</span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-2xl bg-[#FB7185]/12 border border-[#FB7185]/35 px-4 py-3 flex items-center justify-between gap-3 text-sm text-[#FECDD3]"
            >
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="text-xs font-medium underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {noticeMsg && (
            <div
              role="status"
              className="rounded-2xl bg-[#2DD4BF]/12 border border-[#2DD4BF]/35 px-4 py-2.5 text-sm text-[#99F6E4]"
            >
              {noticeMsg}
            </div>
          )}

          {currentTrack && !isYoutubeTrack && !isSpotifyTrack && audioNeedsUnlock && isReady && (
            <div className="rounded-2xl bg-[#FBBF24]/12 border border-[#FBBF24]/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <Volume2 className="w-5 h-5 text-[#FBBF24] shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-[#F5F7FF]">Audio paused by browser</p>
                  <p className="text-xs text-[#9AA3BA] mt-0.5">
                    Tap resume audio to keep playing in sync after switching apps or locking your screen.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleUnlockAndReady()}
                className="min-h-[44px] px-5 rounded-xl bg-[#FBBF24] text-[#050508] text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Resume audio
              </button>
            </div>
          )}

          {/* TAB: Playback */}
          {activeTab === 'play' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-7 space-y-5">
                {isHost && (
                  <InstantPlayBar
                    roomCode={session.roomCode}
                    authToken={session.token}
                    onBeforePick={() => {
                      setErrorMsg(null);
                      void engineRef.current?.unlockContext().catch(() => {});
                    }}
                    onStarted={(title, source) => {
                      setErrorMsg(null);
                      if (source === 'spotify') {
                        showNotice(`Shared Spotify Embed "${title}" — each device taps Play inside Spotify`);
                      } else if (source === 'youtube') {
                        showNotice(`YouTube "${title}" loaded — sending synced play commands`);
                      } else {
                        showNotice(`Playing "${title}" in tight audio sync on ready devices`);
                      }
                    }}
                    onError={(m) => setErrorMsg(m)}
                    onClearError={() => setErrorMsg(null)}
                  />
                )}

                {!isHost && (
                  <div className="glass-panel rounded-3xl p-5">
                    {isSpotifyTrack ? (
                      <div className="text-center space-y-1">
                        <p className="text-sm font-semibold text-[#F5F7FF]">
                          Spotify Embed shared by host
                        </p>
                        <p className="text-xs text-[#9AA3BA]">
                          Tap Play directly inside the official Spotify player below. Playback is manual on each device (not clock-synced).
                        </p>
                      </div>
                    ) : !currentTrack ? (
                      <div className="space-y-3 text-center py-1">
                        <div>
                          <p className="text-sm font-semibold text-[#F5F7FF]">
                            {audioNeedsUnlock
                              ? 'Tap Join Audio to enable auto-play'
                              : 'Listening for the host'}
                          </p>
                          <p className="text-xs text-[#9AA3BA] mt-1">
                            {audioNeedsUnlock
                              ? 'Browsers require one tap before playing sound. Once enabled, every track the host picks will download and play automatically.'
                              : 'Audio is unlocked. Any song the host picks will play here in sync automatically.'}
                          </p>
                        </div>
                        {audioNeedsUnlock && (
                          <button
                            type="button"
                            onClick={() => void handleUnlockAndReady()}
                            data-testid="join-audio-btn"
                            className="w-full min-h-[54px] rounded-2xl inline-flex items-center justify-center gap-2.5 text-base font-semibold bg-[#2DD4BF] text-[#050508] hover:bg-[#5EEAD4] transition-all cursor-pointer"
                          >
                            <Volume2 className="w-5 h-5" />
                            <span>Join Audio</span>
                          </button>
                        )}
                      </div>
                    ) : downloadState === 'downloading' ? (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between text-sm">
                          <span className="inline-flex items-center gap-2 font-medium text-[#F5F7FF]">
                            <Download className="w-4 h-4 text-[#38BDF8]" />
                            {audioDiag.downloadPhase === 'decoding'
                              ? 'Decoding audio…'
                              : 'Downloading track…'}
                          </span>
                          <span className="font-mono text-[#F5F7FF]">{downloadProgress}%</span>
                        </div>
                        <div className="h-2 rounded-full bg-white/[0.1] overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-[#8B5CF6] to-[#38BDF8] transition-all duration-150"
                            style={{ width: `${downloadProgress}%` }}
                          />
                        </div>
                        {audioNeedsUnlock && (
                          <button
                            type="button"
                            onClick={() => void handleUnlockAndReady()}
                            data-testid="join-audio-btn"
                            className="w-full min-h-[48px] mt-1 rounded-2xl inline-flex items-center justify-center gap-2 text-sm font-semibold bg-[#2DD4BF] text-[#050508] hover:bg-[#5EEAD4] transition-all cursor-pointer"
                          >
                            <Volume2 className="w-4 h-4" />
                            <span>Join Audio (unlock while loading)</span>
                          </button>
                        )}
                      </div>
                    ) : downloadState === 'error' ? (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <p className="text-sm text-[#FECDD3]">
                          {downloadError || 'Download failed.'}
                        </p>
                        <button
                          type="button"
                          onClick={() => void downloadCurrentTrack()}
                          className="min-h-[44px] px-4 rounded-xl bg-white/[0.06] border border-white/[0.12] text-sm font-medium text-[#F5F7FF] cursor-pointer"
                        >
                          Retry download
                        </button>
                      </div>
                    ) : audioDiag.blockedByAutoplay || audioNeedsUnlock ? (
                      <div className="space-y-3 text-center">
                        <p className="text-xs text-[#FDE68A]">
                          Track downloaded! Your browser requires one tap to start playing audio.
                        </p>
                        <button
                          type="button"
                          onClick={() => void handleUnlockAndReady()}
                          data-testid="join-audio-btn"
                          className="w-full min-h-[56px] rounded-2xl inline-flex items-center justify-center gap-2.5 text-base font-semibold bg-[#2DD4BF] text-[#050508] hover:bg-[#5EEAD4] transition-all active:scale-[0.99] cursor-pointer"
                        >
                          <Volume2 className="w-5 h-5" />
                          <span>Join Audio</span>
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2 text-center">
                        <div className="w-full min-h-[52px] rounded-2xl inline-flex items-center justify-center gap-2.5 text-sm font-semibold bg-[#2DD4BF]/14 border border-[#2DD4BF]/45 text-[#2DD4BF]">
                          <CheckCircle2 className="w-5 h-5" />
                          <span>
                            {audioDiag.waitingForClockSync
                              ? 'Syncing clock with room…'
                              : localPlaybackStatus === 'playing'
                                ? 'Playing in sync'
                                : localPlaybackStatus === 'scheduled'
                                  ? countdownMs !== null && countdownMs > 30
                                    ? `Starting in ${(countdownMs / 1000).toFixed(1)}s…`
                                    : 'Starting playback…'
                                  : localPlaybackStatus === 'paused'
                                    ? 'Paused by host'
                                    : 'Ready for auto-play'}
                          </span>
                        </div>
                        <p className="text-xs text-[#9AA3BA]">
                          {myParticipant?.name || 'This phone'} will automatically follow every play, pause, seek, and song change from the host.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {isSpotifyTrack && currentTrack?.spotifyType && currentTrack?.spotifyId && (
                  <SpotifyEmbedPlayer
                    spotifyType={currentTrack.spotifyType}
                    spotifyId={currentTrack.spotifyId}
                    title={currentTrack.title}
                  />
                )}

                {isYoutubeTrack && currentTrack?.youtubeVideoId && (
                  <YoutubeSyncPlayer
                    videoId={currentTrack.youtubeVideoId}
                    playback={snapshot.playback}
                    clockOffsetMs={syncTelemetry.estimate?.offsetMs ?? 0}
                    deviceDelayMs={deviceDelayMs}
                    volume={volume}
                    onStatusChange={(status, driftMs) => {
                      setLocalPlaybackStatus(status);
                      reportStatus({
                        type: 'participant:status',
                        playbackStatus: status,
                        driftMs,
                      });
                    }}
                    onTimeUpdate={(pos, dur) => {
                      setPositionSec(pos);
                      if (dur > 0) setYoutubeDurationSec(dur);
                    }}
                  />
                )}

                <PlaybackControls
                  isHost={isHost}
                  hostName={hostParticipant?.name}
                  track={currentTrack}
                  artworkUrl={artworkUrl}
                  engine={engineRef.current}
                  playback={snapshot.playback}
                  localStatus={localPlaybackStatus}
                  positionSec={positionSec}
                  durationSec={
                    isYoutubeTrack
                      ? youtubeDurationSec
                      : audioDiag.decodedDurationSec ?? currentTrack?.durationSec ?? 0
                  }
                  volume={volume}
                  onVolumeChange={setVolume}
                  onPlay={() => void handleHostPlay()}
                  onPause={handleHostPause}
                  onResume={() => void handleHostResume()}
                  onSeek={handleHostSeek}
                  onNext={() => wsClientRef.current?.send({ type: 'host:next' })}
                  onPrev={() => wsClientRef.current?.send({ type: 'host:prev' })}
                  countdownMs={countdownMs}
                  canPlayLocal={isYoutubeTrack || downloadState === 'ready'}
                  trackCount={snapshot.playlist.length}
                />

                {!isSpotifyTrack && (
                  <DelaySlider delayMs={deviceDelayMs} onChange={handleDeviceDelayChange} />
                )}
              </div>

              <div className="lg:col-span-5 space-y-5">
                {isHost && <QrCodeCard roomCode={session.roomCode} compact />}
                <ParticipantsList
                  participants={snapshot.participants}
                  youParticipantId={session.participantId}
                  currentTrackId={currentTrack?.id ?? null}
                  compact
                />
              </div>
            </div>
          )}

          {/* TAB: Playlist */}
          {activeTab === 'playlist' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-8">
                <PlaylistPanel
                  isHost={isHost}
                  roomCode={session.roomCode}
                  authToken={session.token}
                  playlist={snapshot.playlist}
                  currentTrackIndex={snapshot.currentTrackIndex}
                  participants={snapshot.participants}
                  onSelectTrack={(trackId) =>
                    wsClientRef.current?.send({ type: 'host:select_track', trackId })
                  }
                  onRemoveTrack={(trackId) =>
                    wsClientRef.current?.send({ type: 'host:remove_track', trackId })
                  }
                  onMoveTrack={(trackId, direction) =>
                    wsClientRef.current?.send({ type: 'host:move_track', trackId, direction })
                  }
                  onError={(m) => setErrorMsg(m)}
                  onUploaded={(title) => showNotice(`Added "${title}" to playlist`)}
                />
              </div>
              <div className="lg:col-span-4 space-y-5">
                {isHost && <QrCodeCard roomCode={session.roomCode} />}
              </div>
            </div>
          )}

          {/* TAB: Participants */}
          {activeTab === 'people' && (
            <div className="space-y-5">
              <QrCodeCard roomCode={session.roomCode} />
              <ParticipantsList
                participants={snapshot.participants}
                youParticipantId={session.participantId}
                currentTrackId={currentTrack?.id ?? null}
              />
            </div>
          )}

          {/* TAB: Sync Diagnostics */}
          {activeTab === 'sync' && (
            <DiagnosticsPanel
              isHost={isHost}
              telemetry={syncTelemetry}
              audioDiag={audioDiag}
              onSyncNow={() => wsClientRef.current?.runClockSyncBurst(10, 110)}
              onScheduleBeep={() => wsClientRef.current?.send({ type: 'host:schedule_beep' })}
              onUnlockAudio={() => void handleUnlockAndReady()}
              beepCountdownMs={beepCountdownMs}
              onToggleWakeLock={() => void handleToggleWakeLock()}
            />
          )}
        </main>
      )}

      {/* Animated friend-joined celebration toast */}
      {joinedToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 animate-toast-pop"
        >
          <div className="glass-panel rounded-2xl px-4 py-2.5 flex items-center gap-2.5 border border-[#2DD4BF]/40 shadow-[0_12px_40px_-10px_rgba(45,212,191,0.45)] whitespace-nowrap">
            <Sparkles className="w-4 h-4 text-[#2DD4BF]" />
            <span className="text-sm font-medium text-[#F5F7FF]">{joinedToast}</span>
          </div>
        </div>
      )}

      {/* Mobile bottom thumb navigation bar */}
      {session && snapshot && (
        <nav
          aria-label="Mobile room navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-[62px] pb-safe bg-[#050508]/92 backdrop-blur-xl border-t border-white/[0.08] grid grid-cols-4"
        >
          {([
            ['play', 'Play', Disc3],
            ['playlist', 'Playlist', ListMusic],
            ['people', 'Devices', Users],
            ['sync', 'Sync', Activity],
          ] as const).map(([tab, label, Icon]) => {
            const active = activeTab === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                  active ? 'text-[#C4B5FD]' : 'text-[#9AA3BA]'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
