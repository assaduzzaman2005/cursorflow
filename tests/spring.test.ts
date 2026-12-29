import { describe, expect, it } from 'vitest';
import {
  FIXED_DT, SPRING_PRESETS, SPRING_PRESET_NAMES, paramsForPreset, resting, simulateSpring1D,
  springSettlingTime, stepSpring,
} from '../src/engine/spring';

describe('spring physics', () => {
  it('integrates with a fixed 240 Hz step', () => {
    expect(FIXED_DT).toBeCloseTo(1 / 240, 12);
  });

  it('ships the four parity spring presets with exact stiffness/damping', () => {
    expect(SPRING_PRESETS).toEqual({
      slow: { stiffness: 110, damping: 22 },
      mellow: { stiffness: 180, damping: 26 },
      quick: { stiffness: 280, damping: 30 },
      rapid: { stiffness: 420, damping: 34 },
    });
    expect(SPRING_PRESET_NAMES).toEqual(['slow', 'mellow', 'quick', 'rapid']);
  });

  it('paramsForPreset returns copies and a fallback for custom', () => {
    const mellow = paramsForPreset('mellow');
    expect(mellow).toEqual({ stiffness: 180, damping: 26 });
    expect(mellow).not.toBe(SPRING_PRESETS.mellow);
    mellow.stiffness = 999;
    expect(SPRING_PRESETS.mellow.stiffness).toBe(180);
    expect(paramsForPreset('custom', { stiffness: 123, damping: 45 })).toEqual({ stiffness: 123, damping: 45 });
    const fallback = { stiffness: 300, damping: 30 };
    const custom = paramsForPreset('custom', fallback);
    expect(custom).not.toBe(fallback);
    expect(paramsForPreset('custom')).toEqual({ stiffness: 180, damping: 26 });
  });

  it('stepSpring matches one semi-implicit Euler step', () => {
    const dt = FIXED_DT;
    const s = stepSpring(resting(0, 0), 1, { stiffness: 180, damping: 26 }, dt);
    const expectedVel = 180 * dt;
    const expectedPos = expectedVel * dt;
    expect(s.vel).toBeCloseTo(expectedVel, 12);
    expect(s.pos).toBeCloseTo(expectedPos, 12);
  });

  it('stepSpring is deterministic and does not mutate its input', () => {
    const start = resting(0.2, -0.4);
    const a = stepSpring(start, 1, SPRING_PRESETS.quick);
    const b = stepSpring(start, 1, SPRING_PRESETS.quick);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(start).toEqual({ pos: 0.2, vel: -0.4 });
  });

  it('treats negative stiffness/damping as zero', () => {
    const s = stepSpring({ pos: 0, vel: 2 }, 5, { stiffness: -100, damping: -50 });
    expect(s.vel).toBe(2);
    expect(s.pos).toBeCloseTo(2 * FIXED_DT, 12);
  });

  it('converges to a constant target for every preset', () => {
    for (const name of SPRING_PRESET_NAMES) {
      const ticks = Math.round(6 / FIXED_DT);
      const out = simulateSpring1D(SPRING_PRESETS[name], { target: 1, ticks });
      expect(out[ticks - 1]).toBeCloseTo(1, 3);
      // Never blows up or wanders far outside the [0, 1] corridor (small overshoot is fine).
      for (const v of out) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThan(-0.15);
        expect(v).toBeLessThan(1.15);
      }
    }
  });

  it('is repeatable tick-for-tick', () => {
    const ticks = 480;
    const a = simulateSpring1D(SPRING_PRESETS.mellow, { target: 1, ticks, initialPos: 0, initialVel: 0.25 });
    const b = simulateSpring1D(SPRING_PRESETS.mellow, { target: 1, ticks, initialPos: 0, initialVel: 0.25 });
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('tracks a moving target smoothly without teleporting', () => {
    const out = simulateSpring1D(SPRING_PRESETS.mellow, {
      ticks: 480,
      target: (_tick, time) => (time < 0.5 ? 0 : 1),
    });
    expect(out[0]).toBeCloseTo(0, 6);
    expect(out[out.length - 1]).toBeCloseTo(1, 3);
    let maxStep = 0;
    for (let i = 1; i < out.length; i++) maxStep = Math.max(maxStep, Math.abs(out[i] - out[i - 1]));
    expect(maxStep).toBeLessThan(0.06);
  });

  it('starts from initial position/velocity correctly (resting at target stays put)', () => {
    const out = simulateSpring1D(SPRING_PRESETS.mellow, { target: 0.7, ticks: 240, initialPos: 0.7 });
    expect(out[0]).toBeCloseTo(0.7, 6);
    expect(out[239]).toBeCloseTo(0.7, 6);
  });

  it('settles within the 2% band in a sane time for each preset', () => {
    const times = Object.fromEntries(
      SPRING_PRESET_NAMES.map((name) => [name, springSettlingTime(SPRING_PRESETS[name])]),
    ) as Record<(typeof SPRING_PRESET_NAMES)[number], number>;
    for (const name of SPRING_PRESET_NAMES) {
      expect(times[name]).toBeGreaterThan(0.1);
      expect(times[name]).toBeLessThan(2.5);
    }
    // More aggressive presets settle faster than the slow preset.
    expect(times.rapid).toBeLessThan(times.slow);
    expect(times.quick).toBeLessThan(times.slow);
  });

  it('springSettlingTime returns the max bound when tolerance can never be met', () => {
    expect(springSettlingTime({ stiffness: 180, damping: 26 }, -1, 1)).toBeCloseTo(1, 6);
  });
});
