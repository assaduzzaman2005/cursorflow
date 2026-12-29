import {
  CURSOR_SHAPES, clamp, clipAtTimelineTime, newId, timelineDuration, timelineTimesForSourceTime,
  type CursorFlowProject, type CursorShape, type Point, type SpringParams, type TelemetryEvent, type ZoomSegment,
} from '../types/project';
import { FIXED_DT, SPRING_PRESETS, resting, stepSpring, type SpringState } from './spring';
import { clampCameraCenter, deadzoneTarget } from './autoZoom';
import {
  CLICK_PRESS_DURATION, IDLE_FADE_DURATION, PRESS_SPRING, RIPPLE_DURATION, cursorSmoothingParams, cursorTiltDeg,
  idleAlpha, keystrokeAlpha, normalizeCursorShape, rippleVisual, type RippleVisual,
} from './cursorSmooth';

export interface TimelineClick { t: number; x: number; y: number; btn: 'left' | 'right' | 'middle'; shape: CursorShape; }
export interface TimelineKey { t: number; combo: string; }
export interface TimelineShapeSample { t: number; shape: CursorShape; x?: number; y?: number; }

export interface CursorFrameState {
  x: number;
  y: number;
  alpha: number;
  /** Spring press scale (1.0 -> 0.8 -> 1.0). */
  scale: number;
  /** Velocity tilt in degrees. */
  tilt: number;
  shape: CursorShape;
}

export interface RippleFrameState extends RippleVisual {
  x: number;
  y: number;
  btn: 'left' | 'right' | 'middle';
}

export interface KeystrokeFrameState { combo: string; age: number; alpha: number; }

export interface FrameState {
  time: number;
  sourceTime: number;
  clipId?: string;
  activeZoomId?: string;
  cursor: CursorFrameState;
  ripples: RippleFrameState[];
  camera: { cx: number; cy: number; scale: number; zoomAmount: number };
  keystroke?: KeystrokeFrameState;
}

export interface Simulation {
  dt: number;
  duration: number;
  ticks: number;
  cursorX: Float32Array;
  cursorY: Float32Array;
  cursorAlpha: Float32Array;
  pressScale: Float32Array;
  tiltDeg: Float32Array;
  shapeIndex: Uint8Array;
  camX: Float32Array;
  camY: Float32Array;
  camScale: Float32Array;
  zoomAmount: Float32Array;
  clicks: TimelineClick[];
  keys: TimelineKey[];
  shapes: TimelineShapeSample[];
  zooms: ZoomSegment[];
  project: CursorFlowProject;
  hasTelemetryCursor: boolean;
}

const PREROLL_TICKS = 120; // 0.5 s of physics warm-up at fixed dt

function idxOfShape(shape: CursorShape): number {
  const i = CURSOR_SHAPES.indexOf(shape);
  return i < 0 ? 0 : i;
}

function clamp01(v: number): number {
  return clamp(Number.isFinite(v) ? v : 0, 0, 1);
}

function mapEventToTimeline(project: CursorFlowProject, ev: TelemetryEvent): Array<{ t: number; ev: TelemetryEvent }> {
  const srcT = Number.isFinite(ev.t) ? ev.t : 0;
  const mapped = timelineTimesForSourceTime(project, srcT);
  return mapped.map((m) => ({ t: m.t, ev }));
}

/** Returns the active zoom segment at timeline time t (last matching if overlapping). */
export function findActiveZoom(zooms: ZoomSegment[], t: number): ZoomSegment | null {
  let active: ZoomSegment | null = null;
  for (const z of zooms) {
    if (t >= z.start && t <= z.end) active = z;
    else if (z.start > t) break;
  }
  return active;
}

/**
 * Builds the deterministic 240 Hz simulation table for a project.
 * Preview and offline export both sample this same table, so a frame at time t is identical.
 */
