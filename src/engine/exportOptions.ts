// Pure export option helpers shared by the Export modal, the export pipeline and unit tests.
import type { AspectRatio } from '../types/project';
import type { ExportEncoder, ExportFormat, QualityPreset } from '../shared/exportSpec';

export const RESOLUTION_KEYS = ['720p', '1080p', '1440p', '4K'] as const;
export type ResolutionKey = (typeof RESOLUTION_KEYS)[number];

export const RESOLUTION_LABELS: Record<ResolutionKey, string> = {
  '720p': '720p', '1080p': '1080p', '1440p': '1440p', '4K': '4K',
};

/** Short-edge target in pixels for each resolution bucket. */
export const RESOLUTION_SHORT_EDGE: Record<ResolutionKey, number> = {
  '720p': 720, '1080p': 1080, '1440p': 1440, '4K': 2160,
};

export const EXPORT_FPS_OPTIONS = [30, 60] as const;
export const EXPORT_FORMATS: Array<{ id: ExportFormat; label: string; hint: string }> = [
  { id: 'mp4', label: 'MP4', hint: 'H.264 · WebCodecs / QSV / x264' },
  { id: 'webm', label: 'WebM', hint: 'VP9 · open web' },
  { id: 'gif', label: 'GIF', hint: '2-pass palette' },
];
export const QUALITY_OPTIONS: Array<{ id: QualityPreset; label: string; hint: string }> = [
  { id: 'standard', label: 'Standard', hint: 'Balanced' },
  { id: 'high', label: 'High', hint: 'Max fidelity' },
  { id: 'small', label: 'Small file', hint: 'Smaller output' },
];
export const ENCODER_OPTIONS: Array<{ id: 'auto' | ExportEncoder; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'h264_qsv', label: 'Quick Sync' },
  { id: 'libx264', label: 'libx264' },
];

function even(n: number): number {
  const r = Math.round(n);
  return r % 2 === 0 ? r : r + 1;
}

/**
 * Computes even output dimensions for an aspect ratio and resolution bucket.
 * The bucket number is the short edge: 16:9 1080p → 1920×1080; 9:16 1080p → 1080×1920;
 * 1:1 1080p → 1080×1080; 4:3 1080p → 1440×1080.
 */
export function computeExportDimensions(aspect: AspectRatio, resolution: ResolutionKey): { width: number; height: number } {
  const short = RESOLUTION_SHORT_EDGE[resolution];
  if (aspect === '9:16') return { width: short, height: even((short * 16) / 9) };
  if (aspect === '1:1') return { width: short, height: short };
  if (aspect === '4:3') return { width: even((short * 4) / 3), height: short };
  return { width: even((short * 16) / 9), height: short };
}

export function sanitizeFileBase(name: string): string {
  const cleaned = (name || 'CursorFlow Export').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim();
  return cleaned || 'CursorFlow Export';
}

export function formatCompactTimestamp(d: Date): string {
  const p = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function defaultExportFileName(projectName: string, format: ExportFormat, date = new Date()): string {
  return `${sanitizeFileBase(projectName)}-${formatCompactTimestamp(date)}.${format}`;
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  // Work in integer centiseconds with a tiny epsilon so values like 3599.99
  // (which is 359998.99999999994 after binary floating-point) still floor to 59:59.99.
  const totalCs = Math.floor(s * 100 + 1e-6);
  const m = Math.floor(totalCs / 6000);
  const remCs = totalCs - m * 6000;
  const whole = Math.floor(remCs / 100);
  const cs = remCs - whole * 100;
  return `${String(m).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}
