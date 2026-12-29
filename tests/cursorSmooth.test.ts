import { describe, expect, it } from 'vitest';
import {
  CLICK_PRESS_DURATION, IDLE_FADE_DURATION, IDLE_HIDE_DELAY, PRESS_SPRING, RIPPLE_DURATION,
  cursorSmoothingParams, cursorTiltDeg, easeOutCubic, idleAlpha, keystrokeAlpha, lerp,
  normalizeCursorShape, rippleVisual, sampleCursorSamples,
} from '../src/engine/cursorSmooth';

describe('cursor constants', () => {
  it('uses the specified idle-hide, ripple and press durations', () => {
    expect(IDLE_HIDE_DELAY).toBe(3.0);
    expect(IDLE_FADE_DURATION).toBe(0.3);
    expect(RIPPLE_DURATION).toBe(0.52);
    expect(CLICK_PRESS_DURATION).toBe(0.11);
    expect(PRESS_SPRING).toEqual({ stiffness: 900, damping: 42 });
  });
});

describe('cursorSmoothingParams', () => {
  it('returns null at 0% smoothing', () => {
    expect(cursorSmoothingParams(0)).toBeNull();
    expect(cursorSmoothingParams(-10)).toBeNull();
  });

  it('maps strength 0..100 to a nearly critical spring', () => {
    const low = cursorSmoothingParams(25)!;
    const mid = cursorSmoothingParams(50)!;
    const high = cursorSmoothingParams(100)!;
    expect(low.stiffness).toBeCloseTo(80 + 360 * 0.25, 9);
    expect(mid.stiffness).toBeCloseTo(260, 9);
    expect(high.stiffness).toBeCloseTo(440, 9);
    for (const p of [low, mid, high]) {
      const critical = 2 * Math.sqrt(p.stiffness);
      expect(p.damping).toBeCloseTo(critical * 0.95, 9);
      expect(p.damping).toBeLessThan(critical);
      expect(p.damping).toBeGreaterThan(critical * 0.9);
    }
    expect(low.stiffness).toBeLessThan(mid.stiffness);
    expect(mid.stiffness).toBeLessThan(high.stiffness);
  });

  it('clamps out-of-range strength', () => {
    expect(cursorSmoothingParams(250)).toEqual(cursorSmoothingParams(100));
  });
});

describe('sampleCursorSamples', () => {
  const samples = [
    { t: 0.0, x: 0.1, y: 0.2 },
    { t: 0.5, x: 0.3, y: 0.2 },
    { t: 1.0, x: 0.3, y: 0.8 },
    { t: 2.0, x: 0.9, y: 0.8 },
  ];

  it('returns null for an empty sample list', () => {
    expect(sampleCursorSamples([], 1)).toBeNull();
  });

  it('holds the first/last sample outside the range', () => {
    expect(sampleCursorSamples(samples, -3)).toEqual({ x: 0.1, y: 0.2 });
    expect(sampleCursorSamples(samples, 0)).toEqual({ x: 0.1, y: 0.2 });
    expect(sampleCursorSamples(samples, 99)).toEqual({ x: 0.9, y: 0.8 });
    expect(sampleCursorSamples(samples, 2.0)).toEqual({ x: 0.9, y: 0.8 });
  });

  it('interpolates linearly between surrounding samples', () => {
    expect(sampleCursorSamples(samples, 0.25)).toEqual({ x: 0.2, y: 0.2 });
    expect(sampleCursorSamples(samples, 0.75)).toEqual({ x: 0.3, y: 0.5 });
    expect(sampleCursorSamples(samples, 1.5)!.x).toBeCloseTo(0.6, 12);
    expect(sampleCursorSamples(samples, 1.5)!.y).toBeCloseTo(0.8, 12);
  });

  it('returns exact sample positions at sample times', () => {
    for (const s of samples) {
      const got = sampleCursorSamples(samples, s.t)!;
      expect(got.x).toBeCloseTo(s.x, 12);
      expect(got.y).toBeCloseTo(s.y, 12);
    }
  });

  it('handles duplicate timestamps without NaN', () => {
    const dup = [{ t: 1, x: 0.2, y: 0.2 }, { t: 1, x: 0.8, y: 0.8 }, { t: 2, x: 0.8, y: 0.8 }];
    const at = sampleCursorSamples(dup, 1)!;
    expect(Number.isFinite(at.x)).toBe(true);
    expect(Number.isFinite(at.y)).toBe(true);
    expect(sampleCursorSamples(dup, 1.5)!.x).toBeCloseTo(0.8, 12);
  });
});

describe('idleAlpha', () => {
  it('stays fully visible until the idle delay', () => {
    expect(idleAlpha(0)).toBe(1);
    expect(idleAlpha(1.5)).toBe(1);
    expect(idleAlpha(3.0)).toBe(1);
    expect(idleAlpha(3.0, true, 3.0, 0.3)).toBe(1);
  });

  it('fades linearly over 300 ms after the 3 s delay', () => {
    expect(idleAlpha(3.15)).toBeCloseTo(0.5, 9);
    expect(idleAlpha(3.075)).toBeCloseTo(0.75, 9);
    expect(idleAlpha(3.225)).toBeCloseTo(0.25, 9);
    expect(idleAlpha(3.3)).toBe(0);
    expect(idleAlpha(10)).toBe(0);
  });

  it('never hides or fades when idleHide is disabled', () => {
    expect(idleAlpha(0, false)).toBe(1);
    expect(idleAlpha(100, false)).toBe(1);
  });

  it('honours custom delay and fade durations', () => {
    expect(idleAlpha(1.25, true, 1.0, 0.5)).toBeCloseTo(0.5, 9);
    expect(idleAlpha(0.99, true, 1.0, 0.5)).toBe(1);
    expect(idleAlpha(1.6, true, 1.0, 0.5)).toBe(0);
  });
});