export function buildSimulation(project: CursorFlowProject): Simulation {
  const dt = FIXED_DT;
  const duration = Math.max(0.001, timelineDuration(project));
  const ticks = Math.max(1, Math.ceil(duration / dt) + 2);
  const telemetry: TelemetryEvent[] = project.telemetry ?? [];

  // ── 1. Map telemetry (source seconds) into timeline space through clips/speed. ──
  const moves: Array<{ t: number; x: number; y: number; shape: CursorShape }> = [];
  const clicks: TimelineClick[] = [];
  const keys: TimelineKey[] = [];
  const buttonEvents: Array<{ t: number; edge: 'down' | 'up'; btn: 'left' | 'right' | 'middle'; x: number; y: number; shape: CursorShape }> = [];
  const activityTimes: number[] = [];
  const shapeEvents: TimelineShapeSample[] = [];

  for (const raw of telemetry) {
    if (!raw || typeof raw !== 'object') continue;
    for (const { t, ev } of mapEventToTimeline(project, raw)) {
      const shape = normalizeCursorShape(ev.shape);
      if (ev.e === 'move' && typeof ev.x === 'number' && typeof ev.y === 'number') {
        const x = clamp01(ev.x); const y = clamp01(ev.y);
        moves.push({ t, x, y, shape });
        activityTimes.push(t);
        shapeEvents.push({ t, shape, x, y });
      } else if ((ev.e === 'down' || ev.e === 'up') && typeof ev.x === 'number' && typeof ev.y === 'number') {
        const x = clamp01(ev.x); const y = clamp01(ev.y);
        const btn = ev.btn === 'right' ? 'right' : ev.btn === 'middle' ? 'middle' : 'left';
        buttonEvents.push({ t, edge: ev.e, btn, x, y, shape });
        activityTimes.push(t);
        shapeEvents.push({ t, shape, x, y });
        if (ev.e === 'down') clicks.push({ t, x, y, btn, shape });
      } else if (ev.e === 'key') {
        activityTimes.push(t);
        if (ev.combo) keys.push({ t, combo: ev.combo });
      }
    }
  }
  clicks.sort((a, b) => a.t - b.t);
  keys.sort((a, b) => a.t - b.t);
  activityTimes.sort((a, b) => a - b);
  shapeEvents.sort((a, b) => a.t - b.t);

  const posSamples = [
    ...moves.map((m) => ({ t: m.t, x: m.x, y: m.y })),
    ...buttonEvents.map((b) => ({ t: b.t, x: b.x, y: b.y })),
  ].sort((a, b) => a.t - b.t);

  // Pair button down/up into press intervals.
  const openPress = new Map<string, number>();
  const pressIntervals: Array<{ down: number; up: number }> = [];
  for (const b of buttonEvents.sort((a, b) => a.t - b.t || (a.edge === 'down' ? -1 : 1))) {
    const key = b.btn;
    if (b.edge === 'down') {
      if (!openPress.has(key)) openPress.set(key, b.t);
    } else if (openPress.has(key)) {
      const down = openPress.get(key)!;
      openPress.delete(key);
      pressIntervals.push({ down, up: Math.max(down + 0.02, b.t) });
    }
  }
  for (const [, down] of openPress) pressIntervals.push({ down, up: down + CLICK_PRESS_DURATION });
  pressIntervals.sort((a, b) => a.down - b.down);

  // ── 2. Allocate tick tables. ──
  const cursorX = new Float32Array(ticks);
  const cursorY = new Float32Array(ticks);
  const cursorAlpha = new Float32Array(ticks);
  const pressScale = new Float32Array(ticks);
  const tiltDeg = new Float32Array(ticks);
  const shapeIndex = new Uint8Array(ticks);
  const camX = new Float32Array(ticks);
  const camY = new Float32Array(ticks);
  const camScale = new Float32Array(ticks);
  const zoomAmount = new Float32Array(ticks);

  const hasCursor = posSamples.length > 0;
  const zooms = [...project.zooms].sort((a, b) => a.start - b.start);
  const smoothing = cursorSmoothingParams(project.cursor.smoothing);
  const defaultSpring = project.camera.defaultSpring !== 'custom'
    ? SPRING_PRESETS[project.camera.defaultSpring] : SPRING_PRESETS.mellow;

  // Cursor sampling helper state (incremental).
  let posIdx = 0;
  const posAt = (t: number): Point => {
    if (!posSamples.length) return { x: 0.5, y: 0.5 };
    if (t <= posSamples[0].t) return { x: posSamples[0].x, y: posSamples[0].y };
    const last = posSamples[posSamples.length - 1];
    if (t >= last.t) return { x: last.x, y: last.y };
    while (posIdx + 1 < posSamples.length && posSamples[posIdx + 1].t <= t) posIdx++;
    if (posIdx + 1 >= posSamples.length) return { x: last.x, y: last.y };
    const a = posSamples[posIdx];
    const b = posSamples[posIdx + 1];
    const span = b.t - a.t;
    const k = span > 1e-9 ? (t - a.t) / span : 0;
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  };

  const rawInitial = posAt(0);
  let curSpringX: SpringState = resting(rawInitial.x, 0);
  let curSpringY: SpringState = resting(rawInitial.y, 0);
  let prevSmoothX = rawInitial.x;

  let pressState: SpringState = resting(1, 0);
  let pressIdx = 0;
  let activePressEnd = -Infinity;

  let shapeIdx = 0;
  let lastShape: CursorShape = shapeEvents.length ? shapeEvents[0].shape : 'arrow';
  let actIdx = 0;
  let lastActivity: number | null = null;

  // Camera springs run continuously; prepare keyframe sort caches.
  const keyframesByZoom = new Map<string, Array<{ t: number; x: number; y: number }>>();
  for (const z of zooms) keyframesByZoom.set(z.id, [...(z.keyframes || [])].sort((a, b) => a.t - b.t));

  let camScaleState: SpringState = resting(1, 0);
  let camXState: SpringState = resting(0.5, 0);
  let camYState: SpringState = resting(0.5, 0);

  // ── 3. Integrate pre-roll + every fixed tick. ──
  for (let step = -PREROLL_TICKS; step < ticks; step++) {
    const t = step * dt;
    const active = t >= 0 ? findActiveZoom(zooms, t) : null;

    // Cursor raw position + smoothing spring.
    const raw = posAt(t);
    let curX: number;
    let curY: number;
    if (smoothing) {
      curSpringX = stepSpring(curSpringX, raw.x, smoothing, dt);
      curSpringY = stepSpring(curSpringY, raw.y, smoothing, dt);
      curX = curSpringX.pos;
      curY = curSpringY.pos;
    } else {
      curSpringX = { pos: raw.x, vel: 0 };
      curSpringY = { pos: raw.y, vel: 0 };
      curX = raw.x;
      curY = raw.y;
    }

    // Shape lookup.
    if (t >= 0) {
      while (shapeIdx + 1 < shapeEvents.length && shapeEvents[shapeIdx + 1].t <= t) shapeIdx++;
      if (shapeEvents.length) {
        if (shapeEvents[shapeIdx].t <= t) lastShape = shapeEvents[shapeIdx].shape;
        else lastShape = shapeEvents[0].shape;
      }
    }

    // Idle alpha lookup.
    if (t >= 0) {
      while (actIdx < activityTimes.length && activityTimes[actIdx] <= t) { lastActivity = activityTimes[actIdx]; actIdx++; }
    }
    const idleSec = t >= 0 ? (lastActivity === null ? 0 : Math.max(0, t - lastActivity)) : 0;
    let alpha = hasCursor ? idleAlpha(idleSec, project.cursor.idleHide, project.cursor.idleDelay, IDLE_FADE_DURATION) : 0;
    if (!Number.isFinite(alpha)) alpha = 0;

    // Press-scale spring.
    while (pressIdx < pressIntervals.length && pressIntervals[pressIdx].down <= t) {
      activePressEnd = Math.max(activePressEnd, pressIntervals[pressIdx].up);
      pressIdx++;
    }
    const pressed = t >= 0 && t < activePressEnd && activePressEnd > -Infinity;
    pressState = stepSpring(pressState, pressed ? 0.8 : 1.0, PRESS_SPRING, dt);

    // Camera targets.
    const params: SpringParams = active ? active.spring : lastEndedSpring(zooms, t, defaultSpring);
    let desiredScale = 1;
    let desiredX = 0.5;
    let desiredY = 0.5;
    if (active) {
      desiredScale = clamp(active.scale, 1.25, 3.5);
      const kfs = keyframesByZoom.get(active.id) || [];
      if (!active.followCursor) {
        const p = clampCameraCenter(active.target.x, active.target.y, desiredScale);
        desiredX = p.x; desiredY = p.y;
      } else if (kfs.length) {
        const firstKf = kfs[0];
        let lastKf: { t: number; x: number; y: number } | null = null;
        for (const kf of kfs) { if (kf.t <= t) lastKf = kf; else break; }
        if (!lastKf) {
          const p = clampCameraCenter(firstKf.x, firstKf.y, desiredScale);
          desiredX = p.x; desiredY = p.y;
        } else if (t <= lastKf.t + 0.12) {
          const p = clampCameraCenter(lastKf.x, lastKf.y, desiredScale);
          desiredX = p.x; desiredY = p.y;
        } else {
          const dz = deadzoneTarget({ x: curX, y: curY }, { x: camXState.pos, y: camYState.pos }, desiredScale, active.followDeadzone);
          desiredX = dz.x; desiredY = dz.y;
        }
      } else {
        const dz = deadzoneTarget({ x: curX, y: curY }, { x: camXState.pos, y: camYState.pos }, desiredScale, active.followDeadzone);
        desiredX = dz.x; desiredY = dz.y;
      }
    }

    camScaleState = stepSpring(camScaleState, desiredScale, params, dt);
    camXState = stepSpring(camXState, desiredX, params, dt);
    camYState = stepSpring(camYState, desiredY, params, dt);

    if (step < 0) {
      prevSmoothX = curX;
      continue;
    }

    const outScale = clamp(camScaleState.pos, 1, 4);
    const outCenter = clampCameraCenter(camXState.pos, camYState.pos, outScale);
    const vx = (curX - prevSmoothX) / dt;
    prevSmoothX = curX;

    cursorX[step] = clamp01(curX);
    cursorY[step] = clamp01(curY);
    cursorAlpha[step] = alpha;
    pressScale[step] = clamp(pressState.pos, 0.72, 1.06);
    tiltDeg[step] = project.cursor.tilt ? cursorTiltDeg(vx) : 0;
    shapeIndex[step] = idxOfShape(lastShape);
    camX[step] = outCenter.x;
    camY[step] = outCenter.y;
    camScale[step] = outScale;
    zoomAmount[step] = clamp((outScale - 1) / 1.0, 0, 1);
  }

  return {
    dt, duration, ticks, cursorX, cursorY, cursorAlpha, pressScale, tiltDeg, shapeIndex,
    camX, camY, camScale, zoomAmount, clicks, keys, shapes: shapeEvents, zooms, project, hasTelemetryCursor: hasCursor,
  };
}

