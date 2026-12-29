import type { SpringParams, SpringPresetName } from '../types/project';

/** Fixed physics sub-step: preview and offline export integrate the exact same ticks. */
export const FIXED_DT = 1 / 240;

export interface SpringState {
  pos: number;
  vel: number;
}

/** Studio spring presets (stiffness / damping). */
export const SPRING_PRESETS: Record<Exclude<SpringPresetName, 'custom'>, SpringParams> = {
  slow: { stiffness: 110, damping: 22 },
  mellow: { stiffness: 180, damping: 26 },
  quick: { stiffness: 280, damping: 30 },
  rapid: { stiffness: 420, damping: 34 },
};

export const SPRING_PRESET_NAMES: Array<Exclude<SpringPresetName, 'custom'>> = ['slow', 'mellow', 'quick', 'rapid'];

export function paramsForPreset(name: SpringPresetName, fallback: SpringParams = SPRING_PRESETS.mellow): SpringParams {
  if (name === 'custom') return { ...fallback };
  return { ...SPRING_PRESETS[name] };
}

export function resting(pos: number, vel = 0): SpringState {
  return { pos, vel };
}

/**
 * Second-order spring ODE integrated with semi-implicit Euler:
 *   a = -stiffness * (pos - target) - damping * vel
 *   vel += a * dt
 *   pos += vel * dt
 * Deterministic for a fixed dt sequence.
 */
export function stepSpring(state: SpringState, target: number, params: SpringParams, dt: number = FIXED_DT): SpringState {
  const stiffness = Math.max(0, params.stiffness);
  const damping = Math.max(0, params.damping);
  const accel = -stiffness * (state.pos - target) - damping * state.vel;
  const vel = state.vel + accel * dt;
  const pos = state.pos + vel * dt;
  return { pos, vel };
}

export interface SimulateSpringOptions {
  target: number | ((tick: number, time: number) => number);
  ticks: number;
  initialPos?: number;
  initialVel?: number;
  dt?: number;
}

/** Convenience runner returning tick values; used by unit tests and analytic check tools. */
export function simulateSpring1D(params: SpringParams, opts: SimulateSpringOptions): Float64Array {
  const dt = opts.dt ?? FIXED_DT;
  const out = new Float64Array(opts.ticks);
  let s: SpringState = resting(opts.initialPos ?? (typeof opts.target === 'number' ? opts.target : 0), opts.initialVel ?? 0);
  for (let i = 0; i < opts.ticks; i++) {
    const target = typeof opts.target === 'function' ? opts.target(i, i * dt) : opts.target;
    s = stepSpring(s, target, params, dt);
    out[i] = s.pos;
  }
  return out;
}

/** Settling time (seconds) for a unit step to stay within 2% of target. */
export function springSettlingTime(params: SpringParams, tolerance = 0.02, maxSeconds = 20): number {
  const ticks = Math.ceil(maxSeconds / FIXED_DT);
  let s = resting(0);
  let settledAt = maxSeconds;
  for (let i = 0; i < ticks; i++) {
    s = stepSpring(s, 1, params);
    if (Math.abs(1 - s.pos) > tolerance) settledAt = (i + 1) * FIXED_DT;
  }
  return settledAt;
}
