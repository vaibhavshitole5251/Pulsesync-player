import type { PlaybackState, PlaybackStatus } from '../../shared/protocol';
import {
  clientTimeToAudioTime,
  clientTimeToServerTime,
  computeDriftCorrection,
  computePlaybackStartPlan,
  getExpectedPlaybackOffsetSec,
  serverTimeToClientTime,
  shouldRescheduleOnClockOffset,
} from '../../shared/syncMath';

export type DownloadPhase = 'idle' | 'downloading' | 'decoding' | 'ready' | 'error';

export interface AudioDiagnostics {
  contextState: AudioContextState | 'uninitialized';
  sampleRate: number | null;
  baseLatencyMs: number | null;
  outputLatencyMs: number | null;
  decodedTrackId: string | null;
  decodedDurationSec: number | null;
  decodedApproxMemoryMb: number | null;
  lastDriftMs: number | null;
  currentPlaybackRate: number;
  lastCorrectionMode: 'none' | 'nudge' | 'reschedule';
  rescheduleCount: number;
  wakeLockActive: boolean;
  wakeLockSupported: boolean;
  blockedByAutoplay: boolean;
  waitingForClockSync: boolean;
  downloadPhase: DownloadPhase;
}

type AudioStateListener = (diag: AudioDiagnostics) => void;
type PlaybackStatusListener = (status: PlaybackStatus, driftMs: number | null) => void;

/**
 * Web Audio API synchronized playback engine.
 *
 * Keeps at most ONE decoded AudioBuffer in memory at a time to protect mobile RAM.
 * Uses AudioBufferSourceNode future scheduling (`source.start(targetAudioTime, offsetSec)`)
 * paired with bounded `playbackRate` drift nudging and hard reschedule for large errors.
 */
export class SyncAudioEngine {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private decodedTrackId: string | null = null;
  private decodedBuffer: AudioBuffer | null = null;
  private activeSource: AudioBufferSourceNode | null = null;

  private activePlayback: PlaybackState | null = null;
  private clockOffsetMs: number = 0;
  private hasClockSync = false;
  private deviceDelayMs: number = 0;
  private volume = 0.9;

  // Tracking local playback position accurately across nudges
  private anchorAudioTimeSec = 0;
  private anchorTrackOffsetSec = 0;
  private currentPlaybackRate = 1.0;
  private lastAnchorUpdateAudioSec = 0;
  private lastKnownPositionSec = 0;

  private scheduledStartTimer: number | null = null;
  private verifyPlayRetryTimer: number | null = null;
  private driftTimer: number | null = null;
  private lastDriftMs: number | null = null;
  private lastCorrectionMode: 'none' | 'nudge' | 'reschedule' = 'none';
  private rescheduleCount = 0;
  private consecutiveRescheduleHits = 0;
  private lastRescheduleAtMs = 0;
  private localPlaybackStatus: PlaybackStatus = 'stopped';
  private blockedByAutoplay = false;
  private waitingForClockSync = false;
  private downloadPhase: DownloadPhase = 'idle';

  private wakeLockSentinel: WakeLockSentinel | null = null;
  private stateListeners = new Set<AudioStateListener>();
  private statusListeners = new Set<PlaybackStatusListener>();
  private endedListeners = new Set<(trackId: string) => void>();
  private abortController: AbortController | null = null;

