import type { SyncQuality } from '../../shared/protocol';

export function formatTimeSec(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = Math.floor(safe % 60);
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatSignedMs(ms: number | null, digits = 0): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  const rounded = digits > 0 ? ms.toFixed(digits) : String(Math.round(ms));
  const num = Number(rounded);
  return `${num > 0 ? '+' : ''}${rounded} ms`;
}

export function formatMs(ms: number | null, digits = 0): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  return `${digits > 0 ? ms.toFixed(digits) : Math.round(ms)} ms`;
}

export function formatRoomCode(code: string): string {
  const clean = code.replace(/\D/g, '').slice(0, 6);
  if (clean.length <= 3) return clean;
  return `${clean.slice(0, 3)} ${clean.slice(3)}`;
}

export function syncQualityLabel(quality: SyncQuality): string {
  switch (quality) {
    case 'excellent':
      return 'Tight';
    case 'good':
      return 'Good';
    case 'fair':
      return 'Fair';
    case 'poor':
      return 'High latency';
    default:
      return 'Measuring';
  }
}

export function syncQualityTextClass(quality: SyncQuality): string {
  switch (quality) {
    case 'excellent':
    case 'good':
      return 'text-[#2DD4BF]';
    case 'fair':
      return 'text-[#FBBF24]';
    case 'poor':
      return 'text-[#FB7185]';
    default:
      return 'text-[#9AA3BA]';
  }
}
