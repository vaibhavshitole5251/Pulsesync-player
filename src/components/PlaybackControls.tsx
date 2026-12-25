import {
  Disc3,
  ExternalLink,
  FolderOpen,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Youtube,
} from 'lucide-react';
import type { PlaybackState, PlaybackStatus, TrackMeta } from '../../shared/protocol';
import { buildSpotifyUrl } from '../../shared/spotify';
import { buildYoutubeWatchUrl } from '../../shared/youtube';
import type { SyncAudioEngine } from '../lib/audioEngine';
import { formatTimeSec } from '../lib/format';
import { AudioVisualizer } from './AudioVisualizer';
import defaultAlbumArt from '../assets/images/default_album_art_1798223209471.jpg';

interface PlaybackControlsProps {
  isHost: boolean;
  hostName?: string;
  track: TrackMeta | null;
  artworkUrl: string | null;
  engine: SyncAudioEngine | null;
  playback: PlaybackState;
  localStatus: PlaybackStatus;
  positionSec: number;
  durationSec: number;
  volume: number;
  onVolumeChange: (v: number) => void;
  onPlay: () => void;
  onPause: () => void;
  onResume: () => void;
  onSeek: (sec: number) => void;
  onNext: () => void;
  onPrev: () => void;
  countdownMs: number | null;
  canPlayLocal: boolean;
  trackCount: number;
}

const DEFAULT_ALBUM_ART = defaultAlbumArt;

