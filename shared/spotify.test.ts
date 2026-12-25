import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSpotifyEmbedUrl,
  buildSpotifyUrl,
  isShortenedSpotifyLink,
  parseSpotifyUrl,
  sanitizeExternalThumbnailUrl,
} from './spotify';

test('parseSpotifyUrl parses track, album, playlist, intl locale, embed, and spotify URI', () => {
  assert.deepEqual(
    parseSpotifyUrl('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=abc123'),
    { type: 'track', id: '4uLU6hMCjMI75M1A2tKUQC' }
  );
  assert.deepEqual(
    parseSpotifyUrl('https://open.spotify.com/intl-en/album/1DFixLWuPkv3KT3TnV35m3'),
    { type: 'album', id: '1DFixLWuPkv3KT3TnV35m3' }
  );
  assert.deepEqual(
    parseSpotifyUrl('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'),
    { type: 'playlist', id: '37i9dQZF1DXcBWIGoYBM5M' }
  );
  assert.deepEqual(
    parseSpotifyUrl('https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC?utm_source=generator'),
    { type: 'track', id: '4uLU6hMCjMI75M1A2tKUQC' }
  );
  assert.deepEqual(parseSpotifyUrl('spotify:track:4uLU6hMCjMI75M1A2tKUQC'), {
    type: 'track',
    id: '4uLU6hMCjMI75M1A2tKUQC',
  });
});

test('parseSpotifyUrl rejects unsafe schemes, wrong hosts, short links, and unsupported entities', () => {
  assert.equal(parseSpotifyUrl('https://evil.example.com/track/4uLU6hMCjMI75M1A2tKUQC'), null);
  assert.equal(parseSpotifyUrl('javascript:alert(1)'), null);
  assert.equal(parseSpotifyUrl('https://spotify.link/abc123'), null);
  assert.equal(parseSpotifyUrl('https://open.spotify.com/episode/4uLU6hMCjMI75M1A2tKUQC'), null);
  assert.equal(parseSpotifyUrl('https://open.spotify.com/track/tooShort'), null);
  assert.equal(isShortenedSpotifyLink('https://spotify.link/abc123'), true);
  assert.equal(isShortenedSpotifyLink('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC'), false);
});

test('buildSpotifyUrl and buildSpotifyEmbedUrl return canonical HTTPS URLs', () => {
  assert.equal(
    buildSpotifyUrl('album', '1DFixLWuPkv3KT3TnV35m3'),
    'https://open.spotify.com/album/1DFixLWuPkv3KT3TnV35m3'
  );
  assert.equal(
    buildSpotifyEmbedUrl('track', '4uLU6hMCjMI75M1A2tKUQC'),
    'https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC?utm_source=generator&theme=0'
  );
  assert.throws(() => buildSpotifyUrl('track', 'invalid'));
});

test('sanitizeExternalThumbnailUrl allowlists only HTTPS YouTube/Spotify CDNs', () => {
  assert.equal(
    sanitizeExternalThumbnailUrl('https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg'),
    'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg'
  );
  assert.equal(
    sanitizeExternalThumbnailUrl('https://i.scdn.co/image/ab67616d0000b273abcdef'),
    'https://i.scdn.co/image/ab67616d0000b273abcdef'
  );
  assert.equal(sanitizeExternalThumbnailUrl('http://i.scdn.co/image/insecure'), null);
  assert.equal(sanitizeExternalThumbnailUrl('https://evil.example.com/pic.jpg'), null);
});
