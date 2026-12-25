export type SpotifyEntityType = 'track' | 'album' | 'playlist';

export interface ParsedSpotifyLink {
  type: SpotifyEntityType;
  id: string;
}

const ALLOWED_SPOTIFY_HOSTS = new Set(['open.spotify.com', 'play.spotify.com']);
const ALLOWED_SPOTIFY_TYPES = new Set<SpotifyEntityType>(['track', 'album', 'playlist']);
const SPOTIFY_ID_REGEX = /^[a-zA-Z0-9]{22}$/;
const LOCALE_SEGMENT_REGEX = /^intl-[a-z]{2}(-[a-z0-9]+)?$/i;

const ALLOWED_THUMBNAIL_HOSTS = new Set([
  'i.ytimg.com',
  'i.scdn.co',
  'mosaic.scdn.co',
  'image-cdn-ak.spotifycdn.com',
  'image-cdn-fa.spotifycdn.com',
  'seeded-session-images.scdn.co',
  'lineup-images.scdn.co',
  'wrapped-images.spotifycdn.com',
  'pickasso.spotifycdn.com',
]);

/**
 * Safely parses a Spotify track, album, or playlist URL (or spotify:<type>:<id> URI).
 * Rejects non-Spotify hosts, unsupported entity types (podcasts, users, artists), and
 * shortened redirect links (spotify.link) so server-side fetches never follow arbitrary redirects.
 */
export function parseSpotifyUrl(input: string): ParsedSpotifyLink | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;

  // Support spotify:track:<id>, spotify:album:<id>, spotify:playlist:<id>
  const uriMatch = /^spotify:(track|album|playlist):([a-zA-Z0-9]{22})$/i.exec(trimmed);
  if (uriMatch) {
    const type = uriMatch[1].toLowerCase() as SpotifyEntityType;
    return { type, id: uriMatch[2] };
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
  if (!ALLOWED_SPOTIFY_HOSTS.has(host)) {
    return null;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) return null;

  let offset = 0;
  if (LOCALE_SEGMENT_REGEX.test(segments[0])) {
    offset = 1;
  }
  // Also tolerate /embed/<type>/<id>
  if (segments[offset]?.toLowerCase() === 'embed') {
    offset += 1;
  }

  const rawType = segments[offset]?.toLowerCase() as SpotifyEntityType | undefined;
  const rawId = segments[offset + 1];

  if (!rawType || !ALLOWED_SPOTIFY_TYPES.has(rawType)) {
    return null;
  }
  if (!rawId || !SPOTIFY_ID_REGEX.test(rawId)) {
    return null;
  }

  return { type: rawType, id: rawId };
}

export function buildSpotifyUrl(type: SpotifyEntityType, id: string): string {
  if (!ALLOWED_SPOTIFY_TYPES.has(type) || !SPOTIFY_ID_REGEX.test(id)) {
    throw new Error('Invalid Spotify entity');
  }
  return `https://open.spotify.com/${type}/${id}`;
}

export function buildSpotifyEmbedUrl(type: SpotifyEntityType, id: string): string {
  if (!ALLOWED_SPOTIFY_TYPES.has(type) || !SPOTIFY_ID_REGEX.test(id)) {
    throw new Error('Invalid Spotify entity');
  }
  return `https://open.spotify.com/embed/${type}/${id}?utm_source=generator&theme=0`;
}

/**
 * Validates external thumbnail URLs returned by official YouTube/Spotify oEmbed
 * endpoints before persisting or rendering them.
 */
export function sanitizeExternalThumbnailUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_THUMBNAIL_HOSTS.has(host)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isShortenedSpotifyLink(input: string): boolean {
  const trimmed = (input || '').trim();
  if (!trimmed) return false;
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    return parsed.hostname.toLowerCase() === 'spotify.link';
  } catch {
    return false;
  }
}
