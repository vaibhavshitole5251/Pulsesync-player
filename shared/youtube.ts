const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
]);

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

/**
 * Safely extracts an 11-character YouTube video ID from common YouTube,
 * YouTube Music, Shorts, Embed, Live, or youtu.be URLs.
 * Returns null for invalid or non-YouTube URLs.
 */
export function extractYoutubeVideoId(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;

  // Support pasting a bare 11-char video ID
  if (VIDEO_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

  let parsed: URL;
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    parsed = new URL(withScheme);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return null;
  }

  // youtu.be/<id>
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
    return VIDEO_ID_REGEX.test(seg) ? seg : null;
  }

  // youtube.com/watch?v=<id> or music.youtube.com/watch?v=<id>
  const vParam = parsed.searchParams.get('v');
  if (vParam && VIDEO_ID_REGEX.test(vParam)) {
    return vParam;
  }

  // /shorts/<id>, /embed/<id>, /live/<id>, /v/<id>
  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length >= 2 && ['shorts', 'embed', 'live', 'v'].includes(segments[0])) {
    return VIDEO_ID_REGEX.test(segments[1]) ? segments[1] : null;
  }

  return null;
}

export function buildYoutubeWatchUrl(videoId: string): string {
  if (!VIDEO_ID_REGEX.test(videoId)) {
    throw new Error('Invalid YouTube video ID');
  }
  return `https://www.youtube.com/watch?v=${videoId}`;
}