export function PlaybackControls({
  isHost,
  hostName,
  track,
  artworkUrl,
  engine,
  playback,
  localStatus,
  positionSec,
  durationSec,
  volume,
  onVolumeChange,
  onPlay,
  onPause,
  onResume,
  onSeek,
  onNext,
  onPrev,
  countdownMs,
  canPlayLocal,
  trackCount,
}: PlaybackControlsProps) {
  const isYoutube = track?.format === 'youtube';
  const isSpotify = track?.format === 'spotify';
  const isLocalAudio = track?.format === 'mp3' || track?.format === 'wav';

  const isPlayingOrScheduled =
    !isSpotify && (playback.status === 'playing' || playback.status === 'scheduled');
  const isPaused = !isSpotify && playback.status === 'paused';

  const displayPositionSec =
    durationSec > 0 ? Math.min(durationSec, Math.max(0, positionSec)) : Math.max(0, positionSec);
  const progressFraction = durationSec > 0 ? Math.min(1, displayPositionSec / durationSec) : 0;

  const sourceLabel = !track
    ? null
    : isSpotify
      ? `Spotify ${track.spotifyType || 'track'}`
      : isYoutube
        ? 'YouTube'
        : `Local ${track.format.toUpperCase()}`;

  const sourceColorClass = isSpotify
    ? 'text-[#4ADE80]'
    : isYoutube
      ? 'text-[#38BDF8]'
      : 'text-[#A78BFA]';

  const statusText = !track
    ? 'Waiting for a source'
    : isSpotify
      ? 'Manual embed playback (not clock-synced)'
      : countdownMs !== null && countdownMs > 60
        ? isYoutube
          ? `Sending start command in ${(countdownMs / 1000).toFixed(1)}s`
          : `Starting audio in ${(countdownMs / 1000).toFixed(1)}s`
        : isYoutube
          ? localStatus === 'playing'
            ? 'Synced commands active (independent players)'
            : isPlayingOrScheduled
              ? 'Play command broadcast'
              : isPaused
                ? 'Pause command active'
                : 'Ready to send commands'
          : localStatus === 'playing'
            ? 'Tight audio sync active'
            : isPlayingOrScheduled
              ? canPlayLocal
                ? 'Synced audio scheduled'
                : 'Buffering audio…'
              : isPaused
                ? 'Paused in sync'
                : 'Ready to play';

  const handlePrimaryToggle = () => {
    if (!isHost || !track || isSpotify) return;
    if (isPlayingOrScheduled) {
      onPause();
    } else if (isPaused) {
      onResume();
    } else {
      onPlay();
    }
  };

  const displayArt = artworkUrl || track?.thumbnailUrl || DEFAULT_ALBUM_ART;

  const externalSourceUrl =
    isSpotify && track.spotifyType && track.spotifyId
      ? buildSpotifyUrl(track.spotifyType, track.spotifyId)
      : isYoutube && track.youtubeVideoId
        ? buildYoutubeWatchUrl(track.youtubeVideoId)
        : null;

  return (
    <div
      className={`glass-panel rounded-3xl p-5 sm:p-6 space-y-5 transition-shadow duration-300 ${
        isPlayingOrScheduled ? 'glow-ring-playing' : ''
      }`}
    >
      {/* Unified active source header + artwork */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-5">
        <div className="relative shrink-0 mx-auto sm:mx-0">
          {isPlayingOrScheduled && (
            <div
              aria-hidden="true"
              className="absolute -inset-2 rounded-3xl bg-gradient-to-tr from-[#8B5CF6]/45 via-transparent to-[#38BDF8]/40 blur-xl animate-art-glow"
            />
          )}
          <div className="relative w-28 h-28 rounded-2xl overflow-hidden bg-[#0A0B12] border border-white/10 shadow-[0_14px_36px_-10px_rgba(0,0,0,0.8)]">
            <img
              src={displayArt}
              alt={track ? `${track.title} artwork` : 'PulseSync acoustic artwork'}
              referrerPolicy="no-referrer"
              className={`w-full h-full object-cover transition-transform duration-500 ${
                isPlayingOrScheduled ? 'scale-[1.03]' : 'scale-100'
              }`}
            />
          </div>
        </div>

        <div className="min-w-0 flex-1 text-center sm:text-left space-y-1.5">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-0.5 text-xs text-[#9AA3BA]">
            {track && sourceLabel && (
              <>
                <span className={`inline-flex items-center gap-1 font-medium uppercase tracking-wider ${sourceColorClass}`}>
                  {isSpotify ? (
                    <Disc3 className="w-3.5 h-3.5" />
                  ) : isYoutube ? (
                    <Youtube className="w-3.5 h-3.5" />
                  ) : (
                    <FolderOpen className="w-3.5 h-3.5" />
                  )}
                  {sourceLabel}
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span
              className={
                isPlayingOrScheduled && isLocalAudio
                  ? 'text-[#2DD4BF] font-medium'
                  : isPlayingOrScheduled && isYoutube
                    ? 'text-[#38BDF8] font-medium'
                    : ''
              }
            >
              {statusText}
            </span>
          </div>

          <h2 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-[#F5F7FF] truncate">
            {track ? track.title : 'Ready for music'}
          </h2>

          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-1 text-xs text-[#9AA3BA]">
            <span className="truncate">
              {track ? (
                <>
                  {track.artist ? `${track.artist} · ` : ''}
                  Hosted by {hostName || 'Host'}
                  {!isSpotify ? ` · Cmd #${playback.commandSeq}` : ''}
                </>
              ) : (
                `Hosted by ${hostName || 'Host'} · Choose Local Music, YouTube, or Spotify above`
              )}
            </span>
            {externalSourceUrl && (
              <a
                href={externalSourceUrl}
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1 hover:underline shrink-0 ${sourceColorClass}`}
              >
                <span>Open source</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>
      </div>

      {/* Spotify Embed mode: never display fake transport/progress/visualizer controls */}
      {isSpotify ? (
        <div className="pt-2 border-t border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-[#9AA3BA]">
            Use the official Spotify Embed player above to play, pause, and seek on this device.
          </p>
          <div className="flex items-center justify-center sm:justify-end gap-2 shrink-0">
            <button
              type="button"
              disabled={!isHost || trackCount < 2}
              onClick={onPrev}
              aria-label="Previous item in room queue"
              className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.05] border border-white/[0.08] inline-flex items-center gap-1.5 text-xs font-medium text-[#E2E8F0] hover:bg-white/[0.1] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            >
              <SkipBack className="w-4 h-4" />
              <span>Prev</span>
            </button>
            <button
              type="button"
              disabled={!isHost || trackCount < 2}
              onClick={onNext}
              aria-label="Next item in room queue"
              className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.05] border border-white/[0.08] inline-flex items-center gap-1.5 text-xs font-medium text-[#E2E8F0] hover:bg-white/[0.1] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            >
              <span>Next</span>
              <SkipForward className="w-4 h-4" />
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Live Web Audio AnalyserNode Visualizer (ambient fallback only when cross-origin YouTube) */}
          <div className="rounded-2xl bg-black/35 border border-white/[0.05] px-3 py-2">
            {track ? (
              <AudioVisualizer
                engine={engine}
                isPlaying={
                  isPlayingOrScheduled &&
                  (isYoutube || localStatus === 'playing' || localStatus === 'scheduled')
                }
                isYoutube={isYoutube}
                progressFraction={progressFraction}
              />
            ) : (
              <div className="h-14 flex items-center justify-center gap-2 text-xs text-[#64748B]">
                <Disc3 className="w-4 h-4 text-[#8B5CF6]/70" />
                <span>Live waveform reacts once local audio plays</span>
              </div>
            )}
          </div>

          {/* Seek / progress bar */}
          <div className="space-y-2">
            {track && isHost && durationSec > 0 && (
              <input
                type="range"
                min={0}
                max={Math.max(1, durationSec)}
                step={0.1}
                value={Math.min(durationSec, Math.max(0, displayPositionSec))}
                onChange={(e) => onSeek(Number(e.target.value))}
                aria-label="Seek track position"
                className="studio-slider w-full"
              />
            )}
            <div className="flex items-center justify-between text-xs font-mono text-[#9AA3BA] tabular-nums">
              <span>{formatTimeSec(displayPositionSec)}</span>
              <span>{formatTimeSec(durationSec)}</span>
            </div>
          </div>

          {/* Playback controls + Per-device volume */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
            <div className="flex items-center justify-center sm:justify-start gap-2">
              <button
                type="button"
                disabled={!isHost || trackCount < 2}
                onClick={onPrev}
                aria-label="Previous track"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.05] border border-white/[0.08] flex items-center justify-center text-[#E2E8F0] hover:bg-white/[0.1] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
              >
                <SkipBack className="w-4 h-4" />
              </button>

              <button
                type="button"
                disabled={!isHost || !track}
                onClick={() => onSeek(Math.max(0, displayPositionSec - 10))}
                aria-label="Seek backward 10 seconds"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.05] border border-white/[0.08] flex items-center justify-center text-[#E2E8F0] hover:bg-white/[0.1] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              <button
                type="button"
                disabled={!isHost || !track}
                onClick={handlePrimaryToggle}
                aria-label={isPlayingOrScheduled ? 'Pause for everyone' : 'Play for everyone'}
                className={`min-h-[52px] min-w-[116px] px-6 rounded-2xl inline-flex items-center justify-center gap-2 text-sm font-semibold transition-all duration-200 active:scale-[0.96] disabled:opacity-40 cursor-pointer disabled:cursor-default ${
                  isPlayingOrScheduled
                    ? 'bg-[#2DD4BF] text-[#050508] shadow-[0_0_24px_rgba(45,212,191,0.42)] hover:bg-[#5EEAD4]'
                    : 'btn-neon-primary'
                }`}
              >
                {isPlayingOrScheduled ? (
                  <Pause className="w-5 h-5 fill-current" />
                ) : (
                  <Play className="w-5 h-5 fill-current" />
                )}
                <span>{isPlayingOrScheduled ? 'Pause' : isPaused ? 'Resume' : 'Play'}</span>
              </button>

              <button
                type="button"
                disabled={!isHost || !track}
                onClick={() => {
                  const cap = durationSec > 0 ? durationSec : displayPositionSec + 10;
                  onSeek(Math.min(cap, displayPositionSec + 10));
                }}
                aria-label="Seek forward 10 seconds"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.05] border border-white/[0.08] flex items-center justify-center text-[#E2E8F0] hover:bg-white/[0.1] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
              >
                <RotateCw className="w-4 h-4" />
              </button>

              <button
                type="button"
                disabled={!isHost || trackCount < 2}
                onClick={onNext}
                aria-label="Next track"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.05] border border-white/[0.08] flex items-center justify-center text-[#E2E8F0] hover:bg-white/[0.1] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
              >
                <SkipForward className="w-4 h-4" />
              </button>
            </div>

            {/* Per-device volume control */}
            <div className="flex items-center gap-2.5 sm:w-44 shrink-0">
              <button
                type="button"
                onClick={() => onVolumeChange(volume > 0 ? 0 : 0.9)}
                aria-label={volume === 0 ? 'Unmute local volume' : 'Mute local volume'}
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-white/[0.06] flex items-center justify-center text-[#9AA3BA] hover:text-[#F5F7FF] transition-colors cursor-pointer"
              >
                {volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                aria-label="Local volume"
                className="studio-slider flex-1 min-w-0"
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