describe('cursorTiltDeg', () => {
  it('scales horizontal velocity by 0.08 and clamps to ±14°', () => {
    expect(cursorTiltDeg(0)).toBe(0);
    expect(cursorTiltDeg(100)).toBeCloseTo(8, 9);
    expect(cursorTiltDeg(175)).toBe(14);
    expect(cursorTiltDeg(1000)).toBe(14);
    expect(cursorTiltDeg(-175)).toBe(-14);
    expect(cursorTiltDeg(-50)).toBeCloseTo(-4, 9);
    expect(cursorTiltDeg(-10000)).toBe(-14);
  });
});

describe('rippleVisual', () => {
  it('returns null outside the ripple lifetime', () => {
    expect(rippleVisual(-0.01)).toBeNull();
    expect(rippleVisual(0.52)).toBeNull();
    expect(rippleVisual(1.0)).toBeNull();
    expect(rippleVisual(Number.NaN)).toBeNull();
  });

  it('starts small and expands with fading alpha', () => {
    const start = rippleVisual(0)!;
    expect(start.progress).toBe(0);
    expect(start.radius).toBeCloseTo(0.16, 9);
    expect(start.alpha).toBe(1);

    const mid = rippleVisual(0.26)!;
    expect(mid.progress).toBeCloseTo(0.5, 6);
    expect(mid.radius).toBeCloseTo(0.16 + 0.74 * (1 - Math.pow(0.5, 3)), 9);
    expect(mid.alpha).toBeCloseTo(Math.pow(0.5, 1.35), 9);

    const late = rippleVisual(0.5)!;
    expect(late.radius).toBeGreaterThan(mid.radius);
    expect(late.alpha).toBeLessThan(mid.alpha);
    expect(late.radius).toBeLessThanOrEqual(0.9);
    expect(late.alpha).toBeGreaterThan(0);
  });

  it('is monotonic across the whole lifetime and supports custom durations', () => {
    let lastRadius = -1;
    let lastAlpha = 2;
    for (let i = 0; i < 52; i++) {
      const v = rippleVisual(i * 0.01)!;
      expect(v.radius).toBeGreaterThan(lastRadius);
      expect(v.alpha).toBeLessThan(lastAlpha);
      lastRadius = v.radius;
      lastAlpha = v.alpha;
    }
    const short = rippleVisual(0.2, 0.4)!;
    expect(short.progress).toBeCloseTo(0.5, 9);
  });
});

describe('normalizeCursorShape', () => {
  it('maps every supported telemetry alias to the 10-shape set', () => {
    expect(normalizeCursorShape('pointer')).toBe('pointer');
    expect(normalizeCursorShape('hand')).toBe('pointer');
    expect(normalizeCursorShape('ibeam')).toBe('ibeam');
    expect(normalizeCursorShape('text')).toBe('ibeam');
    expect(normalizeCursorShape('crosshair')).toBe('crosshair');
    expect(normalizeCursorShape('resize_ew')).toBe('resize_ew');
    expect(normalizeCursorShape('ew-resize')).toBe('resize_ew');
    expect(normalizeCursorShape('resize_ns')).toBe('resize_ns');
    expect(normalizeCursorShape('ns-resize')).toBe('resize_ns');
    expect(normalizeCursorShape('resize_nwse')).toBe('resize_nwse');
    expect(normalizeCursorShape('resize_nesw')).toBe('resize_nesw');
    expect(normalizeCursorShape('move')).toBe('move');
    expect(normalizeCursorShape('sizeall')).toBe('move');
    expect(normalizeCursorShape('wait')).toBe('wait');
    expect(normalizeCursorShape('arrow')).toBe('arrow');
  });

  it('is case-insensitive and falls back to arrow', () => {
    expect(normalizeCursorShape('Pointer')).toBe('pointer');
    expect(normalizeCursorShape('HAND')).toBe('pointer');
    expect(normalizeCursorShape(undefined)).toBe('arrow');
    expect(normalizeCursorShape('')).toBe('arrow');
    expect(normalizeCursorShape('something-unknown')).toBe('arrow');
  });
});

describe('keystrokeAlpha', () => {
  it('fades in over 140 ms, holds, and fades out over 240 ms', () => {
    expect(keystrokeAlpha(-0.1, 1.4)).toBe(0);
    expect(keystrokeAlpha(0, 1.4)).toBe(0);
    expect(keystrokeAlpha(0.07, 1.4)).toBeCloseTo(0.5, 9);
    expect(keystrokeAlpha(0.14, 1.4)).toBe(1);
    expect(keystrokeAlpha(0.7, 1.4)).toBe(1);
    expect(keystrokeAlpha(1.4 - 0.12, 1.4)).toBeCloseTo(0.5, 9);
    expect(keystrokeAlpha(1.4, 1.4)).toBe(0);
    expect(keystrokeAlpha(1.5, 1.4)).toBe(0);
  });

  it('handles very short durations without negative alpha', () => {
    for (const age of [0, 0.05, 0.1, 0.2]) {
      const a = keystrokeAlpha(age, 0.2);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThanOrEqual(1);
    }
  });
});

describe('easing helpers', () => {
  it('easeOutCubic is clamped and smooth', () => {
    expect(easeOutCubic(-1)).toBe(0);
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 12);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(2)).toBe(1);
  });

  it('lerp interpolates and extrapolates linearly', () => {
    expect(lerp(0, 10, 0.25)).toBe(2.5);
    expect(lerp(-1, 1, 0.5)).toBe(0);
    expect(lerp(5, 5, 0.9)).toBe(5);
  });
});
