import { useMemo } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { PlaybackState, PlaybackStatus, TrackMeta } from '../../shared/protocol';
import { formatTimeSec } from '../lib/format';

interface PlaybackControlsProps {
  isHost: boolean;
  track: TrackMeta | null;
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

export function PlaybackControls({
  isHost,
  track,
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
  const effectiveDuration = Math.max(durationSec, track?.durationSec ?? 0, 1);
  const clampedPos = Math.min(effectiveDuration, Math.max(0, positionSec));
  const progressPct = Math.min(100, Math.max(0, (clampedPos / effectiveDuration) * 100));

  const isPlayingOrScheduled = playback.status === 'playing' || playback.status === 'scheduled';

  // Deterministic subtle waveform bar heights from track ID
  const waveBars = useMemo(() => {
    const seedStr = track?.id || 'pulsesync';
    let seed = 0;
    for (let i = 0; i < seedStr.length; i++) {
      seed = (seed * 31 + seedStr.charCodeAt(i)) >>> 0;
    }
    return Array.from({ length: 42 }, (_, idx) => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const base = 24 + (seed % 64);
      const envelope = 0.72 + 0.28 * Math.sin((idx / 41) * Math.PI);
      return Math.round(base * envelope);
    });
  }, [track?.id]);

  const statusText =
    countdownMs !== null && countdownMs > 30
      ? `Starting in ${(countdownMs / 1000).toFixed(1)}s`
      : playback.status === 'playing'
        ? localStatus === 'playing'
          ? 'Playing in sync'
          : 'Playing in room'
        : playback.status === 'paused'
          ? 'Paused'
          : 'Stopped';

  return (
    <div className="rounded-2xl bg-[#12151A] border border-[#232830] p-5 sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs text-[#98A2B3]">
            {track ? `${track.format.toUpperCase()} · ${statusText}` : 'No track selected'}
          </p>
          <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#F1F3F5] mt-1 truncate">
            {track ? track.title : 'Ready for music'}
          </h2>
          {track && (
            <p className="text-xs text-[#98A2B3] mt-1 truncate">
              {track.originalName}
              {playback.commandSeq > 0 ? ` · Seq #${playback.commandSeq}` : ''}
            </p>
          )}
        </div>
      </div>

      {/* Waveform progress display (interactive seek for Host) */}
      <div className="mt-6">
        <div
          className="h-16 flex items-end gap-[3px] w-full overflow-hidden rounded-lg px-0.5"
          aria-hidden="true"
        >
          {waveBars.map((height, idx) => {
            const barPct = (idx / (waveBars.length - 1)) * 100;
            const active = barPct <= progressPct;
            return (
              <div
                key={idx}
                className={`flex-1 rounded-sm transition-colors duration-150 ${
                  active ? 'bg-[#FF6B35]' : 'bg-[#232830]'
                }`}
                style={{ height: `${height}%` }}
              />
            );
          })}
        </div>

        <div className="mt-3">
          {isHost && track ? (
            <input
              type="range"
              aria-label="Seek track position"
              min={0}
              max={effectiveDuration}
              step={0.1}
              value={clampedPos}
              onChange={(e) => onSeek(Number(e.target.value))}
              className="studio-slider w-full"
            />
          ) : (
            <div className="h-1.5 w-full rounded-full bg-[#232830] overflow-hidden">
              <div
                className="h-full bg-[#FF6B35] transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}

          <div className="flex items-center justify-between font-mono text-xs text-[#98A2B3] mt-2">
            <span>{formatTimeSec(clampedPos)}</span>
            <span>{formatTimeSec(track?.durationSec ?? durationSec)}</span>
          </div>
        </div>
      </div>

      {/* Transport controls for Host */}
      {isHost ? (
        <div className="mt-5 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center justify-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={onPrev}
              disabled={trackCount < 2}
              aria-label="Previous track"
              className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-xl bg-[#181C23] border border-[#232830] text-[#F1F3F5] hover:border-[#3A424F] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            >
              <SkipBack className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => onSeek(Math.max(0, clampedPos - 10))}
              disabled={!track}
              aria-label="Seek backward 10 seconds"
              className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-xl bg-[#181C23] border border-[#232830] text-[#F1F3F5] hover:border-[#3A424F] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (!track) return;
                if (isPlayingOrScheduled) {
                  onPause();
                } else if (playback.status === 'paused') {
                  onResume();
                } else {
                  onPlay();
                }
              }}
              disabled={!track || !canPlayLocal}
              aria-label={
                isPlayingOrScheduled
                  ? 'Pause for everyone'
                  : playback.status === 'paused'
                    ? 'Resume for everyone'
                    : 'Play for everyone'
              }
              className="min-h-[56px] px-7 inline-flex items-center justify-center gap-2.5 rounded-2xl bg-[#FF6B35] text-[#0B0D10] font-semibold text-base hover:bg-[#FF8052] active:scale-[0.98] disabled:opacity-40 transition-all cursor-pointer disabled:cursor-default whitespace-nowrap shrink-0"
            >
              {isPlayingOrScheduled ? (
                <>
                  <Pause className="w-5 h-5 fill-current" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="w-5 h-5 fill-current" />
                  <span>{playback.status === 'paused' ? 'Resume' : 'Play'}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => onSeek(Math.min(effectiveDuration, clampedPos + 10))}
              disabled={!track}
              aria-label="Seek forward 10 seconds"
              className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-xl bg-[#181C23] border border-[#232830] text-[#F1F3F5] hover:border-[#3A424F] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            >
              <RotateCw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onNext}
              disabled={trackCount < 2}
              aria-label="Next track"
              className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-xl bg-[#181C23] border border-[#232830] text-[#F1F3F5] hover:border-[#3A424F] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            >
              <SkipForward className="w-5 h-5" />
            </button>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-44 shrink-0">
            <button
              type="button"
              onClick={() => onVolumeChange(volume > 0 ? 0 : 0.9)}
              aria-label={volume > 0 ? 'Mute local volume' : 'Unmute local volume'}
              className="min-h-[44px] min-w-[44px] shrink-0 inline-flex items-center justify-center rounded-xl text-[#98A2B3] hover:text-[#F1F3F5] cursor-pointer"
            >
              {volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              type="range"
              aria-label="Local volume"
              min={0}
              max={1}
              step={0.02}
              value={volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              className="studio-slider flex-1 min-w-0"
            />
          </div>
        </div>
      ) : (
        <div className="mt-5 flex items-center justify-between gap-4 pt-4 border-t border-[#232830]">
          <p className="text-xs text-[#98A2B3]">
            Host controls play, pause, seek, and track skips for the room.
          </p>
          <div className="flex items-center gap-2 w-36 shrink-0">
            <button
              type="button"
              onClick={() => onVolumeChange(volume > 0 ? 0 : 0.9)}
              aria-label={volume > 0 ? 'Mute local volume' : 'Unmute local volume'}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[#98A2B3] hover:text-[#F1F3F5] cursor-pointer"
            >
              {volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              type="range"
              aria-label="Local volume"
              min={0}
              max={1}
              step={0.02}
              value={volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              className="studio-slider flex-1"
            />
          </div>
        </div>
      )}
    </div>
  );
}
