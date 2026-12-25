import {
  DEFAULT_SCHEDULE_LEAD_MS,
  MAX_SCHEDULE_LEAD_MS,
  MIN_SCHEDULE_LEAD_MS,
  type PlaybackState,
  type SyncQuality,
} from './protocol';

export interface NtpSample {
  seq: number;
  t0: number; // Client monotonic send time (ms)
  t1: number; // Server monotonic receive time (ms)
  t2: number; // Server monotonic send time (ms)
  t3: number; // Client monotonic receive time (ms)
  rttMs: number;
  offsetMs: number; // serverTime ≈ clientTime + offsetMs
}

export interface ClockEstimate {
  offsetMs: number;
  rttMs: number;
  jitterMs: number;
  quality: SyncQuality;
  sampleCount: number;
  usedSampleCount: number;
  lastUpdatedClientMs: number;
}

export interface DriftCorrectionAction {
  mode: 'none' | 'nudge' | 'reschedule';
  driftMs: number;
  playbackRate: number;
}

/**
 * Computes a single NTP-style clock measurement using monotonic timestamps.
 *   RTT    = (t3 - t0) - (t2 - t1)
 *   offset = ((t1 - t0) + (t2 - t3)) / 2
 * Relationship: estimatedServerMs = clientMonotonicMs + offsetMs
 */
