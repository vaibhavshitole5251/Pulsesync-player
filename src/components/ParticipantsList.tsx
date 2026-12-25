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
    <div className="rounded-2xl bg-[#12151A] border border-[#232830] p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-[#232830]">
        <h3 className="text-base font-semibold text-[#F1F3F5]">Devices in room</h3>
        <p className="text-xs text-[#98A2B3] tabular-nums">
          {connectedCount} connected
          <span aria-hidden="true" className="mx-1.5">·</span>
          {readyCount} ready
        </p>
      </div>

      {participants.length === 0 ? (
        <p className="py-6 text-sm text-[#98A2B3] text-center">
          No devices connected yet. Share the room code or QR code above.
        </p>
      ) : (
        <ul className="divide-y divide-[#232830]">
          {participants.map((p) => {
            const isYou = p.id === youParticipantId;
            const trackMatches = !currentTrackId || p.downloadTrackId === currentTrackId;
            const downloadLabel = !currentTrackId
              ? 'No track'
              : !trackMatches
                ? 'Not downloaded'
                : p.downloadState === 'ready'
                  ? 'Downloaded'
                  : p.downloadState === 'downloading'
                    ? `Downloading ${p.downloadProgress}%`
                    : p.downloadState === 'error'
                      ? 'Download error'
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
                ? 'text-[#2EC4A0]'
                : p.connectionState === 'reconnecting'
                  ? 'text-[#F0B429]'
                  : 'text-[#F05A5A]';

            return (
              <li
                key={p.id}
                className={`py-3.5 flex flex-col gap-2 ${
                  compact ? '' : 'sm:flex-row sm:items-center justify-between'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-[#F1F3F5] truncate">
                      {p.name}
                    </span>
                    <span className="text-xs text-[#98A2B3] shrink-0">
                      {p.isHost ? 'Host' : isYou ? 'You' : ''}
                      {p.isHost && isYou ? ' · You' : ''}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#98A2B3] mt-1">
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
                    <span className={p.isReady ? 'text-[#2EC4A0] font-medium' : ''}>
                      {p.isReady ? 'Ready' : 'Not ready'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{playbackLabel}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-[#98A2B3] shrink-0">
                  <span>
                    Offset <strong className="text-[#F1F3F5] font-medium">{formatSignedMs(p.clockOffsetMs)}</strong>
                  </span>
                  <span>
                    RTT <strong className="text-[#F1F3F5] font-medium">{formatMs(p.rttMs)}</strong>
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
