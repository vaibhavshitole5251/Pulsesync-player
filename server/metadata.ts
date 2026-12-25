import fs from 'fs';

export interface ParsedAudioMetadata {
  title: string | null;
  artist: string | null;
  artwork: {
    data: Buffer;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    ext: 'jpg' | 'png' | 'webp';
  } | null;
}

const MAX_TAG_READ_BYTES = 2 * 1024 * 1024; // Cap header scan at 2 MB to protect RAM
const MAX_ARTWORK_BYTES = 512 * 1024; // Cap embedded cover art at 512 KB

function readSynchsafeInt(buf: Buffer, offset: number): number {
  return (
    ((buf[offset] & 0x7f) << 21) |
    ((buf[offset + 1] & 0x7f) << 14) |
    ((buf[offset + 2] & 0x7f) << 7) |
    (buf[offset + 3] & 0x7f)
  );
}

function decodeId3Text(payload: Buffer): string {
  if (payload.length === 0) return '';
  const encoding = payload[0];
  const raw = payload.subarray(1);
  let text = '';

  if (encoding === 0x00) {
    text = raw.toString('latin1');
  } else if (encoding === 0x01 || encoding === 0x02) {
    // UTF-16 with optional BOM (0x01) or UTF-16BE (0x02)
    if (encoding === 0x01 && raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
      text = raw.subarray(2).toString('utf16le');
    } else if (encoding === 0x01 && raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
      const body = raw.subarray(2);
      const swapped = Buffer.alloc(body.length - (body.length % 2));
      for (let i = 0; i + 1 < body.length; i += 2) {
        swapped[i] = body[i + 1];
        swapped[i + 1] = body[i];
      }
      text = swapped.toString('utf16le');
    } else if (encoding === 0x02) {
      const swapped = Buffer.alloc(raw.length - (raw.length % 2));
      for (let i = 0; i + 1 < raw.length; i += 2) {
        swapped[i] = raw[i + 1];
        swapped[i + 1] = raw[i];
      }
      text = swapped.toString('utf16le');
    } else {
      text = raw.toString('utf16le');
    }
  } else {
    text = raw.toString('utf8');
  }

  return text.replace(/\0/g, '').trim();
}

function detectImageType(
  data: Buffer
): { mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; ext: 'jpg' | 'png' | 'webp' } | null {
  if (data.length < 12) return null;
  // JPEG: FF D8 FF
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47 &&
    data[4] === 0x0d &&
    data[5] === 0x0a &&
    data[6] === 0x1a &&
    data[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: 'png' };
  }
  // WEBP: RIFF....WEBP
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') {
    return { mimeType: 'image/webp', ext: 'webp' };
  }
  return null;
}

function parseApicFrame(payload: Buffer): ParsedAudioMetadata['artwork'] {
  if (payload.length < 16) return null;
  const encoding = payload[0];
  let cursor = 1;

  // Null-terminated MIME string (latin1)
  const mimeEnd = payload.indexOf(0x00, cursor);
  if (mimeEnd === -1) return null;
  cursor = mimeEnd + 1;

  // Picture type byte (1 byte)
  if (cursor >= payload.length) return null;
  cursor += 1;

  // Skip null-terminated description based on encoding
  if (encoding === 0x01 || encoding === 0x02) {
    while (cursor + 1 < payload.length) {
      if (payload[cursor] === 0x00 && payload[cursor + 1] === 0x00) {
        cursor += 2;
        break;
      }
      cursor += 2;
    }
  } else {
    const descEnd = payload.indexOf(0x00, cursor);
    if (descEnd === -1) return null;
    cursor = descEnd + 1;
  }

  if (cursor >= payload.length) return null;
  const imageData = payload.subarray(cursor);
  if (imageData.length === 0 || imageData.length > MAX_ARTWORK_BYTES) return null;

  const detected = detectImageType(imageData);
  if (!detected) return null;

  return {
    data: Buffer.from(imageData),
    mimeType: detected.mimeType,
    ext: detected.ext,
  };
}

/**
 * Pure, memory-bounded ID3v2.3 / ID3v2.4 parser extracting title (TIT2),
 * artist (TPE1), and embedded cover artwork (APIC) verified via magic bytes.
 */
export function parseId3v2Buffer(buf: Buffer): ParsedAudioMetadata {
  const empty: ParsedAudioMetadata = { title: null, artist: null, artwork: null };
  if (buf.length < 10) return empty;
  if (buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) return empty;

  const majorVersion = buf[3];
  if (majorVersion !== 3 && majorVersion !== 4) return empty;

  const flags = buf[5];
  const tagSize = readSynchsafeInt(buf, 6);
  if (tagSize <= 0) return empty;

  const limit = Math.min(buf.length, 10 + tagSize);
  let offset = 10;

  // Skip extended header if present (bit 6)
  if ((flags & 0x40) !== 0 && offset + 4 <= limit) {
    const extSize =
      majorVersion === 4 ? readSynchsafeInt(buf, offset) : buf.readUInt32BE(offset);
    offset += majorVersion === 4 ? extSize : extSize + 4;
  }

  let title: string | null = null;
  let artist: string | null = null;
  let artwork: ParsedAudioMetadata['artwork'] = null;

  while (offset + 10 <= limit) {
    const frameId = buf.toString('ascii', offset, offset + 4);
    if (!/^[A-Z0-9]{4}$/.test(frameId)) break;

    const frameSize =
      majorVersion === 4
        ? readSynchsafeInt(buf, offset + 4)
        : buf.readUInt32BE(offset + 4);
    if (frameSize <= 0 || offset + 10 + frameSize > limit) break;

    const payload = buf.subarray(offset + 10, offset + 10 + frameSize);
    offset += 10 + frameSize;

    if (frameId === 'TIT2' && !title) {
      const val = decodeId3Text(payload);
      if (val) title = val.slice(0, 80);
    } else if (frameId === 'TPE1' && !artist) {
      const val = decodeId3Text(payload);
      if (val) artist = val.slice(0, 80);
    } else if (frameId === 'APIC' && !artwork) {
      artwork = parseApicFrame(payload);
    }

    if (title && artist && artwork) break;
  }

  return { title, artist, artwork };
}

export async function parseMp3FileMetadata(filePath: string): Promise<ParsedAudioMetadata> {
  try {
    const stat = await fs.promises.stat(filePath);
    const readSize = Math.min(stat.size, MAX_TAG_READ_BYTES);
    if (readSize < 10) return { title: null, artist: null, artwork: null };
    const fh = await fs.promises.open(filePath, 'r');
    try {
      const buf = Buffer.alloc(readSize);
      const { bytesRead } = await fh.read(buf, 0, readSize, 0);
      return parseId3v2Buffer(buf.subarray(0, bytesRead));
    } finally {
      await fh.close();
    }
  } catch {
    return { title: null, artist: null, artwork: null };
  }
}
