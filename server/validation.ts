import crypto from 'crypto';
import path from 'path';

export interface ValidatedAudioHeader {
  valid: boolean;
  format?: 'mp3' | 'wav';
  mimeType?: string;
  durationSec?: number | null;
  error?: string;
}

const ALLOWED_EXTENSIONS = new Set(['.mp3', '.wav']);
const ALLOWED_MIME_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'application/octet-stream', // Some mobile browsers send this; magic bytes decide truth
]);

/** Cryptographically random 6-digit room code (100000..999999). */
export function generateRoomCode(existingCodes: Set<string>, maxAttempts = 50): string {
  for (let i = 0; i < maxAttempts; i++) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (!existingCodes.has(code)) {
      return code;
    }
  }
  throw new Error('Unable to allocate a unique 6-digit room code');
}

/** High-entropy token for host credentials and participant reconnect sessions. */
export function generateSecretToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

/** Constant-time token comparison to avoid timing side channels. */
export function tokensEqual(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Strips path separators, control chars, and unsafe characters from user filenames.
 * Produces a clean human-readable display title too.
 */
export function sanitizeOriginalFilename(rawName: string): { safeName: string; title: string } {
  const base = path.basename(rawName || 'track.mp3');
  const cleaned = base
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

  const safeName = cleaned || 'track.mp3';
  const ext = path.extname(safeName);
  const rawTitle = (ext ? safeName.slice(0, -ext.length) : safeName)
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    safeName,
    title: (rawTitle || 'Untitled Track').slice(0, 80),
  };
}

/** Checks extension + MIME hint + actual magic byte signatures (RIFF/WAVE or ID3/MPEG frame sync). */
export function validateAudioFile(
  bufferHeader: Buffer,
  originalName: string,
  mimeType: string
): ValidatedAudioHeader {
  const ext = path.extname(originalName).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return { valid: false, error: 'Unsupported file extension. Upload MP3 or WAV files only.' };
  }

  const normalizedMime = (mimeType || '').toLowerCase().split(';')[0].trim();
  if (normalizedMime && !ALLOWED_MIME_TYPES.has(normalizedMime)) {
    return { valid: false, error: `Unsupported MIME type (${normalizedMime}). Upload MP3 or WAV files.` };
  }

  if (bufferHeader.length < 12) {
    return { valid: false, error: 'File is too small or corrupted to be a valid audio file.' };
  }

  // WAV signature: "RIFF" at 0..3 and "WAVE" at 8..11
  const isRiff =
    bufferHeader[0] === 0x52 &&
    bufferHeader[1] === 0x49 &&
    bufferHeader[2] === 0x46 &&
    bufferHeader[3] === 0x46;
  const isWave =
    bufferHeader[8] === 0x57 &&
    bufferHeader[9] === 0x41 &&
    bufferHeader[10] === 0x56 &&
    bufferHeader[11] === 0x45;

  if (isRiff && isWave) {
    if (ext !== '.wav') {
      return { valid: false, error: 'File contents are WAV, but extension does not match .wav.' };
    }
    return { valid: true, format: 'wav', mimeType: 'audio/wav' };
  }

  // MP3 signature: ID3v2 header ("ID3") OR MPEG Audio frame sync (11 set bits: 0xFF and (byte1 & 0xE0) === 0xE0)
  const isId3 =
    bufferHeader[0] === 0x49 && bufferHeader[1] === 0x44 && bufferHeader[2] === 0x33;
  const isMpegSync = bufferHeader[0] === 0xff && (bufferHeader[1] & 0xe0) === 0xe0;

  if (isId3 || isMpegSync) {
    if (ext !== '.mp3') {
      return { valid: false, error: 'File contents are MP3, but extension does not match .mp3.' };
    }
    return { valid: true, format: 'mp3', mimeType: 'audio/mpeg' };
  }

  return {
    valid: false,
    error: 'Invalid or corrupted audio file signature. Expected valid MP3 or WAV data.',
  };
}

/**
 * Parses duration (seconds) from a standard PCM WAV buffer without external binaries.
 * Returns null if the WAV structure is malformed or compressed.
 */
export function parseWavDurationSec(buf: Buffer): number | null {
  if (buf.length < 44) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return null;
  }

  let offset = 12;
  let byteRate = 0;
  let dataSize = 0;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const chunkDataStart = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 16 && chunkDataStart + 12 <= buf.length) {
      byteRate = buf.readUInt32LE(chunkDataStart + 8);
    } else if (chunkId === 'data') {
      dataSize = chunkSize;
      break;
    }

    offset = chunkDataStart + chunkSize + (chunkSize % 2);
  }

  if (byteRate <= 0 || dataSize <= 0) return null;
  return dataSize / byteRate;
}

