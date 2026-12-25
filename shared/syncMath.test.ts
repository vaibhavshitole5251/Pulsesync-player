import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clientTimeToAudioTime,
  clientTimeToServerTime,
  computeDriftCorrection,
  computeNtpSample,
  computePlaybackStartPlan,
  computeScheduleLeadMs,
  estimateClockFromSamples,
  getExpectedPlaybackOffsetSec,
  serverTimeToClientTime,
  shouldRescheduleOnClockOffset,
} from './syncMath';

test('computeNtpSample calculates symmetric RTT and offset accurately', () => {
  // Server clock is +500ms ahead of client clock; one-way latency = 20ms; server proc = 4ms
  const t0 = 1000;
  const t1 = 1520;
  const t2 = 1524;
  const t3 = 1044;
  const sample = computeNtpSample(1, t0, t1, t2, t3);

  assert.equal(sample.rttMs, 40);
  assert.equal(sample.offsetMs, 500);
});

test('estimateClockFromSamples rejects high-latency outliers', () => {
  const samples = [
    computeNtpSample(1, 0, 515, 517, 32), // rtt 30, offset +500
    computeNtpSample(2, 100, 616, 618, 134), // rtt 32, offset +500
    computeNtpSample(3, 200, 718, 720, 236), // rtt 34, offset +501? wait: (518 + 484)/2 = 501
    computeNtpSample(4, 300, 814, 816, 330), // rtt 28, offset +500
    computeNtpSample(5, 400, 1250, 1252, 800), // HUGE asymmetric spike! rtt 398, offset +651
    computeNtpSample(6, 500, 1015, 1017, 690), // outlier rtt 188
  ];

  const est = estimateClockFromSamples(samples, 1000);
  assert.ok(est !== null);
  assert.ok(Math.abs(est.offsetMs - 500) <= 2, `Expected offset near 500, got ${est.offsetMs}`);
  assert.equal(est.quality, 'excellent');
  assert.equal(est.usedSampleCount, 3);
});

test('clock conversion helpers round-trip cleanly and apply positive delay later', () => {
  const offset = 250; // server = client + 250
  const targetServerMs = 10250;
  const targetClientMs = serverTimeToClientTime(targetServerMs, offset);
  assert.equal(targetClientMs, 10000);
  assert.equal(clientTimeToServerTime(targetClientMs, offset), targetServerMs);

  // Positive +50ms device delay should schedule 0.05s LATER on AudioContext timeline
  const audioZero = clientTimeToAudioTime(11000, 10000, 5.0, 0);
  const audioDelayed = clientTimeToAudioTime(11000, 10000, 5.0, 50);
  assert.equal(audioZero, 6.0);
  assert.equal(audioDelayed, 6.05);
});

test('computeScheduleLeadMs scales with slowest RTT and clamps bounds', () => {
  assert.equal(computeScheduleLeadMs([]), 1200);
  assert.equal(computeScheduleLeadMs([10, 20]), 700); // clamped to MIN
  assert.equal(computeScheduleLeadMs([40, 400]), 1450); // 400*2.5 + 450
  assert.equal(computeScheduleLeadMs([2000]), 3500); // clamped to MAX
});

test('getExpectedPlaybackOffsetSec handles scheduled, playing, paused, and stopped states', () => {
  const base = {
    trackId: 't1',
    anchorServerMs: 5000,
    anchorOffsetSec: 12,
    commandSeq: 1,
    scheduledLeadMs: 1000,
  };

  assert.equal(getExpectedPlaybackOffsetSec({ ...base, status: 'stopped' }, 7000), 0);
  assert.equal(getExpectedPlaybackOffsetSec({ ...base, status: 'paused' }, 7000), 12);
  // Before scheduled start: stay at anchorOffsetSec
  assert.equal(getExpectedPlaybackOffsetSec({ ...base, status: 'scheduled' }, 4500), 12);
  // 2.5 seconds after scheduled start
  assert.equal(getExpectedPlaybackOffsetSec({ ...base, status: 'playing' }, 7500), 14.5);
});

test('computeDriftCorrection distinguishes deadband, nudge, and hard reschedule', () => {
  const ok = computeDriftCorrection(10.005, 10.0);
  assert.equal(ok.mode, 'none');
  assert.equal(ok.playbackRate, 1.0);

  // Local device is 45ms AHEAD -> should slow down (< 1.0)
  const ahead = computeDriftCorrection(10.045, 10.0);
  assert.equal(ahead.mode, 'nudge');
  assert.ok(ahead.playbackRate < 1.0 && ahead.playbackRate >= 0.985);

  // Local device is 50ms BEHIND -> should speed up (> 1.0)
  const behind = computeDriftCorrection(9.95, 10.0);
  assert.equal(behind.mode, 'nudge');
  assert.ok(behind.playbackRate > 1.0 && behind.playbackRate <= 1.015);

  // Large 250ms error -> hard reschedule
  const far = computeDriftCorrection(10.25, 10.0);
  assert.equal(far.mode, 'reschedule');
});

