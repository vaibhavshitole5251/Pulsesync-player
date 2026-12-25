import { RotateCcw } from 'lucide-react';
import { DEVICE_DELAY_MAX_MS, DEVICE_DELAY_MIN_MS } from '../../shared/protocol';
import { formatSignedMs } from '../lib/format';

interface DelaySliderProps {
  delayMs: number;
  onChange: (nextMs: number) => void;
}

export function DelaySlider({ delayMs, onChange }: DelaySliderProps) {
  return (
    <div className="rounded-2xl bg-[#12151A] border border-[#232830] p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-[#F1F3F5]">Device timing offset</h3>
          <p className="text-xs text-[#98A2B3] mt-1">
            Positive delay makes this phone play later. Saved for this browser.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono text-lg font-semibold text-[#FF6B35]">
            {formatSignedMs(delayMs)}
          </span>
          <button
            type="button"
            onClick={() => onChange(0)}
            disabled={delayMs === 0}
            aria-label="Reset device delay to 0 ms"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-[#181C23] border border-[#232830] text-[#98A2B3] hover:text-[#F1F3F5] disabled:opacity-40 transition-colors cursor-pointer disabled:cursor-default"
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
        <div className="flex items-center justify-between text-xs font-mono text-[#98A2B3] mt-2">
          <span>{DEVICE_DELAY_MIN_MS} ms (earlier)</span>
          <span>0 ms</span>
          <span>+{DEVICE_DELAY_MAX_MS} ms (later)</span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 mt-4">
        <button
          type="button"
          onClick={() => onChange(Math.max(DEVICE_DELAY_MIN_MS, delayMs - 10))}
          className="flex-1 min-h-[44px] rounded-xl bg-[#181C23] border border-[#232830] text-sm font-mono text-[#F1F3F5] hover:border-[#3A424F] transition-colors cursor-pointer"
        >
          -10 ms
        </button>
        <button
          type="button"
          onClick={() => onChange(Math.max(DEVICE_DELAY_MIN_MS, delayMs - 5))}
          className="flex-1 min-h-[44px] rounded-xl bg-[#181C23] border border-[#232830] text-sm font-mono text-[#F1F3F5] hover:border-[#3A424F] transition-colors cursor-pointer"
        >
          -5 ms
        </button>
        <button
          type="button"
          onClick={() => onChange(Math.min(DEVICE_DELAY_MAX_MS, delayMs + 5))}
          className="flex-1 min-h-[44px] rounded-xl bg-[#181C23] border border-[#232830] text-sm font-mono text-[#F1F3F5] hover:border-[#3A424F] transition-colors cursor-pointer"
        >
          +5 ms
        </button>
        <button
          type="button"
          onClick={() => onChange(Math.min(DEVICE_DELAY_MAX_MS, delayMs + 10))}
          className="flex-1 min-h-[44px] rounded-xl bg-[#181C23] border border-[#232830] text-sm font-mono text-[#F1F3F5] hover:border-[#3A424F] transition-colors cursor-pointer"
        >
          +10 ms
        </button>
      </div>
    </div>
  );
}