export function computeNtpSample(
  seq: number,
  t0: number,
  t1: number,
  t2: number,
  t3: number
): NtpSample {
  const rawRtt = (t3 - t0) - (t2 - t1);
  const rttMs = Math.max(0, rawRtt);
  const offsetMs = ((t1 - t0) + (t2 - t3)) / 2;
  return { seq, t0, t1, t2, t3, rttMs, offsetMs };
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

export function classifySyncQuality(rttMs: number, jitterMs: number, sampleCount: number): SyncQuality {
  if (sampleCount === 0) return 'unsynced';
  if (rttMs <= 45 && jitterMs <= 12) return 'excellent';
  if (rttMs <= 100 && jitterMs <= 25) return 'good';
  if (rttMs <= 220 && jitterMs <= 55) return 'fair';
  return 'poor';
}

/**
 * Rejects high-latency outliers and estimates clock offset from the lowest-RTT cluster.
 * Uses the best 50% of samples (at least 1, capped at 8) and takes their median offset
 * to remain robust against asymmetric network spikes.
 */
export function estimateClockFromSamples(
  samples: NtpSample[],
  nowClientMs: number = 0
): ClockEstimate | null {
  const valid = samples.filter(
    (s) => Number.isFinite(s.rttMs) && Number.isFinite(s.offsetMs) && s.rttMs >= 0
  );
  if (valid.length === 0) return null;

  const sortedByRtt = [...valid].sort((a, b) => a.rttMs - b.rttMs);
  const keepCount = Math.min(8, Math.max(1, Math.ceil(sortedByRtt.length * 0.5)));
  const bestCluster = sortedByRtt.slice(0, keepCount);

  const offsets = bestCluster.map((s) => s.offsetMs);
  const rtts = bestCluster.map((s) => s.rttMs);
  const estOffset = median(offsets);
  const estRtt = median(rtts);

  // Jitter measured as median absolute deviation around offset cluster (robust metric)
  const absDevs = offsets.map((o) => Math.abs(o - estOffset));
  const jitterMs = bestCluster.length > 1 ? median(absDevs) : 0;

  return {
    offsetMs: estOffset,
    rttMs: estRtt,
    jitterMs,
    quality: classifySyncQuality(estRtt, jitterMs, valid.length),
    sampleCount: valid.length,
    usedSampleCount: bestCluster.length,
    lastUpdatedClientMs: nowClientMs,
  };
}

/** Convert a target server timestamp (ms) into local client monotonic time (ms). */
export function serverTimeToClientTime(targetServerMs: number, clockOffsetMs: number): number {
  return targetServerMs - clockOffsetMs;
}

/** Convert a local client monotonic timestamp (ms) into estimated server time (ms). */
export function clientTimeToServerTime(clientMs: number, clockOffsetMs: number): number {
  return clientMs + clockOffsetMs;
}

/**
 * Convert a target client monotonic timestamp (ms) into an AudioContext timeline time (sec).
 * Includes manual per-device delay: positive deviceDelayMs makes this device play LATER.
 */
export function clientTimeToAudioTime(
  targetClientMs: number,
  nowClientMs: number,
  nowAudioContextSec: number,
  deviceDelayMs: number
): number {
  const deltaSec = (targetClientMs - nowClientMs + deviceDelayMs) / 1000;
  return nowAudioContextSec + deltaSec;
}

/**
 * Calculates an appropriate future scheduling lead time based on the slowest active RTT.
 * Ensures every connected phone has room to receive the command and schedule accurately.
 */
export function computeScheduleLeadMs(participantRttsMs: Array<number | null>): number {
  const valid = participantRttsMs.filter((r): r is number => typeof r === 'number' && Number.isFinite(r) && r >= 0);
  if (valid.length === 0) return DEFAULT_SCHEDULE_LEAD_MS;
  const maxRtt = Math.max(...valid);
  // Allow ~2.5x worst-case RTT + 450ms safety buffer for mobile JS scheduling
  const computed = Math.round(maxRtt * 2.5 + 450);
  return Math.min(MAX_SCHEDULE_LEAD_MS, Math.max(MIN_SCHEDULE_LEAD_MS, computed));
}

/**
 * Projects the expected track playback position (seconds) at a given server timestamp.
 * Handles scheduled future starts cleanly (returns anchorOffsetSec before start).
 */
export function getExpectedPlaybackOffsetSec(
  playback: PlaybackState,
  serverNowMs: number
): number {
  if (playback.status === 'stopped' || !playback.trackId) return 0;
  if (playback.status === 'paused') return Math.max(0, playback.anchorOffsetSec);
  const elapsedSec = (serverNowMs - playback.anchorServerMs) / 1000;
  if (elapsedSec <= 0) return Math.max(0, playback.anchorOffsetSec);
  return Math.max(0, playback.anchorOffsetSec + elapsedSec);
}

/**
 * Drift correction controller:
 * - |drift| <= 12 ms  : in tolerance -> playbackRate = 1.0 (avoid needless warble)
 * - 12 < |drift| <= 120 ms : smooth, bounded playbackRate nudge (0.985 .. 1.015)
 * - |drift| > 120 ms  : hard reschedule to restore tight alignment
 *
 * Sign convention:
 *   driftMs = (localPosSec - expectedPosSec) * 1000
 *   Positive driftMs means local device is AHEAD -> slow down slightly (rate < 1.0).
 *   Negative driftMs means local device is BEHIND -> speed up slightly (rate > 1.0).
 */
export function computeDriftCorrection(
  localPosSec: number,
  expectedPosSec: number,
  options?: {
    deadbandMs?: number;
    rescheduleThresholdMs?: number;
    maxRateDelta?: number;
  }
): DriftCorrectionAction {
  const deadbandMs = options?.deadbandMs ?? 12;
  const rescheduleThresholdMs = options?.rescheduleThresholdMs ?? 120;
  const maxRateDelta = options?.maxRateDelta ?? 0.015; // +/- 1.5%

  const driftMs = (localPosSec - expectedPosSec) * 1000;
  const absDrift = Math.abs(driftMs);

  if (!Number.isFinite(driftMs)) {
    return { mode: 'none', driftMs: 0, playbackRate: 1.0 };
  }

  if (absDrift <= deadbandMs) {
    return { mode: 'none', driftMs, playbackRate: 1.0 };
  }

  if (absDrift > rescheduleThresholdMs) {
    return { mode: 'reschedule', driftMs, playbackRate: 1.0 };
  }

  // Proportional gain scaled smoothly from deadband -> reschedule threshold
  const normalized = Math.min(1, (absDrift - deadbandMs) / (rescheduleThresholdMs - deadbandMs));
  const delta = Math.max(0.002, normalized * maxRateDelta);
  const playbackRate = driftMs > 0 ? 1 - delta : 1 + delta;

  return {
    mode: 'nudge',
    driftMs,
    playbackRate: Math.round(playbackRate * 10000) / 10000,
  };
}