  onDiagnostics(listener: AudioStateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.getDiagnostics());
    return () => this.stateListeners.delete(listener);
  }

  onPlaybackStatus(listener: PlaybackStatusListener): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  onTrackEnded(listener: (trackId: string) => void): () => void {
    this.endedListeners.add(listener);
    return () => this.endedListeners.delete(listener);
  }

  /** Reads live FFT magnitudes (0..255) for real-time audio visualization. */
  getFrequencyData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyserNode || !this.activeSource || this.localPlaybackStatus !== 'playing') {
      return false;
    }
    this.analyserNode.getByteFrequencyData(target);
    return true;
  }

  getFrequencyBinCount(): number {
    return this.analyserNode ? this.analyserNode.frequencyBinCount : 32;
  }

  private emitDiagnostics(): void {
    const diag = this.getDiagnostics();
    for (const listener of this.stateListeners) listener(diag);
  }

  private setLocalStatus(status: PlaybackStatus): void {
    if (this.localPlaybackStatus !== status) {
      this.localPlaybackStatus = status;
      for (const listener of this.statusListeners) listener(status, this.lastDriftMs);
    }
  }

  getDiagnostics(): AudioDiagnostics {
    const ctx = this.ctx;
    const baseLatency =
      ctx && typeof ctx.baseLatency === 'number' && Number.isFinite(ctx.baseLatency)
        ? Math.round(ctx.baseLatency * 10000) / 10
        : null;
    const rawOutput =
      ctx && 'outputLatency' in ctx && typeof (ctx as AudioContext & { outputLatency?: number }).outputLatency === 'number'
        ? (ctx as AudioContext & { outputLatency: number }).outputLatency
        : null;
    const outputLatency =
      rawOutput !== null && Number.isFinite(rawOutput) && rawOutput >= 0
        ? Math.round(rawOutput * 10000) / 10
        : null;

    let memMb: number | null = null;
    if (this.decodedBuffer) {
      // float32 PCM (4 bytes per sample per channel)
      const bytes =
        this.decodedBuffer.length * this.decodedBuffer.numberOfChannels * 4;
      memMb = Math.round((bytes / (1024 * 1024)) * 10) / 10;
    }

    return {
      contextState: ctx ? ctx.state : 'uninitialized',
      sampleRate: ctx ? ctx.sampleRate : null,
      baseLatencyMs: baseLatency,
      outputLatencyMs: outputLatency,
      decodedTrackId: this.decodedTrackId,
      decodedDurationSec: this.decodedBuffer ? this.decodedBuffer.duration : null,
      decodedApproxMemoryMb: memMb,
      lastDriftMs: this.lastDriftMs,
      currentPlaybackRate: this.currentPlaybackRate,
      lastCorrectionMode: this.lastCorrectionMode,
      rescheduleCount: this.rescheduleCount,
      wakeLockActive: this.wakeLockSentinel !== null && !this.wakeLockSentinel.released,
      wakeLockSupported: typeof navigator !== 'undefined' && 'wakeLock' in navigator,
      blockedByAutoplay: this.blockedByAutoplay,
      waitingForClockSync: this.waitingForClockSync,
      downloadPhase: this.downloadPhase,
    };
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.ctx = ctx;
      this.gainNode = ctx.createGain();
      this.gainNode.gain.value = this.volume;
      this.analyserNode = ctx.createAnalyser();
      this.analyserNode.fftSize = 64;
      this.analyserNode.smoothingTimeConstant = 0.78;
      this.gainNode.connect(this.analyserNode);
      this.analyserNode.connect(ctx.destination);
      ctx.addEventListener('statechange', () => {
        if (ctx !== this.ctx) return;
        const state = ctx.state;
        if (state === 'running') {
          this.blockedByAutoplay = false;
          // Auto-resume active playback if buffer is already decoded and clock is synced
          if (
            this.activePlayback &&
            (this.activePlayback.status === 'playing' ||
              this.activePlayback.status === 'scheduled') &&
            this.decodedTrackId === this.activePlayback.trackId &&
            this.decodedBuffer &&
            this.localPlaybackStatus === 'stopped'
          ) {
            this.schedulePlayback(this.activePlayback, false);
            return;
          }
        } else if (state === 'suspended' || (state as string) === 'interrupted') {
          if (
            this.activePlayback &&
            (this.activePlayback.status === 'playing' ||
              this.activePlayback.status === 'scheduled')
          ) {
            this.stopSource();
            this.blockedByAutoplay = true;
            this.setLocalStatus('stopped');
          }
        }
        this.emitDiagnostics();
      });
    }
    return this.ctx;
  }

  /** Must be called from a direct user tap/click on mobile Safari & Android Chrome. */
  async unlockContext(): Promise<AudioContextState> {
    const ctx = this.ensureContext();

    if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
      await ctx.resume();
    }

    // Play a 1-sample silent buffer to firmly wake iOS Web Audio output pipeline
    try {
      const silent = ctx.createBuffer(1, 1, ctx.sampleRate);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Non-fatal
    }

    if (ctx.state === 'running') {
      this.blockedByAutoplay = false;
      // Immediately reschedule pending/active playback internally — avoids stale React closures
      if (
        this.activePlayback &&
        (this.activePlayback.status === 'playing' ||
          this.activePlayback.status === 'scheduled') &&
        this.decodedTrackId === this.activePlayback.trackId &&
        this.decodedBuffer &&
        !this.activeSource
      ) {
        this.schedulePlayback(this.activePlayback, false);
      }
    } else {
      this.blockedByAutoplay = true;
    }

    this.emitDiagnostics();
    return ctx.state;
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setValueAtTime(this.volume, this.ctx.currentTime);
    }
  }

  setClockOffset(offsetMs: number): void {
    const wasUnsynced = !this.hasClockSync;
    const prevOffsetMs = this.clockOffsetMs;
    this.clockOffsetMs = offsetMs;
    this.hasClockSync = true;
    this.waitingForClockSync = false;

    const active = this.activePlayback;
    if (
      active &&
      (active.status === 'playing' || active.status === 'scheduled') &&
      this.decodedTrackId === active.trackId &&
      this.decodedBuffer &&
      shouldRescheduleOnClockOffset({
        wasUnsynced,
        prevOffsetMs,
        nextOffsetMs: offsetMs,
        localPlaybackStatus: this.localPlaybackStatus,
      })
    ) {
      this.schedulePlayback(active, !wasUnsynced);
    } else {
      this.emitDiagnostics();
    }
  }

  setDeviceDelayMs(delayMs: number): void {
    const prev = this.deviceDelayMs;
    this.deviceDelayMs = delayMs;
    // Apply immediately to active playback, pause, seek, and transitions
    if (
      prev !== delayMs &&
      this.activePlayback &&
      (this.activePlayback.status === 'playing' || this.activePlayback.status === 'scheduled') &&
      this.decodedTrackId === this.activePlayback.trackId
    ) {
      this.schedulePlayback(this.activePlayback, false);
    }
  }

  getDecodedTrackId(): string | null {
    return this.decodedTrackId;
  }

  getDecodedDurationSec(): number | null {
    return this.decodedBuffer ? this.decodedBuffer.duration : null;
  }

  /**
   * Downloads track over HTTP with real progress callbacks and decodes into a single AudioBuffer.
   * Aborts any in-flight previous download to avoid wasting mobile bandwidth/RAM.
   */
  async loadTrack(
    url: string,
    trackId: string,
    authToken: string,
    onProgress: (percent: number) => void
  ): Promise<{ durationSec: number }> {
    if (this.decodedTrackId === trackId && this.decodedBuffer) {
      this.downloadPhase = 'ready';
      onProgress(100);
      this.emitDiagnostics();
      return { durationSec: this.decodedBuffer.duration };
    }

    if (this.abortController) {
      this.abortController.abort();
    }
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    // Ensure AudioContext exists for decoding (doesn't require unlock yet in most browsers)
    const ctx = this.ensureContext();

    this.downloadPhase = 'downloading';
    onProgress(2);
    this.emitDiagnostics();

    let response: Response | null = null;
    let lastFetchErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${authToken}`,
          },
          signal,
        });
        if (!res.ok) {
          let msg = `Download failed (${res.status})`;
          try {
            const body = await res.json();
            if (body?.error) msg = body.error;
          } catch {
            // Ignore non-JSON error
          }
          // Retry once on transient 5xx responses only
          if (res.status >= 500 && attempt === 0 && !signal.aborted) {
            await new Promise((r) => window.setTimeout(r, 500));
            continue;
          }
          throw new Error(msg);
        }
        response = res;
        break;
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') throw err;
        lastFetchErr = err;
        const isTransient = err instanceof TypeError;
        if (isTransient && attempt === 0 && !signal.aborted) {
          await new Promise((r) => window.setTimeout(r, 500));
          continue;
        }
        this.downloadPhase = 'error';
        this.emitDiagnostics();
        throw err;
      }
    }

    if (!response) {
      this.downloadPhase = 'error';
      this.emitDiagnostics();
      throw lastFetchErr instanceof Error ? lastFetchErr : new Error('Failed to fetch audio track.');
    }

    const contentLengthHeader = response.headers.get('content-length');
    const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;

    let arrayBuffer: ArrayBuffer;
    if (response.body && totalBytes > 0) {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          onProgress(Math.min(92, Math.round((received / totalBytes) * 90) + 2));
        }
      }

      const merged = new Uint8Array(received);
      let cursor = 0;
      for (const chunk of chunks) {
        merged.set(chunk, cursor);
        cursor += chunk.byteLength;
      }
      arrayBuffer = merged.buffer;
    } else {
      arrayBuffer = await response.arrayBuffer();
      onProgress(92);
    }

    if (arrayBuffer.byteLength === 0) {
      this.downloadPhase = 'error';
      this.emitDiagnostics();
      throw new Error('Downloaded audio file was empty.');
    }

    // Release previous decoded buffer before storing the new one (RAM discipline)
    this.stopSource();
    this.decodedBuffer = null;
    this.decodedTrackId = null;
    this.downloadPhase = 'decoding';
    onProgress(95);
    this.emitDiagnostics();

    let decoded: AudioBuffer;
    try {
      decoded = await ctx.decodeAudioData(arrayBuffer);
    } catch {
      this.downloadPhase = 'error';
      this.emitDiagnostics();
      throw new Error('Browser could not decode this audio file. Try standard MP3 or WAV.');
    }

    this.decodedBuffer = decoded;
    this.decodedTrackId = trackId;
    this.downloadPhase = 'ready';
    onProgress(100);
    this.emitDiagnostics();

    // If room is already playing/scheduled for this track (late joiner or track change!), catch up right away
    if (
      this.activePlayback &&
      this.activePlayback.trackId === trackId &&
      (this.activePlayback.status === 'playing' || this.activePlayback.status === 'scheduled')
    ) {
      this.schedulePlayback(this.activePlayback, false);
    }

    return { durationSec: decoded.duration };
  }

  /** Clears decoded track buffer from memory (e.g., when leaving/closing room). */
  unloadTrack(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.stopSource();
    this.decodedBuffer = null;
    this.decodedTrackId = null;
    this.activePlayback = null;
    this.lastDriftMs = null;
    this.blockedByAutoplay = false;
    this.waitingForClockSync = false;
    this.downloadPhase = 'idle';
    this.setLocalStatus('stopped');
    this.emitDiagnostics();
  }

  /** Applies authoritative server playback state; handles late joiners automatically. */
  applyPlaybackState(playback: PlaybackState): void {
    this.activePlayback = playback;

    if (playback.status === 'stopped' || !playback.trackId) {
      this.stopSource();
      this.lastKnownPositionSec = 0;
      this.lastDriftMs = null;
      this.setLocalStatus('stopped');
      this.emitDiagnostics();
      return;
    }

    if (playback.status === 'paused') {
      this.stopSource();
      this.lastKnownPositionSec = playback.anchorOffsetSec;
      this.lastDriftMs = 0;
      this.setLocalStatus('paused');
      this.emitDiagnostics();
      return;
    }

    // Track is playing or scheduled — only start if decoded buffer matches
    if (this.decodedTrackId === playback.trackId && this.decodedBuffer) {
      this.schedulePlayback(playback, false);
    } else {
      this.stopSource();
      this.setLocalStatus('stopped');
    }
  }

  private schedulePlayback(playback: PlaybackState, isReschedule: boolean): void {
    if (!this.ctx || !this.gainNode || !this.decodedBuffer) return;

    const nowClientMs = performance.now();
    const nowAudioSec = this.ctx.currentTime;
    const plan = computePlaybackStartPlan({
      playback,
      hasClockSync: this.hasClockSync,
      clockOffsetMs: this.clockOffsetMs,
      contextState: this.ctx.state,
      nowClientMs,
      nowAudioSec,
      deviceDelayMs: this.deviceDelayMs,
      durationSec: this.decodedBuffer.duration,
    });

    if (plan.action === 'wait_for_clock') {
      this.stopSource();
      this.waitingForClockSync = true;
      this.setLocalStatus('stopped');
      this.emitDiagnostics();
      return;
    }

    this.waitingForClockSync = false;

    if (plan.action === 'blocked_autoplay') {
      this.stopSource();
      this.blockedByAutoplay = true;
      this.setLocalStatus('stopped');
      this.emitDiagnostics();
      return;
    }

    this.blockedByAutoplay = false;

    if (plan.action === 'past_end') {
      this.stopSource();
      this.setLocalStatus('stopped');
      this.emitDiagnostics();
      return;
    }

    this.stopSource();

    const source = this.ctx.createBufferSource();
    source.buffer = this.decodedBuffer;
    source.playbackRate.value = 1.0;
    source.connect(this.gainNode);

    source.onended = () => {
      if (this.activeSource === source) {
        const finishedId = this.decodedTrackId;
        this.activeSource = null;
        this.stopDriftLoop();
        this.setLocalStatus('stopped');
        this.emitDiagnostics();
        if (finishedId) {
          for (const listener of this.endedListeners) listener(finishedId);
        }
      }
    };

    source.start(plan.targetAudioSec, plan.startOffsetSec);

    this.activeSource = source;
    this.anchorAudioTimeSec = plan.targetAudioSec;
    this.anchorTrackOffsetSec = plan.startOffsetSec;
    this.lastAnchorUpdateAudioSec = plan.targetAudioSec;
    this.lastKnownPositionSec = plan.startOffsetSec;
    this.currentPlaybackRate = 1.0;
    if (isReschedule) {
      this.rescheduleCount += 1;
      this.lastCorrectionMode = 'reschedule';
      this.lastRescheduleAtMs = performance.now();
    }
    this.consecutiveRescheduleHits = 0;

    if (plan.waitMs > 25) {
      this.setLocalStatus('scheduled');
      this.scheduledStartTimer = window.setTimeout(() => {
        this.verifyStartedAndPromote(source, plan.targetAudioSec, 10);
      }, plan.waitMs);
    } else {
      this.verifyStartedAndPromote(source, plan.targetAudioSec, 10);
    }

    this.startDriftLoop();
    this.emitDiagnostics();
  }

  /**
   * Only marks the device as 'playing' once the Web Audio clock confirms the
   * AudioContext is genuinely 'running' and has reached the scheduled start time.
   */
  private verifyStartedAndPromote(
    source: AudioBufferSourceNode,
    targetAudioSec: number,
    attemptsLeft: number
  ): void {
    if (this.activeSource !== source || !this.ctx) return;

    if (this.ctx.state !== 'running') {
      this.stopSource();
      this.blockedByAutoplay = true;
      this.setLocalStatus('stopped');
      this.emitDiagnostics();
      return;
    }

    if (this.ctx.currentTime >= targetAudioSec - 0.03) {
      this.blockedByAutoplay = false;
      this.setLocalStatus('playing');
      this.emitDiagnostics();
      return;
    }

    if (attemptsLeft > 0) {
      this.verifyPlayRetryTimer = window.setTimeout(() => {
        this.verifyStartedAndPromote(source, targetAudioSec, attemptsLeft - 1);
      }, 40);
    }
  }

  /**
   * Computes current local track position taking into account scheduled start time
   * and any active playbackRate drift nudges.
   */
  getCurrentPlaybackPositionSec(): number {
    if (!this.activePlayback || !this.activePlayback.trackId) return 0;
    if (this.activePlayback.status === 'stopped') return 0;
    if (this.activePlayback.status === 'paused') return this.activePlayback.anchorOffsetSec;

    if (this.ctx && this.activeSource) {
      const nowAudio = this.ctx.currentTime;
      if (nowAudio < this.anchorAudioTimeSec) {
        return this.anchorTrackOffsetSec;
      }
      const elapsedSinceUpdate = nowAudio - this.lastAnchorUpdateAudioSec;
      const estimated = Math.max(
        0,
        this.lastKnownPositionSec + elapsedSinceUpdate * this.currentPlaybackRate
      );
      return this.decodedBuffer ? Math.min(this.decodedBuffer.duration, estimated) : estimated;
    }

    // Fallback projection when buffer isn't loaded yet
    const nowServer = clientTimeToServerTime(
      performance.now() - this.deviceDelayMs,
      this.hasClockSync ? this.clockOffsetMs : 0
    );
    return getExpectedPlaybackOffsetSec(this.activePlayback, nowServer);
  }

  private startDriftLoop(): void {
    this.stopDriftLoop();
    this.driftTimer = window.setInterval(() => {
      if (
        !this.ctx ||
        !this.activeSource ||
        !this.activePlayback ||
        !this.hasClockSync ||
        this.ctx.state !== 'running'
      ) {
        return;
      }

      const nowAudio = this.ctx.currentTime;
      if (nowAudio < this.anchorAudioTimeSec + 0.15) return; // Let scheduled start settle

      // Promote scheduled -> playing once Web Audio clock confirms audio thread passed anchor
      if (this.localPlaybackStatus === 'scheduled' && nowAudio >= this.anchorAudioTimeSec) {
        this.blockedByAutoplay = false;
        this.setLocalStatus('playing');
      }

      const nowClientMs = performance.now();
      // Expected track position adjusted by this device's manual delay
      const effectiveServerMs = clientTimeToServerTime(
        nowClientMs - this.deviceDelayMs,
        this.clockOffsetMs
      );
      const expectedPosSec = getExpectedPlaybackOffsetSec(this.activePlayback, effectiveServerMs);

      // Integrate local playback position
      const dt = Math.max(0, nowAudio - this.lastAnchorUpdateAudioSec);
      this.lastKnownPositionSec += dt * this.currentPlaybackRate;
      this.lastAnchorUpdateAudioSec = nowAudio;

      const action = computeDriftCorrection(this.lastKnownPositionSec, expectedPosSec, {
        rescheduleThresholdMs: 180,
      });
      this.lastDriftMs = Math.round(action.driftMs * 10) / 10;
      this.lastCorrectionMode = action.mode;

      if (action.mode === 'reschedule') {
        const severeJump = Math.abs(action.driftMs) > 600;
        const cooldownElapsed = nowClientMs - this.lastRescheduleAtMs >= 2500;
        this.consecutiveRescheduleHits += 1;
        if ((severeJump || this.consecutiveRescheduleHits >= 2) && cooldownElapsed) {
          this.schedulePlayback(this.activePlayback, true);
          return;
        }
        // Hold rate clamp gently until hysteresis confirms sustained drift
        const clampedRate = action.driftMs > 0 ? 0.985 : 1.015;
        if (this.currentPlaybackRate !== clampedRate) {
          this.currentPlaybackRate = clampedRate;
          try {
            this.activeSource.playbackRate.setTargetAtTime(clampedRate, nowAudio, 0.05);
          } catch {
            this.activeSource.playbackRate.value = clampedRate;
          }
        }
        this.emitDiagnostics();
        return;
      }

      this.consecutiveRescheduleHits = 0;

      if (this.currentPlaybackRate !== action.playbackRate) {
        this.currentPlaybackRate = action.playbackRate;
        try {
          this.activeSource.playbackRate.setTargetAtTime(
            action.playbackRate,
            nowAudio,
            0.05
          );
        } catch {
          this.activeSource.playbackRate.value = action.playbackRate;
        }
      }

      this.emitDiagnostics();
    }, 350);
  }

  private stopDriftLoop(): void {
    if (this.driftTimer !== null) {
      window.clearInterval(this.driftTimer);
      this.driftTimer = null;
    }
  }

  private stopSource(): void {
    this.stopDriftLoop();
    if (this.scheduledStartTimer !== null) {
      window.clearTimeout(this.scheduledStartTimer);
      this.scheduledStartTimer = null;
    }
    if (this.verifyPlayRetryTimer !== null) {
      window.clearTimeout(this.verifyPlayRetryTimer);
      this.verifyPlayRetryTimer = null;
    }
    if (this.activeSource) {
      try {
        this.activeSource.onended = null;
        this.activeSource.stop();
        this.activeSource.disconnect();
      } catch {
        // Already stopped
      }
      this.activeSource = null;
    }
    this.currentPlaybackRate = 1.0;
  }

  /**
   * Schedules a crisp Web Audio test beep at an exact future server timestamp.
   * Lets multiple phones compare their real audible alignment side by side.
   */
  async scheduleTestBeep(
    serverStartMs: number,
    frequencyHz = 880,
    durationMs = 140
  ): Promise<{ scheduledAudioTimeSec: number; delayFromNowMs: number }> {
    await this.unlockContext();
    if (!this.ctx || !this.gainNode) {
      throw new Error('AudioContext could not be initialized.');
    }

    const nowClientMs = performance.now();
    const nowAudioSec = this.ctx.currentTime;
    const targetClientMs = serverTimeToClientTime(serverStartMs, this.clockOffsetMs);
    const targetAudioSec = clientTimeToAudioTime(
      targetClientMs,
      nowClientMs,
      nowAudioSec,
      this.deviceDelayMs
    );

    const safeStart = Math.max(nowAudioSec + 0.02, targetAudioSec);
    const durSec = durationMs / 1000;

    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(frequencyHz, safeStart);

    // Sharp attack + smooth decay envelope (easy to compare with a mic/recording)
    env.gain.setValueAtTime(0.0001, safeStart);
    env.gain.exponentialRampToValueAtTime(0.55, safeStart + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, safeStart + durSec);

    osc.connect(env);
    env.connect(this.gainNode);
    osc.start(safeStart);
    osc.stop(safeStart + durSec + 0.02);

    return {
      scheduledAudioTimeSec: safeStart,
      delayFromNowMs: Math.round((safeStart - nowAudioSec) * 1000),
    };
  }

  /** Best-effort Screen Wake Lock (gracefully ignored where unsupported). */
  async setWakeLock(enabled: boolean): Promise<boolean> {
    if (!enabled) {
      if (this.wakeLockSentinel) {
        try {
          await this.wakeLockSentinel.release();
        } catch {
          // Ignore
        }
        this.wakeLockSentinel = null;
      }
      this.emitDiagnostics();
      return false;
    }

    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) {
      this.emitDiagnostics();
      return false;
    }

    try {
      const wl = await (navigator as Navigator & {
        wakeLock: { request: (type: 'screen') => Promise<WakeLockSentinel> };
      }).wakeLock.request('screen');
      this.wakeLockSentinel = wl;
      wl.addEventListener('release', () => {
        if (this.wakeLockSentinel === wl) {
          this.wakeLockSentinel = null;
          this.emitDiagnostics();
        }
      });
      this.emitDiagnostics();
      return true;
    } catch {
      this.emitDiagnostics();
      return false;
    }
  }

  destroy(): void {
    this.unloadTrack();
    void this.setWakeLock(false);
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