test('computePlaybackStartPlan defers when clock is unsynced instead of using wrong epoch', () => {
  const playback = {
    status: 'playing' as const,
    trackId: 't1',
    anchorServerMs: 50000, // server epoch far ahead of client epoch
    anchorOffsetSec: 0,
    commandSeq: 2,
    scheduledLeadMs: 2600,
  };
  const plan = computePlaybackStartPlan({
    playback,
    hasClockSync: false,
    clockOffsetMs: 0,
    contextState: 'running',
    nowClientMs: 1200,
    nowAudioSec: 1.0,
    deviceDelayMs: 0,
    durationSec: 180,
  });
  assert.equal(plan.action, 'wait_for_clock');
});

test('computePlaybackStartPlan flags blocked_autoplay when AudioContext is suspended', () => {
  const playback = {
    status: 'playing' as const,
    trackId: 't1',
    anchorServerMs: 18000,
    anchorOffsetSec: 0,
    commandSeq: 3,
    scheduledLeadMs: 2600,
  };
  const plan = computePlaybackStartPlan({
    playback,
    hasClockSync: true,
    clockOffsetMs: 15000,
    contextState: 'suspended',
    nowClientMs: 1000,
    nowAudioSec: 0.5,
    deviceDelayMs: 0,
    durationSec: 180,
  });
  assert.equal(plan.action, 'blocked_autoplay');
});

test('computePlaybackStartPlan schedules future start and catches up late joiners accurately', () => {
  const playback = {
    status: 'playing' as const,
    trackId: 't1',
    anchorServerMs: 18000, // server epoch = client + 15000 => client target 3000ms
    anchorOffsetSec: 2,
    commandSeq: 4,
    scheduledLeadMs: 2600,
  };

  // Arrived on time at client 1000ms -> schedules 2.0s in the future
  const onTime = computePlaybackStartPlan({
    playback,
    hasClockSync: true,
    clockOffsetMs: 15000,
    contextState: 'running',
    nowClientMs: 1000,
    nowAudioSec: 5.0,
    deviceDelayMs: 0,
    durationSec: 180,
  });
  assert.equal(onTime.action, 'schedule');
  assert.equal(onTime.caughtUp, false);
  assert.equal(onTime.targetAudioSec, 7.0);
  assert.equal(onTime.startOffsetSec, 2);

  // Late joiner at client 10000ms (server 25000ms, 7s past anchor) -> catches up with 0.12s lead
  const late = computePlaybackStartPlan({
    playback,
    hasClockSync: true,
    clockOffsetMs: 15000,
    contextState: 'running',
    nowClientMs: 10000,
    nowAudioSec: 14.0,
    deviceDelayMs: 0,
    durationSec: 180,
  });
  assert.equal(late.action, 'schedule');
  assert.equal(late.caughtUp, true);
  assert.ok(Math.abs(late.targetAudioSec - 14.12) < 0.001);
  assert.ok(Math.abs(late.startOffsetSec - 9.12) < 0.001);

  // Past end of track -> stop cleanly
  const pastEnd = computePlaybackStartPlan({
    playback,
    hasClockSync: true,
    clockOffsetMs: 15000,
    contextState: 'running',
    nowClientMs: 250000,
    nowAudioSec: 20.0,
    deviceDelayMs: 0,
    durationSec: 180,
  });
  assert.equal(pastEnd.action, 'past_end');
});

test('shouldRescheduleOnClockOffset reschedules on initial sync, stopped state, or >35ms jump', () => {
  assert.equal(
    shouldRescheduleOnClockOffset({
      wasUnsynced: true,
      prevOffsetMs: 0,
      nextOffsetMs: 15200,
      localPlaybackStatus: 'stopped',
    }),
    true
  );
  assert.equal(
    shouldRescheduleOnClockOffset({
      wasUnsynced: false,
      prevOffsetMs: 15200,
      nextOffsetMs: 15210, // small 10ms jitter -> let drift loop smooth it
      localPlaybackStatus: 'playing',
    }),
    false
  );
  assert.equal(
    shouldRescheduleOnClockOffset({
      wasUnsynced: false,
      prevOffsetMs: 15200,
      nextOffsetMs: 15260, // 60ms jump -> hard reschedule
      localPlaybackStatus: 'playing',
    }),
    true
  );
  assert.equal(
    shouldRescheduleOnClockOffset({
      wasUnsynced: false,
      prevOffsetMs: 15200,
      nextOffsetMs: 15202,
      localPlaybackStatus: 'stopped',
    }),
    true
  );
});