/** Simple sliding-window in-memory rate limiter for room-code join & creation attempts. */
export class SlidingWindowRateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly maxAttempts: number,
    private readonly windowMs: number
  ) {}

  allow(key: string, nowMs: number = Date.now()): boolean {
    const cutoff = nowMs - this.windowMs;
    const prev = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (prev.length >= this.maxAttempts) {
      this.hits.set(key, prev);
      return false;
    }
    prev.push(nowMs);
    this.hits.set(key, prev);
    return true;
  }

  prune(nowMs: number = Date.now()): void {
    const cutoff = nowMs - this.windowMs;
    for (const [key, timestamps] of this.hits.entries()) {
      const kept = timestamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) {
        this.hits.delete(key);
      } else {
        this.hits.set(key, kept);
      }
    }
  }
}

/**
 * Generates a short, pleasant real PCM WAV groove so users can test multi-phone
 * audio synchronization immediately even without uploading an external MP3.
 */
export function generateDemoWavBuffer(preset: 'groove' | 'pulse' | 'chord' = 'groove'): {
  buffer: Buffer;
  title: string;
  durationSec: number;
} {
  const sampleRate = 22050; // Compact file size (~520 KB for 12s mono 16-bit)
  const durationSec = preset === 'pulse' ? 10 : 12;
  const numSamples = sampleRate * durationSec;
  const numChannels = 1;
  const bytesPerSample = 2;
  const dataSize = numSamples * numChannels * bytesPerSample;

  const buf = Buffer.alloc(44 + dataSize);
  // RIFF header
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  // fmt chunk
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); // PCM
  buf.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * numChannels * bytesPerSample, 28);
  buf.writeUInt16LE(numChannels * bytesPerSample, 32);
  buf.writeUInt16LE(16, 34); // BitsPerSample
  // data chunk
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  const bpm = preset === 'pulse' ? 120 : preset === 'chord' ? 100 : 116;
  const beatDur = 60 / bpm;

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const beatIndex = Math.floor(t / beatDur);
    const beatPos = t % beatDur;
    let sample = 0;

    if (preset === 'pulse') {
      // Crisp metronome click on beat 1 higher pitch, beats 2-4 lower
      const isDownbeat = beatIndex % 4 === 0;
      const freq = isDownbeat ? 1174.66 : 783.99; // D6 / G5
      const env = Math.exp(-beatPos * 38);
      sample = Math.sin(2 * Math.PI * freq * t) * env * 0.65;
    } else if (preset === 'chord') {
      // Warm rhythmic pad + soft kick to hear drift clearly
      const chords = [
        [220, 261.63, 329.63], // Am
        [174.61, 220, 261.63], // F
        [261.63, 329.63, 392.0], // C
        [196.0, 246.94, 293.66], // G
      ];
      const bar = Math.floor(beatIndex / 4) % chords.length;
      const chord = chords[bar];
      const padEnv = Math.sin(Math.min(1, beatPos / beatDur) * Math.PI) * 0.25 + 0.12;
      let pad = 0;
      for (const f of chord) {
        pad += Math.sin(2 * Math.PI * f * t) / chord.length;
      }
      const kick = Math.sin(2 * Math.PI * (55 + 90 * Math.exp(-beatPos * 28)) * beatPos) * Math.exp(-beatPos * 12) * 0.4;
      sample = pad * padEnv + kick;
    } else {
      // 'groove': crisp kick + bassline + offbeat hat + sync pluck
      const kickEnv = Math.exp(-beatPos * 16);
      const kickFreq = 52 + 120 * Math.exp(-beatPos * 34);
      const kick = Math.sin(2 * Math.PI * kickFreq * beatPos) * kickEnv * 0.5;

      const bassNotes = [110, 110, 130.81, 98]; // A2, A2, C3, G2
      const bassFreq = bassNotes[Math.floor(beatIndex / 2) % bassNotes.length];
      const bass = Math.sin(2 * Math.PI * bassFreq * t) * Math.exp(-beatPos * 4.5) * 0.28;

      const halfBeatPos = t % (beatDur / 2);
      const isOffbeat = Math.floor(t / (beatDur / 2)) % 2 === 1;
      const hat = isOffbeat
        ? Math.sin(2 * Math.PI * 5200 * t) * Math.sin(2 * Math.PI * 7300 * t) * Math.exp(-halfBeatPos * 60) * 0.18
        : 0;

      const leadNotes = [440, 523.25, 659.25, 523.25, 587.33, 659.25, 493.88, 392.0];
      const eighthIdx = Math.floor(t / (beatDur / 2)) % leadNotes.length;
      const lead =
        Math.sin(2 * Math.PI * leadNotes[eighthIdx] * t) * Math.exp(-halfBeatPos * 11) * 0.16;

      sample = kick + bass + hat + lead;
    }

    // Gentle fade-in/out on loop edges so there is no click
    const fadeSamples = Math.floor(sampleRate * 0.04);
    if (i < fadeSamples) sample *= i / fadeSamples;
    if (i > numSamples - fadeSamples) sample *= (numSamples - i) / fadeSamples;

    const clamped = Math.max(-0.98, Math.min(0.98, sample));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  const titleMap: Record<'groove' | 'pulse' | 'chord', string> = {
    groove: 'Sync Demo Groove (116 BPM)',
    pulse: 'Metronome Click Test (120 BPM)',
    chord: 'Warm Chord Loop (100 BPM)',
  };

  return { buffer: buf, title: titleMap[preset], durationSec };
}
