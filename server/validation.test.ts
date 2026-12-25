import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SlidingWindowRateLimiter,
  generateDemoWavBuffer,
  generateRoomCode,
  parseWavDurationSec,
  sanitizeOriginalFilename,
  tokensEqual,
  validateAudioFile,
} from './validation';

test('generateRoomCode returns unique 6-digit code avoiding collisions', () => {
  const existing = new Set(['123456', '654321']);
  const code = generateRoomCode(existing);
  assert.match(code, /^\d{6}$/);
  assert.equal(existing.has(code), false);
});

test('tokensEqual compares securely and rejects mismatches', () => {
  assert.equal(tokensEqual('abc123', 'abc123'), true);
  assert.equal(tokensEqual('abc123', 'abc124'), false);
  assert.equal(tokensEqual('short', 'muchlonger'), false);
  assert.equal(tokensEqual(undefined, 'abc'), false);
});

test('sanitizeOriginalFilename strips traversal and builds readable title', () => {
  const result = sanitizeOriginalFilename('../../etc/my_cool-track.mp3');
  assert.equal(result.safeName, 'my_cool-track.mp3');
  assert.equal(result.title, 'my cool track');
});

test('validateAudioFile verifies magic bytes against extension and MIME', () => {
  const demo = generateDemoWavBuffer('pulse');
  assert.equal(validateAudioFile(demo.buffer.subarray(0, 32), 'click.wav', 'audio/wav').valid, true);
  assert.equal(
    validateAudioFile(demo.buffer.subarray(0, 32), 'fake.mp3', 'audio/mpeg').valid,
    false
  );

  // Valid ID3v2 MP3 header
  const mp3Header = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  assert.equal(validateAudioFile(mp3Header, 'song.mp3', 'audio/mpeg').valid, true);

  // Reject random garbage disguised as .mp3
  const garbage = Buffer.from('NOT_AN_AUDIO_FILE_HEADER_BYTES');
  assert.equal(validateAudioFile(garbage, 'song.mp3', 'audio/mpeg').valid, false);
});

test('parseWavDurationSec reads generated WAV duration accurately', () => {
  const demo = generateDemoWavBuffer('groove');
  const duration = parseWavDurationSec(demo.buffer);
  assert.ok(duration !== null);
  assert.ok(Math.abs(duration - 12) < 0.05, `Expected ~12s, got ${duration}`);
});

test('SlidingWindowRateLimiter enforces per-key attempt window', () => {
  const limiter = new SlidingWindowRateLimiter(3, 1000);
  assert.equal(limiter.allow('ip1', 100), true);
  assert.equal(limiter.allow('ip1', 200), true);
  assert.equal(limiter.allow('ip1', 300), true);
  assert.equal(limiter.allow('ip1', 400), false);
  assert.equal(limiter.allow('ip2', 400), true);
  // After window expires, allowed again
  assert.equal(limiter.allow('ip1', 1200), true);
});
