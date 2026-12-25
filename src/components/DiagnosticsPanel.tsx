import { Activity, Bell, RefreshCw, ShieldAlert, Smartphone } from 'lucide-react';
import { getWebCaptureCapability } from '../../shared/nativeAudioCaptureBridge';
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
  const maxRtt = Math.max(40, ...telemetry.recentSamples.map((s) => s.rttMs));
  const captureCapability = getWebCaptureCapability();

  return (
    <div className="space-y-5">
      <div className="glass-panel rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
          <div>
            <h3 className="text-lg font-semibold text-[#F5F7FF]">Clock synchronization</h3>
            <p className="text-xs text-[#9AA3BA] mt-0.5">
              NTP-style offset from monotonic browser timestamps — ignores wall-clock drift.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onSyncNow}
              disabled={telemetry.isBursting}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/[0.05] border border-white/[0.1] text-sm font-medium text-[#F5F7FF] hover:border-[#38BDF8]/50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${telemetry.isBursting ? 'animate-spin' : ''}`} />
              <span>{telemetry.isBursting ? 'Sampling…' : 'Sync now'}</span>
            </button>

            {isHost && (
              <button
                type="button"
                onClick={onScheduleBeep}
                className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl btn-neon-primary text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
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

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-5 border-b border-white/[0.08]">
          <div>
            <p className="text-xs text-[#9AA3BA]">Clock offset</p>
            <p className="font-mono text-xl font-semibold text-[#F5F7FF] mt-1">
              {est ? formatSignedMs(est.offsetMs, 1) : '—'}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#9AA3BA]">Round-trip (RTT)</p>
            <p className="font-mono text-xl font-semibold text-[#F5F7FF] mt-1">
              {est ? formatMs(est.rttMs, 1) : '—'}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#9AA3BA]">Jitter (MAD)</p>
            <p className="font-mono text-xl font-semibold text-[#F5F7FF] mt-1">
              {est ? formatMs(est.jitterMs, 1) : '—'}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#9AA3BA]">Quality</p>
            <p
              className={`font-display text-xl font-semibold mt-1 ${
                est ? syncQualityTextClass(est.quality) : 'text-[#9AA3BA]'
              }`}
            >
              {est ? syncQualityLabel(est.quality) : 'Measuring'}
            </p>
          </div>
        </div>

        <div className="pt-4">
          <div className="flex items-center justify-between text-xs text-[#9AA3BA] mb-2">
            <span>Recent ping samples ({telemetry.recentSamples.length})</span>
            <span className="font-mono">
              {est ? `Using best ${est.usedSampleCount}/${est.sampleCount}` : 'Collecting…'}
            </span>
          </div>
          <div className="h-14 flex items-end gap-1.5 rounded-2xl bg-black/40 border border-white/[0.06] p-2.5">
            {telemetry.recentSamples.length === 0 ? (
              <span className="text-xs text-[#6B7280] m-auto">Waiting for WebSocket pings…</span>
            ) : (
              telemetry.recentSamples.map((s) => {
                const heightPct = Math.max(12, Math.min(100, (s.rttMs / maxRtt) * 100));
                const isLow = est ? s.rttMs <= est.rttMs * 1.25 : true;
                return (
                  <div
                    key={s.seq}
                    title={`RTT ${s.rttMs.toFixed(1)} ms · Offset ${s.offsetMs.toFixed(1)} ms`}
                    className={`flex-1 rounded-sm ${
                      isLow
                        ? 'bg-gradient-to-t from-[#8B5CF6] to-[#38BDF8]'
                        : 'bg-white/[0.18]'
                    }`}
                    style={{ height: `${heightPct}%` }}
                  />
                );
              })
            )}
          </div>
        </div>
      </div>

      <div className="glass-panel rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <Activity className="w-4 h-4 text-[#38BDF8]" />
            <h3 className="text-base font-semibold text-[#F5F7FF]">Web Audio & drift engine</h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {audioDiag.contextState !== 'running' && (
              <button
                type="button"
                onClick={onUnlockAudio}
                className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#2DD4BF] text-[#050508] text-xs font-semibold cursor-pointer"
              >
                Enable audio
              </button>
            )}
            {audioDiag.wakeLockSupported && (
              <button
                type="button"
                onClick={onToggleWakeLock}
                className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-white/[0.05] border border-white/[0.1] text-xs font-medium text-[#F5F7FF] hover:border-[#8B5CF6]/50 cursor-pointer"
              >
                {audioDiag.wakeLockActive ? 'Release wake lock' : 'Keep screen awake'}
              </button>
            )}
          </div>
        </div>

        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-y-4 gap-x-6 pt-4 text-sm">
          <div>
            <dt className="text-xs text-[#9AA3BA]">AudioContext</dt>
            <dd className="font-mono text-[#F5F7FF] mt-0.5 capitalize">
              {audioDiag.contextState}
              {audioDiag.blockedByAutoplay ? ' · needs tap' : ''}
              {audioDiag.waitingForClockSync ? ' · syncing clock' : ''}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#9AA3BA]">Measured drift</dt>
            <dd className="font-mono text-[#F5F7FF] mt-0.5">
              {formatSignedMs(audioDiag.lastDriftMs, 1)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#9AA3BA]">Playback rate</dt>
            <dd className="font-mono text-[#F5F7FF] mt-0.5">
              {audioDiag.currentPlaybackRate.toFixed(4)}×
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#9AA3BA]">Base / Output latency</dt>
            <dd className="font-mono text-[#F5F7FF] mt-0.5">
              {formatMs(audioDiag.baseLatencyMs, 1)} / {formatMs(audioDiag.outputLatencyMs, 1)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#9AA3BA]">Decoded RAM estimate</dt>
            <dd className="font-mono text-[#F5F7FF] mt-0.5">
              {audioDiag.decodedApproxMemoryMb !== null
                ? `${audioDiag.decodedApproxMemoryMb.toFixed(1)} MB`
                : 'None loaded'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#9AA3BA]">Drift reschedules</dt>
            <dd className="font-mono text-[#F5F7FF] mt-0.5">
              {audioDiag.rescheduleCount} · {audioDiag.lastCorrectionMode}
            </dd>
          </div>
        </dl>
      </div>

      {/* Honest architectural status for Android system audio capture */}
      <div className="glass-panel rounded-3xl p-5 sm:p-6 flex items-start gap-3.5">
        <div className="w-10 h-10 rounded-2xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 flex items-center justify-center text-[#C4B5FD] shrink-0 mt-0.5">
          <Smartphone className="w-5 h-5" />
        </div>
        <div className="text-xs text-[#9AA3BA] leading-relaxed space-y-2 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-[#F5F7FF] font-semibold">
              Android System Audio Capture (Future Native Phase)
            </p>
            <span className="font-mono text-[11px] text-[#C4B5FD]">
              {captureCapability.supported ? 'Native adapter active' : 'Web sandbox: unavailable'}
            </span>
          </div>
          <p>{captureCapability.reason}</p>
          <p className="text-[#CBD5E1]">
            For the future Android companion app, the bridge contract lives in{' '}
            <code className="font-mono text-[#38BDF8]">shared/nativeAudioCaptureBridge.ts</code>{' '}
            and expects Android 10+ <code className="font-mono text-[#F5F7FF]">AudioPlaybackCapture</code>{' '}
            with explicit user <code className="font-mono text-[#F5F7FF]">MediaProjection</code> consent
            and source-app DRM compliance. No simulated capture button is shown in the web player.
          </p>
        </div>
      </div>

      <div className="glass-panel-soft rounded-3xl p-5 flex items-start gap-3.5">
        <ShieldAlert className="w-5 h-5 text-[#FBBF24] shrink-0 mt-0.5" />
        <div className="text-xs text-[#9AA3BA] leading-relaxed space-y-1.5">
          <p className="text-[#F5F7FF] font-semibold">Real-world sync accuracy & browser limits</p>
          <p>
            Tight alignment works best on shared Wi-Fi with screens awake and built-in phone speakers.
            Mobile DSPs, battery savers, and Bluetooth earbuds add hardware latency that browsers cannot
            always read from <code className="font-mono text-[#F5F7FF]">outputLatency</code>.
          </p>
          <p>
            Place phones side by side, tap <strong className="text-[#F5F7FF]">Schedule sync beep</strong>,
            and adjust each phone&apos;s <strong className="text-[#F5F7FF]">Device timing offset</strong>{' '}
            slider to cancel out constant speaker lag.
          </p>
        </div>
      </div>
    </div>
  );
}