function lastEndedSpring(zooms: ZoomSegment[], t: number, fallback: SpringParams): SpringParams {
  let last: ZoomSegment | null = null;
  for (const z of zooms) {
    if (z.end < t) last = z;
    else break;
  }
  return last ? last.spring : fallback;
}

function lerp(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

/** Samples the deterministic table at any timeline time. */
export function sampleSimulation(sim: Simulation, time: number): FrameState {
  const t = clamp(Number.isFinite(time) ? time : 0, 0, sim.duration);
  const f = clamp(t / sim.dt, 0, sim.ticks - 1);
  const i0 = Math.floor(f);
  const i1 = Math.min(sim.ticks - 1, i0 + 1);
  const k = f - i0;
  const project = sim.project;
  const clipInfo = clipAtTimelineTime(project, t);
  const active = findActiveZoom(sim.zooms, t);

  const cursor: CursorFrameState = {
    x: lerp(sim.cursorX[i0], sim.cursorX[i1], k),
    y: lerp(sim.cursorY[i0], sim.cursorY[i1], k),
    alpha: lerp(sim.cursorAlpha[i0], sim.cursorAlpha[i1], k),
    scale: project.cursor.pressScale ? lerp(sim.pressScale[i0], sim.pressScale[i1], k) : 1,
    tilt: lerp(sim.tiltDeg[i0], sim.tiltDeg[i1], k),
    shape: CURSOR_SHAPES[sim.shapeIndex[i0]] || 'arrow',
  };

  const ripples: RippleFrameState[] = [];
  if (project.cursor.clickRipple) {
    for (let i = sim.clicks.length - 1; i >= 0; i--) {
      const c = sim.clicks[i];
      if (c.t > t) continue;
      const age = t - c.t;
      if (age >= RIPPLE_DURATION) break;
      const v = rippleVisual(age, RIPPLE_DURATION);
      if (v) ripples.push({ ...v, x: c.x, y: c.y, btn: c.btn });
    }
    ripples.reverse();
  }

  let keystroke: KeystrokeFrameState | undefined;
  if (project.keystrokeHud.enabled) {
    for (let i = sim.keys.length - 1; i >= 0; i--) {
      const kf = sim.keys[i];
      if (kf.t > t) continue;
      const age = t - kf.t;
      if (age <= project.keystrokeHud.duration) {
        const a = keystrokeAlpha(age, project.keystrokeHud.duration);
        if (a > 0.001) keystroke = { combo: kf.combo, age, alpha: a };
      }
      break;
    }
  }

  return {
    time: t,
    sourceTime: clipInfo ? clipInfo.sourceTime : 0,
    clipId: clipInfo?.clip.id,
    activeZoomId: active?.id,
    cursor,
    ripples,
    camera: {
      cx: lerp(sim.camX[i0], sim.camX[i1], k),
      cy: lerp(sim.camY[i0], sim.camY[i1], k),
      scale: lerp(sim.camScale[i0], sim.camScale[i1], k),
      zoomAmount: lerp(sim.zoomAmount[i0], sim.zoomAmount[i1], k),
    },
    keystroke,
  };
}

/** Creates a manual zoom anchored at time t on the given normalized cursor target. */
export function createManualZoomAt(t: number, target: Point, project: CursorFlowProject, durationSec = 2.0): ZoomSegment {
  const total = timelineDuration(project);
  const start = clamp(t, 0, Math.max(0, total - 0.3));
  const end = Math.min(total, start + durationSec);
  const scale = clamp(project.camera.defaultScale || 2, 1.25, 3.5);
  const preset = project.camera.defaultSpring === 'custom' ? 'mellow' : project.camera.defaultSpring;
  const spring = SPRING_PRESETS[preset];
  const clamped = clampCameraCenter(target.x, target.y, scale);
  return {
    id: newId('zoom'), start, end: Math.max(start + 0.3, end), scale,
    target: { x: clamped.x, y: clamped.y },
    keyframes: [{ t: start, x: clamp(target.x, 0, 1), y: clamp(target.y, 0, 1) }],
    followCursor: true, followDeadzone: 0.4, springPreset: preset, spring: { ...spring }, origin: 'manual',
  };
}
