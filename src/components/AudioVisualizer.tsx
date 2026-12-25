import { useEffect, useRef } from 'react';
import type { SyncAudioEngine } from '../lib/audioEngine';

interface AudioVisualizerProps {
  engine: SyncAudioEngine | null;
  isPlaying: boolean;
  isYoutube?: boolean;
  progressFraction: number;
}

const BAR_COUNT = 36;

/**
 * Real-time canvas audio visualizer powered by SyncAudioEngine's Web Audio AnalyserNode.
 * Falls back to a smooth low-CPU ambient wave during YouTube iframe playback
 * (cross-origin iframes disallow direct Web Audio FFT sampling).
 * Automatically respects prefers-reduced-motion.
 */
export function AudioVisualizer({
  engine,
  isPlaying,
  isYoutube = false,
  progressFraction,
}: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const progressRef = useRef(progressFraction);
  const playingRef = useRef(isPlaying);
  const ytRef = useRef(isYoutube);

  progressRef.current = progressFraction;
  playingRef.current = isPlaying;
  ytRef.current = isYoutube;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId: number | null = null;
    const binCount = engine?.getFrequencyBinCount() ?? 32;
    const freqData = new Uint8Array(new ArrayBuffer(binCount));
    const smoothed = new Float32Array(BAR_COUNT);

    const draw = (timeMs: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        rafId = requestAnimationFrame(draw);
        return;
      }

      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);

      const gap = 3.5;
      const barWidth = Math.max(2, (rect.width - gap * (BAR_COUNT - 1)) / BAR_COUNT);
      const centerY = rect.height / 2;
      const maxBarH = rect.height - 6;

      let hasLiveFft = false;
      if (playingRef.current && !ytRef.current && engine) {
        hasLiveFft = engine.getFrequencyData(freqData);
      }

      const t = timeMs / 1000;
      const activeBars = Math.round(progressRef.current * BAR_COUNT);

      for (let i = 0; i < BAR_COUNT; i++) {
        let targetNorm = 0.14;

        if (hasLiveFft) {
          // Sample real Web Audio FFT bins symmetrically from center outward
          const distFromCenter = Math.abs(i - (BAR_COUNT - 1) / 2) / ((BAR_COUNT - 1) / 2);
          const binIdx = Math.min(freqData.length - 1, Math.floor(distFromCenter * (freqData.length * 0.72)));
          targetNorm = 0.12 + (freqData[binIdx] / 255) * 0.88;
        } else if (playingRef.current && !prefersReducedMotion) {
          // Gentle procedural envelope for cross-origin YouTube or pre-scheduled lead-in
          const wave1 = Math.sin(t * 4.2 + i * 0.55) * 0.25;
          const wave2 = Math.cos(t * 2.7 - i * 0.35) * 0.18;
          const arch = 1 - Math.abs(i - BAR_COUNT / 2) / (BAR_COUNT * 0.65);
          targetNorm = Math.max(0.14, Math.min(0.92, (0.48 + wave1 + wave2) * arch + 0.12));
        } else {
          // Subtle calm resting contour
          const seed = Math.abs(Math.sin(i * 1.43 + 0.7));
          targetNorm = 0.14 + seed * 0.26;
        }

        const lerpRate = hasLiveFft ? 0.38 : 0.14;
        smoothed[i] = smoothed[i] + (targetNorm - smoothed[i]) * lerpRate;

        const barH = Math.max(4, smoothed[i] * maxBarH);
        const x = i * (barWidth + gap);
        const y = centerY - barH / 2;

        const isPast = i <= activeBars;
        if (playingRef.current && (isPast || hasLiveFft)) {
          const grad = ctx.createLinearGradient(0, y, 0, y + barH);
          if (isPast) {
            grad.addColorStop(0, '#38BDF8');
            grad.addColorStop(0.55, '#8B5CF6');
            grad.addColorStop(1, '#6366F1');
          } else {
            grad.addColorStop(0, 'rgba(139, 92, 246, 0.55)');
            grad.addColorStop(1, 'rgba(56, 189, 248, 0.35)');
          }
          ctx.fillStyle = grad;
        } else if (isPast) {
          ctx.fillStyle = 'rgba(139, 92, 246, 0.75)';
        } else {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
        }

        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, barWidth / 2);
        ctx.fill();
      }

      if (playingRef.current && !prefersReducedMotion) {
        rafId = requestAnimationFrame(draw);
      } else if (!playingRef.current) {
        rafId = null;
      }
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [engine, isPlaying, isYoutube, progressFraction]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="w-full h-14 block"
    />
  );
}
