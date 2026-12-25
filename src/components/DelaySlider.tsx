import { RotateCcw } from 'lucide-react';
import { DEVICE_DELAY_MAX_MS, DEVICE_DELAY_MIN_MS } from '../../shared/protocol';
import { formatSignedMs } from '../lib/format';

interface DelaySliderProps {
  delayMs: number;
  onChange: (nextMs: number) => void;
}

export function DelaySlider({ delayMs, onChange }: DelaySliderProps) {
  return (
    <div className="glass-panel rounded-3xl p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-[#F5F7FF]">Device timing offset</h3>
          <p className="text-xs text-[#9AA3BA] mt-1">
            Positive delay makes this phone play later. Saved locally on this browser.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono text-lg font-semibold bg-gradient-to-r from-[#C4B5FD] to-[#38BDF8] bg-clip-text text-transparent">
            {formatSignedMs(delayMs)}
          </span>
          <button
            type="button"
            onClick={() => onChange(0)}
            disabled={delayMs === 0}
            aria-label="Reset device delay to 0 ms"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-white/[0.04] border border-white/[0.09] text-[#9AA3BA] hover:text-[#F5F7FF] hover:border-white/[0.18] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="mt-5">
        <label htmlFor="device-delay-slider" className="sr-only">
          Manual device audio delay in milliseconds
        </label>
        <input
          id="device-delay-slider"
          type="range"
          min={DEVICE_DELAY_MIN_MS}
          max={DEVICE_DELAY_MAX_MS}
          step={5}
          value={delayMs}
          onChange={(e) => onChange(Number(e.target.value))}
          className="studio-slider w-full"
        />
        <div className="flex items-center justify-between text-[11px] font-mono text-[#9AA3BA] mt-2">
          <span>{DEVICE_DELAY_MIN_MS} ms (earlier)</span>
          <span>0 ms</span>
          <span>+{DEVICE_DELAY_MAX_MS} ms (later)</span>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-2 mt-4">
        {([
          [-10, '-10 ms'],
          [-5, '-5 ms'],
          [5, '+5 ms'],
          [10, '+10 ms'],
        ] as const).map(([delta, label]) => (
          <button
            key={delta}
            type="button"
            onClick={() =>
              onChange(Math.max(DEVICE_DELAY_MIN_MS, Math.min(DEVICE_DELAY_MAX_MS, delayMs + delta)))
            }
            className="min-h-[44px] rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs sm:text-sm font-mono text-[#F5F7FF] hover:border-[#8B5CF6]/55 hover:bg-[#8B5CF6]/10 transition-colors cursor-pointer"
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
