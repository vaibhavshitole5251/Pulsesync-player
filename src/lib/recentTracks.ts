import type { TrackMeta } from '../../shared/protocol';

const STORAGE_KEY = 'pulsesync_recent_tracks_v1';
const MAX_RECENT = 6;

export interface RecentTrackEntry {
  id: string;
  title: string;
  artist: string | null;
  format: 'mp3' | 'wav' | 'youtube' | 'spotify';
  durationSec: number | null;
  playedAtMs: number;
}

export function loadRecentTracks(): RecentTrackEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecentTrackEntry =>
          item &&
          typeof item.id === 'string' &&
          typeof item.title === 'string' &&
          typeof item.playedAtMs === 'number'
      )
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

/** Saves non-sensitive display metadata only (never audio bytes or auth tokens). */
export function recordRecentTrack(track: TrackMeta): RecentTrackEntry[] {
  const existing = loadRecentTracks();
  const next: RecentTrackEntry[] = [
    {
      id: track.id,
      title: track.title,
      artist: track.artist ?? null,
      format: track.format,
      durationSec: track.durationSec,
      playedAtMs: Date.now(),
    },
    ...existing.filter((item) => item.title !== track.title || item.format !== track.format),
  ].slice(0, MAX_RECENT);

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function clearRecentTracks(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}
