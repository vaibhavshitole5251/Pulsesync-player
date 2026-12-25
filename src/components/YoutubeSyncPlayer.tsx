import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Volume2 } from 'lucide-react';
import type { PlaybackState, PlaybackStatus } from '../../shared/protocol';
import {
  clientTimeToServerTime,
  getExpectedPlaybackOffsetSec,
  serverTimeToClientTime,
} from '../../shared/syncMath';
import { formatSignedMs } from '../lib/format';

interface YoutubePlayerInstance {
  destroy: () => void;
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  setVolume: (volume: number) => void;
  unMute: () => void;
  loadVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  cueVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  getPlayerState: () => number;
}

interface YoutubeWindow extends Window {
  YT?: {
    Player: new (
      el: HTMLElement | string,
      options: {
        width?: string | number;
        height?: string | number;
        videoId: string;
        playerVars?: Record<string, string | number>;
        events?: {
          onReady?: () => void;
          onStateChange?: (e: { data: number }) => void;
          onError?: (e: { data: number }) => void;
        };
      }
    ) => YoutubePlayerInstance;
    PlayerState?: {
      PLAYING: number;
      PAUSED: number;
      ENDED: number;
      BUFFERING: number;
    };
  };
  onYouTubeIframeAPIReady?: () => void;
}

let ytApiPromise: Promise<void> | null = null;

function loadYoutubeIframeApi(): Promise<void> {
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve, reject) => {
    const w = window as YoutubeWindow;
    if (w.YT?.Player) {
      resolve();
      return;
    }

    const prevCallback = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => {
      prevCallback?.();
      resolve();
    };

    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        ytApiPromise = null;
        reject(new Error('Failed to load YouTube IFrame API'));
      };
      document.head.appendChild(script);
    }
  });
  return ytApiPromise;
}

interface YoutubeSyncPlayerProps {
  videoId: string;
  playback: PlaybackState;
  clockOffsetMs: number;
  deviceDelayMs: number;
  volume: number;
  onStatusChange?: (status: PlaybackStatus, driftMs: number | null) => void;
  onTimeUpdate?: (positionSec: number, durationSec: number) => void;
}

const YT_DRIFT_RESEEK_MS = 450;

