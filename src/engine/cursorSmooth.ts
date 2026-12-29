import { clamp, type CursorShape, type SpringParams } from '../types/project';

export const IDLE_HIDE_DELAY = 3.0;
export const IDLE_FADE_DURATION = 0.3;
export const RIPPLE_DURATION = 0.52;
export const CLICK_PRESS_DURATION = 0.11;

export const PRESS_SPRING: SpringParams = { stiffness: 900, damping: 42 };

export interface CursorSample {
  t: number;
  x: number;
  y: number;
  shape?: string;
}

/** Critically-damped-ish cursor smoothing spring derived from 0..100% strength. Returns null at 0%. */
export function cursorSmoothingParams(strength: number): SpringParams | null {
  const s = clamp(strength, 0, 100) / 100;
  if (s <= 0.0001) return null;
  const stiffness = 80 + 360 * s;
  const damping = 2 * Math.sqrt(stiffness) * 0.95;
  return { stiffness, damping };
}

/**
 * Piecewise linear sampling of raw cursor moves. Holds first/last sample outside range.
 * Returns null for an empty sample set.
 */
export function sampleCursorSamples(samples: CursorSample[], t: number): { x: number; y: number } | null {
  if (!samples.length) return null;
  if (t <= samples[0].t) return { x: samples[0].x, y: samples[0].y };
  const last = samples[samples.length - 1];
  if (t >= last.t) return { x: last.x, y: last.y };
  // Binary search for first sample with time > t.
  let lo = 0;
  let hi = samples.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= t) lo = mid; else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const span = b.t - a.t;
  const k = span > 1e-9 ? (t - a.t) / span : 0;
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}

/** Auto-hide alpha: 1 until idleDelay, then linear fade over fadeDuration (default 300 ms). */
export function idleAlpha(idleSec: number, idleHide = true, idleDelay = IDLE_HIDE_DELAY, fadeDuration = IDLE_FADE_DURATION): number {
  if (!idleHide) return 1;
  const delay = Math.max(0, idleDelay);
  if (idleSec <= delay) return 1;
  const fade = Math.max(1e-3, fadeDuration);
  if (idleSec >= delay + fade) return 0;
  return clamp(1 - (idleSec - delay) / fade, 0, 1);
}

/** Subtle velocity tilt in degrees: clamp(vx * 0.08, -14, +14). vx is normalized screen widths / second. */
export function cursorTiltDeg(vx: number): number {
  return clamp(vx * 0.08, -14, 14);
}

export interface RippleVisual {
  /** Eased 0..1 progress. */
  progress: number;
  /** Normalized radius in "ripple quad half-size" units (0..1). */
  radius: number;
  alpha: number;
}

/** Expanding translucent ring visual parameters for a click of age `age` seconds. */
export function rippleVisual(age: number, duration: number = RIPPLE_DURATION): RippleVisual | null {
  if (!Number.isFinite(age) || age < 0 || age >= duration) return null;
  const p = clamp(age / duration, 0, 1);
  const eased = 1 - Math.pow(1 - p, 3);
  return {
    progress: p,
    radius: 0.16 + 0.74 * eased,
    alpha: Math.pow(1 - p, 1.35),
  };
}

/** Cursor shape normalization from raw telemetry strings. */
export function normalizeCursorShape(raw?: string): CursorShape {
  switch ((raw || '').toLowerCase()) {
    case 'pointer': case 'hand': return 'pointer';
    case 'ibeam': case 'text': return 'ibeam';
    case 'crosshair': return 'crosshair';
    case 'resize_ew': case 'ew-resize': return 'resize_ew';
    case 'resize_ns': case 'ns-resize': return 'resize_ns';
    case 'resize_nwse': return 'resize_nwse';
    case 'resize_nesw': return 'resize_nesw';
    case 'move': case 'sizeall': return 'move';
    case 'wait': return 'wait';
    default: return 'arrow';
  }
}

/** Keystroke HUD fade envelope. */
export function keystrokeAlpha(age: number, duration: number): number {
  if (age < 0 || age > duration) return 0;
  const fadeIn = 0.14;
  const fadeOut = 0.24;
  const a = Math.min(1, age / fadeIn);
  const b = Math.min(1, (duration - age) / fadeOut);
  return clamp(Math.min(a, b), 0, 1);
}

export function easeOutCubic(p: number): number {
  const t = clamp(p, 0, 1);
  return 1 - Math.pow(1 - t, 3);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
