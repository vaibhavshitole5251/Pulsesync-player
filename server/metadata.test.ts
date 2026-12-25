import assert from 'node:assert/strict';
import test from 'node:test';
import { parseId3v2Buffer } from './metadata';

function buildId3v23Tag(frames: Array<{ id: string; payload: Buffer }>): Buffer {
  const frameBufs = frames.map(({ id, payload }) => {
    const hdr = Buffer.alloc(10);
    hdr.write(id, 0, 'ascii');
    hdr.writeUInt32BE(payload.length, 4);
    return Buffer.concat([hdr, payload]);
  });
  const body = Buffer.concat(frameBufs);
  const tagHdr = Buffer.alloc(10);
  tagHdr.write('ID3', 0, 'ascii');
  tagHdr[3] = 3; // v2.3
  tagHdr[4] = 0;
  tagHdr[5] = 0;
  // Synchsafe size
  tagHdr[6] = (body.length >> 21) & 0x7f;
  tagHdr[7] = (body.length >> 14) & 0x7f;
  tagHdr[8] = (body.length >> 7) & 0x7f;
  tagHdr[9] = body.length & 0x7f;
  return Buffer.concat([tagHdr, body]);
}

test('parseId3v2Buffer extracts title, artist, and verified JPEG artwork', () => {
  const titlePayload = Buffer.concat([Buffer.from([0x03]), Buffer.from('Midnight Pulse', 'utf8')]);
  const artistPayload = Buffer.concat([Buffer.from([0x03]), Buffer.from('Nova Collective', 'utf8')]);
  const fakeJpeg = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05,
  ]);
  const apicPayload = Buffer.concat([
    Buffer.from([0x00]), // latin1
    Buffer.from('image/jpeg\0', 'latin1'),
    Buffer.from([0x03]), // front cover
    Buffer.from('cover\0', 'latin1'),
    fakeJpeg,
  ]);

  const tag = buildId3v23Tag([
    { id: 'TIT2', payload: titlePayload },
    { id: 'TPE1', payload: artistPayload },
    { id: 'APIC', payload: apicPayload },
  ]);

  const parsed = parseId3v2Buffer(tag);
  assert.equal(parsed.title, 'Midnight Pulse');
  assert.equal(parsed.artist, 'Nova Collective');
  assert.ok(parsed.artwork);
  assert.equal(parsed.artwork.mimeType, 'image/jpeg');
  assert.equal(parsed.artwork.ext, 'jpg');
  assert.deepEqual(parsed.artwork.data, fakeJpeg);
});

test('parseId3v2Buffer rejects non-image APIC bytes and non-ID3 headers safely', () => {
  const badApic = Buffer.concat([
    Buffer.from([0x00]),
    Buffer.from('image/jpeg\0', 'latin1'),
    Buffer.from([0x03]),
    Buffer.from('\0', 'latin1'),
    Buffer.from('<script>alert(1)</script>'),
  ]);
  const tag = buildId3v23Tag([{ id: 'APIC', payload: badApic }]);
  const parsed = parseId3v2Buffer(tag);
  assert.equal(parsed.artwork, null);

  const nonId3 = Buffer.from('not an mp3 header at all');
  assert.deepEqual(parseId3v2Buffer(nonId3), { title: null, artist: null, artwork: null });
});
