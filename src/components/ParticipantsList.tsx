import { Smartphone } from 'lucide-react';
import type { ParticipantView } from '../../shared/protocol';
import { formatMs, formatSignedMs, syncQualityLabel, syncQualityTextClass } from '../lib/format';

interface ParticipantsListProps {
  participants: ParticipantView[];
  youParticipantId: string | null;
  currentTrackId: string | null;
  compact?: boolean;
}

export function ParticipantsList({
  participants,
  youParticipantId,
  currentTrackId,
  compact = false,
}: ParticipantsListProps) {
  const connectedCount = participants.filter((p) => p.connectionState === 'connected').length;
  const readyCount = participants.filter((p) => p.isReady && p.connectionState === 'connected').length;

  return (
    <div className="glass-panel rounded-3xl p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-white/[0.08]">
        <h3 className="text-base font-semibold text-[#F5F7FF]">Connected devices</h3>
        <p className="text-xs text-[#9AA3BA] tabular-nums">
          {connectedCount} online
          <span aria-hidden="true" className="mx-1.5">·</span>
          {readyCount} ready
        </p>
      </div>

      {participants.length === 0 ? (
        <p className="py-6 text-sm text-[#9AA3BA] text-center">
          No devices connected yet. Share the room code or QR code above.
        </p>
      ) : (
        <ul className="divide-y divide-white/[0.07]">
          {participants.map((p) => {
            const isYou = p.id === youParticipantId;
            const trackMatches = !currentTrackId || p.downloadTrackId === currentTrackId;
            const downloadLabel = !currentTrackId
              ? 'No track'
              : !trackMatches
                ? 'Not loaded'
                : p.downloadState === 'ready'
                  ? 'Loaded'
                  : p.downloadState === 'downloading'
                    ? `Loading ${p.downloadProgress}%`
                    : p.downloadState === 'error'
                      ? 'Load error'
                      : 'Waiting';

            const playbackLabel =
              p.playbackStatus === 'playing'
                ? 'Playing'
                : p.playbackStatus === 'scheduled'
                  ? 'Scheduled'
                  : p.playbackStatus === 'paused'
                    ? 'Paused'
                    : 'Idle';

            const connTextClass =
              p.connectionState === 'connected'
                ? 'text-[#2DD4BF]'
                : p.connectionState === 'reconnecting'
                  ? 'text-[#FBBF24]'
                  : 'text-[#FB7185]';

            const indicatorBg =
              p.connectionState === 'connected'
                ? 'bg-[#2DD4BF]'
                : p.connectionState === 'reconnecting'
                  ? 'bg-[#FBBF24]'
                  : 'bg-[#FB7185]';

            return (
              <li
                key={p.id}
                className={`py-3.5 flex flex-col gap-2 ${
                  compact ? '' : 'sm:flex-row sm:items-center justify-between'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="relative mt-0.5 w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.08] flex items-center justify-center shrink-0">
                    <Smartphone className="w-4 h-4 text-[#A78BFA]" />
                    <span
                      aria-hidden="true"
                      className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[#0E1019] ${indicatorBg}`}
                    />
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-[#F5F7FF] truncate">
                        {p.name}
                      </span>
                      <span className="text-xs text-[#9AA3BA] shrink-0">
                        {p.isHost && isYou ? 'Host · You' : p.isHost ? 'Host' : isYou ? 'You' : ''}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9AA3BA] mt-1">
                      <span className={connTextClass}>
                        {p.connectionState === 'connected'
                          ? 'Online'
                          : p.connectionState === 'reconnecting'
                            ? 'Reconnecting'
                            : 'Offline'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{downloadLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className={p.isReady ? 'text-[#2DD4BF] font-medium' : ''}>
                        {p.isReady ? 'Ready' : 'Not ready'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{playbackLabel}</span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-[#9AA3BA] pl-12 sm:pl-0 shrink-0">
                  <span>
                    Offset <strong className="text-[#F5F7FF] font-medium">{formatSignedMs(p.clockOffsetMs)}</strong>
                  </span>
                  <span>
                    RTT <strong className="text-[#F5F7FF] font-medium">{formatMs(p.rttMs)}</strong>
                  </span>
                  <span className={syncQualityTextClass(p.syncQuality)}>
                    {syncQualityLabel(p.syncQuality)}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