export function YoutubeSyncPlayer({
  videoId,
  playback,
  clockOffsetMs,
  deviceDelayMs,
  volume,
  onStatusChange,
  onTimeUpdate,
}: YoutubeSyncPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YoutubePlayerInstance | null>(null);
  const mountedVideoIdRef = useRef<string | null>(null);
  const scheduledTimerRef = useRef<number | null>(null);
  const playbackRef = useRef<PlaybackState>(playback);
  const offsetRef = useRef(clockOffsetMs);
  const delayRef = useRef(deviceDelayMs);
  const statusCbRef = useRef(onStatusChange);
  const timeCbRef = useRef(onTimeUpdate);

  const [playerReady, setPlayerReady] = useState(false);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [measuredDriftMs, setMeasuredDriftMs] = useState<number | null>(null);
  const [needsTapHint, setNeedsTapHint] = useState(false);

  playbackRef.current = playback;
  offsetRef.current = clockOffsetMs;
  delayRef.current = deviceDelayMs;
  statusCbRef.current = onStatusChange;
  timeCbRef.current = onTimeUpdate;

  const clearScheduledTimer = () => {
    if (scheduledTimerRef.current !== null) {
      window.clearTimeout(scheduledTimerRef.current);
      scheduledTimerRef.current = null;
    }
  };

  const applyCommand = (player: YoutubePlayerInstance, pb: PlaybackState) => {
    clearScheduledTimer();
    const nowClient = performance.now();

    if (pb.status === 'stopped') {
      try {
        player.pauseVideo();
        player.seekTo(0, true);
      } catch {
        // Ignore transient player state error
      }
      setNeedsTapHint(false);
      setMeasuredDriftMs(null);
      statusCbRef.current?.('stopped', null);
      return;
    }

    if (pb.status === 'paused') {
      try {
        player.pauseVideo();
        const cur = player.getCurrentTime();
        if (Math.abs(cur - pb.anchorOffsetSec) > 0.5) {
          player.seekTo(pb.anchorOffsetSec, true);
        }
      } catch {
        // Ignore
      }
      setNeedsTapHint(false);
      setMeasuredDriftMs(0);
      statusCbRef.current?.('paused', 0);
      return;
    }

    const targetClientMs =
      serverTimeToClientTime(pb.anchorServerMs, offsetRef.current) + delayRef.current;
    const waitMs = targetClientMs - nowClient;

    const startNow = () => {
      const effectiveServerNow = clientTimeToServerTime(
        performance.now() - delayRef.current,
        offsetRef.current
      );
      const targetSec = getExpectedPlaybackOffsetSec(pb, effectiveServerNow);
      try {
        player.unMute();
        player.seekTo(targetSec, true);
        player.playVideo();
        setNeedsTapHint(false);
        statusCbRef.current?.('playing', null);
      } catch {
        setNeedsTapHint(true);
      }
    };

    if (waitMs > 40) {
      try {
        player.pauseVideo();
        player.seekTo(pb.anchorOffsetSec, true);
      } catch {
        // Ignore
      }
      statusCbRef.current?.('scheduled', null);
      scheduledTimerRef.current = window.setTimeout(startNow, waitMs);
    } else {
      startNow();
    }
  };

  useEffect(() => {
    let cancelled = false;
    setPlayerError(null);
    setPlayerReady(false);

    loadYoutubeIframeApi()
      .then(() => {
        if (cancelled || !containerRef.current) return;
        const w = window as YoutubeWindow;
        if (!w.YT?.Player) return;

        if (playerRef.current) {
          try {
            playerRef.current.destroy();
          } catch {
            // Ignore
          }
          playerRef.current = null;
        }

        const mountEl = document.createElement('div');
        mountEl.className = 'w-full h-full';
        containerRef.current.innerHTML = '';
        containerRef.current.appendChild(mountEl);

        mountedVideoIdRef.current = videoId;
        const player = new w.YT.Player(mountEl, {
          width: '100%',
          height: '100%',
          videoId,
          playerVars: {
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            controls: 1,
            enablejsapi: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              if (cancelled) return;
              playerRef.current = player;
              try {
                player.setVolume(Math.round(volume * 100));
              } catch {
                // Ignore
              }
              setPlayerReady(true);
              applyCommand(player, playbackRef.current);
            },
            onStateChange: (e) => {
              if (cancelled) return;
              const YT = (window as YoutubeWindow).YT?.PlayerState;
              if (!YT) return;
              if (e.data === YT.PLAYING) {
                setNeedsTapHint(false);
                statusCbRef.current?.('playing', measuredDriftMs);
              } else if (e.data === YT.PAUSED) {
                if (playbackRef.current.status === 'playing') {
                  setNeedsTapHint(true);
                } else {
                  statusCbRef.current?.('paused', null);
                }
              } else if (e.data === YT.ENDED) {
                statusCbRef.current?.('stopped', null);
              }
            },
            onError: (e) => {
              if (cancelled) return;
              if (e.data === 101 || e.data === 150) {
                setPlayerError(
                  'This video owner disabled embedding on external websites. Try another YouTube link.'
                );
              } else if (e.data === 100) {
                setPlayerError('This YouTube video was not found or is private.');
              } else {
                setPlayerError('Could not play this YouTube video.');
              }
            },
          },
        });

        playerRef.current = player;
      })
      .catch(() => {
        if (!cancelled) {
          setPlayerError('Unable to load the YouTube player. Check your internet connection.');
        }
      });

    return () => {
      cancelled = true;
      clearScheduledTimer();
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // Ignore
        }
        playerRef.current = null;
      }
      mountedVideoIdRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId]);

  useEffect(() => {
    if (!playerReady || !playerRef.current || mountedVideoIdRef.current !== videoId) return;
    applyCommand(playerRef.current, playback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    playerReady,
    videoId,
    playback.commandSeq,
    playback.status,
    playback.anchorServerMs,
    playback.anchorOffsetSec,
    deviceDelayMs,
  ]);

  useEffect(() => {
    if (!playerReady || !playerRef.current) return;
    try {
      playerRef.current.setVolume(Math.round(volume * 100));
    } catch {
      // Ignore
    }
  }, [playerReady, volume]);

  useEffect(() => {
    if (!playerReady) return;
    let tickCount = 0;

    const id = window.setInterval(() => {
      const player = playerRef.current;
      if (!player) return;
      tickCount += 1;

      try {
        const curSec = player.getCurrentTime() || 0;
        const durSec = player.getDuration() || 0;
        timeCbRef.current?.(curSec, durSec);

        if (tickCount % 5 === 0 && playbackRef.current.status === 'playing') {
          const effectiveServerNow = clientTimeToServerTime(
            performance.now() - delayRef.current,
            offsetRef.current
          );
          const expectedSec = getExpectedPlaybackOffsetSec(
            playbackRef.current,
            effectiveServerNow
          );
          const driftMs = (curSec - expectedSec) * 1000;
          setMeasuredDriftMs(Math.round(driftMs));
          statusCbRef.current?.('playing', Math.round(driftMs));

          if (Math.abs(driftMs) > YT_DRIFT_RESEEK_MS && expectedSec >= 0) {
            player.seekTo(expectedSec, true);
          }
        }
      } catch {
        // Ignore transient iframe read errors
      }
    }, 500);

    return () => window.clearInterval(id);
  }, [playerReady]);

  return (
    <div className="glass-panel rounded-3xl overflow-hidden">
      <div className="relative w-full aspect-video bg-[#050508]">
        <div
          ref={containerRef}
          className="absolute inset-0 w-full h-full [&_iframe]:block [&_iframe]:w-full [&_iframe]:h-full [&_iframe]:border-0"
        />

        {!playerReady && !playerError && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#050508] text-sm text-[#9AA3BA]">
            Loading YouTube player…
          </div>
        )}

        {playerError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#050508] p-6 text-center gap-2">
            <AlertCircle className="w-6 h-6 text-[#FB7185]" />
            <p className="text-sm font-medium text-[#FECDD3] max-w-sm">{playerError}</p>
          </div>
        )}
      </div>

      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#9AA3BA] border-t border-white/[0.08]">
        <div className="flex items-center gap-2">
          <Volume2 className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
          <span>
            Synced commands · independent YouTube players (~100–500 ms typical; ads or buffering may shift devices)
          </span>
        </div>
        <span className="font-mono text-[#F5F7FF] shrink-0">
          Est. drift {formatSignedMs(measuredDriftMs)}
        </span>
      </div>

      {needsTapHint && (
        <div className="px-4 py-2.5 bg-[#FBBF24]/12 border-t border-[#FBBF24]/30 text-xs text-[#FDE68A]">
          Tap Play inside the YouTube video once if your phone blocked autoplay.
        </div>
      )}
    </div>
  );
}
