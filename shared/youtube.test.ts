import test from 'node:test';
import assert from 'node:assert/strict';
import { buildYoutubeWatchUrl, extractYoutubeVideoId } from './youtube';

test('extractYoutubeVideoId parses standard, mobile, music, shorts, and youtu.be URLs', () => {
  assert.equal(extractYoutubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYoutubeVideoId('https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RD123'), 'dQw4w9WgXcQ');
  assert.equal(extractYoutubeVideoId('https://youtu.be/dQw4w9WgXcQ?si=abc'), 'dQw4w9WgXcQ');
  assert.equal(extractYoutubeVideoId('https://m.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYoutubeVideoId('https://www.youtube.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYoutubeVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
});

test('extractYoutubeVideoId rejects non-YouTube domains and unsafe schemes', () => {
  assert.equal(extractYoutubeVideoId('https://evil.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(extractYoutubeVideoId('javascript:alert(1)'), null);
  assert.equal(extractYoutubeVideoId('https://open.spotify.com/track/12345'), null);
  assert.equal(extractYoutubeVideoId('https://www.youtube.com/watch?v=short'), null);
  assert.equal(extractYoutubeVideoId(''), null);
});

test('buildYoutubeWatchUrl formats valid video ID safely', () => {
  assert.equal(buildYoutubeWatchUrl('dQw4w9WgXcQ'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.throws(() => buildYoutubeWatchUrl('bad!id'));
});
