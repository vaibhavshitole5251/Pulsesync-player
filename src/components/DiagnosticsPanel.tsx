import { Activity, Bell, RefreshCw, ShieldAlert } from 'lucide-react';
import type { AudioDiagnostics } from '../lib/audioEngine';
import type { SyncTelemetry } from '../lib/wsClient';
import {
  formatMs,
  formatSignedMs,
  syncQualityLabel,
  syncQualityTextClass,
} from '../lib/format';

interface DiagnosticsPanelProps {
  isHost: boolean;
  telemetry: SyncTelemetry;
  audioDiag: AudioDiagnostics;
  onSyncNow: () => void;
  onScheduleBeep: () => void;
  onUnlockAudio: () => void;
  beepCountdownMs: number | null;
  onToggleWakeLock: () => void;
}

export function DiagnosticsPanel({
  isHost,
  telemetry,
  audioDiag,
  onSyncNow,
  onScheduleBeep,
  onUnlockAudio,
  beepCountdownMs,
  onToggleWakeLock,
}: DiagnosticsPanelProps) {
  const est = telemetry.estimate;
  const maxRtt = Math.max(
    40,
    ...telemetry.recentSamples.map((s) => s.rttMs)
  );

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-[#12151A] border border-[#232830] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#232830]">
          <div>
            <h3 className="text-base font-semibold text-[#F1F3F5]">Clock synchronization</h3>
            <p className="text-xs text-[#98A2B3] mt-0.5">
              NTP-style offset from monotonic browser timestamps — ignores wall-clock drift.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onSyncNow}
              disabled={telemetry.isBursting}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#181C23] border border-[#232830] text-sm font-medium text-[#F1F3F5] hover:border-[#3A424F] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${telemetry.isBursting ? 'animate-spin' : ''}`} />
              <span>{telemetry.isBursting ? 'Sampling…' : 'Sync now'}</span>
            </button>

            {isHost && (
              <button
                type="button"
                onClick={onScheduleBeep}
                className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#FF6B35] text-sm font-semibold text-[#0B0D10] hover:bg-[#FF8052] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                <span>
                  {beepCountdownMs !== null && beepCountdownMs > 30
                    ? `Beep in ${(beepCountdownMs / 1000).toFixed(1)}s`
                    : 'Schedule sync beep'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Metrics grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-5 border-b border-[#232830]">
          <div>
            <p className="text-xs text-[#98A2B3]">Clock offset</p>
            <p className="font-mono text-xl font-semibold text-[#F1F3F5] mt-1">
              {est ? formatSignedMs(est.offsetMs, 1) : '—'}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#98A2B3]">Round-trip (RTT)</p>
            <p className="font-mono text-xl font-semibold text-[#F1F3F5] mt-1">
              {est ? formatMs(est.rttMs, 1) : '—'}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#98A2B3]">Jitter (MAD)</p>
            <p className="font-mono text-xl font-semibold text-[#F1F3F5] mt-1">
              {est ? formatMs(est.jitterMs, 1) : '—'}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#98A2B3]">Quality</p>
            <p
              className={`font-display text-xl font-semibold mt-1 ${
                est ? syncQualityTextClass(est.quality) : 'text-[#98A2B3]'
              }`}
            >
              {est ? syncQualityLabel(est.quality) : 'Measuring'}
            </p>
          </div>
        </div>

        {/* RTT sample sparkline */}
        <div className="pt-4">
          <div className="flex items-center justify-between text-xs text-[#98A2B3] mb-2">
            <span>Recent ping samples ({telemetry.recentSamples.length})</span>
            <span className="font-mono">
              {est ? `Using best ${est.usedSampleCount}/${est.sampleCount}` : 'Collecting…'}
            </span>
          </div>
          <div className="h-14 flex items-end gap-1.5 rounded-lg bg-[#0E1115] p-2">
            {telemetry.recentSamples.length === 0 ? (
              <span className="text-xs text-[#667085] m-auto">Waiting for WebSocket pings…</span>
            ) : (
              telemetry.recentSamples.map((s) => {
                const heightPct = Math.max(12, Math.min(100, (s.rttMs / maxRtt) * 100));
                const isLow = est ? s.rttMs <= est.rttMs * 1.25 : true;
                return (
                  <div
                    key={s.seq}
                    title={`RTT ${s.rttMs.toFixed(1)} ms · Offset ${s.offsetMs.toFixed(1)} ms`}
                    className={`flex-1 rounded-sm ${isLow ? 'bg-[#2EC4A0]' : 'bg-[#3A424F]'}`}
                    style={{ height: `${heightPct}%` }}
                  />
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Audio Engine & Drift Diagnostics */}
      <div className="rounded-2xl bg-[#12151A] border border-[#232830] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#232830]">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#FF6B35]" />
            <h3 className="text-base font-semibold text-[#F1F3F5]">Web Audio & drift engine</h3>
          </div>

          <div className="flex items-center gap-2">
            {audioDiag.contextState !== 'running' && (
              <button
                type="button"
                onClick={onUnlockAudio}
                className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#2EC4A0] text-[#0B0D10] text-xs font-semibold cursor-pointer"
              >
                Enable audio
              </button>
            )}
            {audioDiag.wakeLockSupported && (
              <button
                type="button"
                onClick={onToggleWakeLock}
                className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#181C23] border border-[#232830] text-xs font-medium text-[#F1F3F5] hover:border-[#3A424F] cursor-pointer"
              >
                {audioDiag.wakeLockActive ? 'Release wake lock' : 'Keep screen awake'}
              </button>
            )}
          </div>
        </div>

        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-y-4 gap-x-6 pt-4 text-sm">
          <div>
            <dt className="text-xs text-[#98A2B3]">AudioContext</dt>
            <dd className="font-mono text-[#F1F3F5] mt-0.5 capitalize">
              {audioDiag.contextState}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#98A2B3]">Measured drift</dt>
            <dd className="font-mono text-[#F1F3F5] mt-0.5">
              {formatSignedMs(audioDiag.lastDriftMs, 1)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#98A2B3]">Playback rate</dt>
            <dd className="font-mono text-[#F1F3F5] mt-0.5">
              {audioDiag.currentPlaybackRate.toFixed(4)}×
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#98A2B3]">Base / Output latency</dt>
            <dd className="font-mono text-[#F1F3F5] mt-0.5">
              {formatMs(audioDiag.baseLatencyMs, 1)} / {formatMs(audioDiag.outputLatencyMs, 1)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#98A2B3]">Decoded RAM estimate</dt>
            <dd className="font-mono text-[#F1F3F5] mt-0.5">
              {audioDiag.decodedApproxMemoryMb !== null
                ? `${audioDiag.decodedApproxMemoryMb.toFixed(1)} MB`
                : 'None loaded'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#98A2B3]">Drift reschedules</dt>
            <dd className="font-mono text-[#F1F3F5] mt-0.5">
              {audioDiag.rescheduleCount} · {audioDiag.lastCorrectionMode}
            </dd>
          </div>
        </dl>
      </div>

      {/* Honest technical limitations note */}
      <div className="rounded-2xl bg-[#12151A] border border-[#232830] p-5 flex items-start gap-3">
        <ShieldAlert className="w-5 h-5 text-[#F0B429] shrink-0 mt-0.5" />
        <div className="text-xs text-[#98A2B3] leading-relaxed space-y-1.5">
          <p className="text-[#F1F3F5] font-medium">Real-world sync accuracy & browser limits</p>
          <p>
            Sub-50 ms alignment is a measured target on shared Wi-Fi with active screens and built-in
            speakers — not a guarantee on every phone. Browser{' '}
            <code className="font-mono text-[#F1F3F5]">outputLatency</code> is diagnostic only and
            can be inaccurate on mobile DSPs or Bluetooth earbuds.
          </p>
          <p>
            Place phones side by side, tap <strong className="text-[#F1F3F5]">Schedule sync beep</strong>,
            record both beeps on a third device or audio editor, and dial in any constant hardware
            offset using the device timing slider.
          </p>
        </div>
      </div>
    </div>
  );
}
