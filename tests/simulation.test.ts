import { describe, expect, it } from 'vitest';
import {
  buildSimulation, createManualZoomAt, findActiveZoom, sampleSimulation, type Simulation,
} from '../src/engine/simulation';
import { FIXED_DT, SPRING_PRESETS } from '../src/engine/spring';
import {
  defaultProject, type CursorFlowProject, type TelemetryEvent, type ZoomSegment,
} from '../src/types/project';

function makeProject(
  telemetry: TelemetryEvent[],
  opts: { duration?: number; zooms?: ZoomSegment[]; smoothing?: number } = {},
): CursorFlowProject {
  const p = defaultProject('Sim Test', { width: 1920, height: 1080, fps: 60, duration: opts.duration ?? 6 });
  p.telemetry = telemetry;
  p.zooms = opts.zooms ?? [];
  p.cursor.smoothing = opts.smoothing ?? 0;
  return p;
}

function makeZoom(over: Partial<ZoomSegment> = {}): ZoomSegment {
  return {
    id: 'z1', start: 1, end: 3, scale: 2, target: { x: 0.5, y: 0.5 }, keyframes: [],
    followCursor: false, followDeadzone: 0.4, springPreset: 'mellow', spring: { ...SPRING_PRESETS.mellow },
    origin: 'manual', ...over,
  };
}

function snapshots(sim: Simulation): unknown {
  return {
    ticks: sim.ticks, dt: sim.dt, duration: sim.duration,
    cursorX: Array.from(sim.cursorX), cursorY: Array.from(sim.cursorY), cursorAlpha: Array.from(sim.cursorAlpha),
    pressScale: Array.from(sim.pressScale), tiltDeg: Array.from(sim.tiltDeg), shapeIndex: Array.from(sim.shapeIndex),
    camX: Array.from(sim.camX), camY: Array.from(sim.camY), camScale: Array.from(sim.camScale),
    zoomAmount: Array.from(sim.zoomAmount), clicks: sim.clicks, keys: sim.keys, shapes: sim.shapes,
  };
}

describe('buildSimulation — determinism & table shape', () => {
  const telemetry: TelemetryEvent[] = [
    { t: 0.1, x: 0.2, y: 0.5, e: 'move', shape: 'arrow' },
    { t: 0.5, x: 0.4, y: 0.5, e: 'down', shape: 'pointer' },
    { t: 0.58, x: 0.4, y: 0.5, e: 'up', shape: 'pointer' },
    { t: 0.9, x: 0.4, y: 0.54, e: 'move', shape: 'pointer' },
    { t: 2.0, x: 0.8, y: 0.6, e: 'move', shape: 'pointer' },
    { t: 2.5, e: 'key', combo: 'Ctrl+K' },
    { t: 4.0, x: 0.8, y: 0.6, e: 'move', shape: 'arrow' },
  ];

  it('allocates one tick per 1/240 s plus two guard ticks', () => {
    const sim = buildSimulation(makeProject(telemetry));
    expect(sim.dt).toBe(FIXED_DT);
    expect(sim.duration).toBe(6);
    expect(sim.ticks).toBe(Math.ceil(6 / FIXED_DT) + 2);
    for (const arr of [sim.cursorX, sim.cursorY, sim.cursorAlpha, sim.pressScale, sim.tiltDeg, sim.camX, sim.camY, sim.camScale, sim.zoomAmount]) {
      expect(arr).toHaveLength(sim.ticks);
      for (const v of [arr[0], arr[123], arr[sim.ticks - 1]]) expect(Number.isFinite(v)).toBe(true);
    }
    expect(sim.shapeIndex).toHaveLength(sim.ticks);
  });

  it('is bit-for-bit deterministic across rebuilds', () => {
    const project = makeProject(telemetry, { zooms: [makeZoom()] });
    const a = buildSimulation(project);
    const b = buildSimulation(project);
    expect(snapshots(a)).toEqual(snapshots(b));
    for (const t of [0, 0.3, 0.55, 1.4, 2.5, 3.2, 5.9]) {
      expect(sampleSimulation(a, t)).toEqual(sampleSimulation(b, t));
    }
  });

  it('handles a project with no clips safely', () => {
    const p = makeProject([]);
    p.clips = [];
    const sim = buildSimulation(p);
    expect(sim.duration).toBeCloseTo(0.001, 6);
    expect(sim.ticks).toBe(3);
    expect(sim.hasTelemetryCursor).toBe(false);
    const f = sampleSimulation(sim, 0);
    expect(f.clipId).toBeUndefined();
    expect(f.sourceTime).toBe(0);
  });
});

describe('telemetry mapping: moves, clicks, buttons, keys, shapes', () => {
  const telemetry: TelemetryEvent[] = [
    { t: 0.1, x: 0.2, y: 0.3, e: 'move', shape: 'pointer' },
    { t: 0.5, x: 0.4, y: 0.5, e: 'down', btn: 'left', shape: 'pointer' },
    { t: 0.58, x: 0.4, y: 0.5, e: 'up', btn: 'left', shape: 'pointer' },
    { t: 1.2, x: 0.6, y: 0.5, e: 'down', btn: 'right', shape: 'context' },
    { t: 1.3, x: 0.6, y: 0.5, e: 'up', btn: 'right' },
    { t: 1.8, x: 0.6, y: 0.5, e: 'down', btn: 'middle' },
    { t: 1.9, x: 0.6, y: 0.5, e: 'up', btn: 'middle' },
    { t: 2.4, x: 0.6, y: 0.5, e: 'down', btn: 'side' as unknown as 'left' },
    { t: 2.6, e: 'key', combo: 'Ctrl+K' },
    { t: 2.8, e: 'key', combo: '' },
    { t: 3.0, e: 'wheel', x: 0.5, y: 0.5 },
    { t: 3.2, e: 'key', combo: 'Enter' },
  ];

  it('extracts clicks (left/right/middle only) with normalized shape names, sorted by time', () => {
    const sim = buildSimulation(makeProject(telemetry));
    expect(sim.clicks.map((c) => [c.t, c.btn, c.shape, c.x, c.y])).toEqual([
      [0.5, 'left', 'pointer', 0.4, 0.5],
      [1.2, 'right', 'arrow', 0.6, 0.5],
      [1.8, 'middle', 'arrow', 0.6, 0.5],
      [2.4, 'left', 'arrow', 0.6, 0.5],
    ]);
    expect(sim.keys).toEqual([
      { t: 2.6, combo: 'Ctrl+K' },
      { t: 3.2, combo: 'Enter' },
    ]);
    expect(sim.hasTelemetryCursor).toBe(true);
    expect(sim.shapes.length).toBe(8); // 1 move + 7 button events (wheel/key are not shapes)
    expect(sim.shapes.every((s) => typeof s.shape === 'string')).toBe(true);
  });

  it('samples cursor position piecewise-linearly when smoothing is 0', () => {
    const sim = buildSimulation(makeProject([
      { t: 0.2, x: 0.2, y: 0.4, e: 'move' },
      { t: 0.4, x: 0.6, y: 0.4, e: 'move' },
      { t: 1.0, x: 0.6, y: 0.8, e: 'move' },
    ]));
    const at = (t: number) => sampleSimulation(sim, t).cursor;
    expect(at(0.1).x).toBeCloseTo(0.2, 3);
    expect(at(0.1).y).toBeCloseTo(0.4, 3);
    expect(at(0.3).x).toBeCloseTo(0.4, 3);
    expect(at(0.3).y).toBeCloseTo(0.4, 3);
    // 0.7 is halfway between (0.4, (0.6,0.4)) and (1.0, (0.6,0.8)).
    expect(at(0.7).y).toBeCloseTo(0.6, 3);
    expect(at(0.7).x).toBeCloseTo(0.6, 3);
    expect(at(5.0).x).toBeCloseTo(0.6, 3);
    expect(at(5.0).y).toBeCloseTo(0.8, 3);
    expect(at(0.3).alpha).toBe(1);
  });

  it('clamps cursor coordinates into [0,1]', () => {
    const sim = buildSimulation(makeProject([
      { t: 0.1, x: -2, y: 3, e: 'move' },
      { t: 0.5, x: 5, y: -1, e: 'move' },
    ]));
    expect(sim.cursorX[0]).toBe(0);
    expect(sim.cursorY[0]).toBe(1);
    const end = sampleSimulation(sim, 1.0).cursor;
    expect(end.x).toBe(1);
    expect(end.y).toBe(0);
  });

  it('produces no cursor and alpha 0 when telemetry has no pointer samples', () => {
    const sim = buildSimulation(makeProject([{ t: 1.0, e: 'key', combo: 'Space' }]));
    expect(sim.hasTelemetryCursor).toBe(false);
    const f = sampleSimulation(sim, 2.0);
    expect(f.cursor.x).toBe(0.5);
    expect(f.cursor.y).toBe(0.5);
    expect(f.cursor.alpha).toBe(0);
    expect(sim.clicks).toEqual([]);
    expect(sim.keys).toEqual([{ t: 1.0, combo: 'Space' }]);
  });

  it('maps shapes over time and reports them via sampleSimulation', () => {
    const sim = buildSimulation(makeProject([
      { t: 0.0, x: 0.2, y: 0.2, e: 'move', shape: 'arrow' },
      { t: 1.0, x: 0.2, y: 0.2, e: 'move', shape: 'pointer' },
      { t: 2.0, x: 0.2, y: 0.2, e: 'move', shape: 'text' },
      { t: 3.0, x: 0.2, y: 0.2, e: 'move', shape: 'sizeall' },
      { t: 4.0, x: 0.2, y: 0.2, e: 'move', shape: 'wait' },
      { t: 5.0, x: 0.2, y: 0.2, e: 'move', shape: 'nonsense' },
    ]));
    const shapeAt = (t: number) => sampleSimulation(sim, t).cursor.shape;
    expect(shapeAt(0.5)).toBe('arrow');
    expect(shapeAt(1.5)).toBe('pointer');
    expect(shapeAt(2.5)).toBe('ibeam');
    expect(shapeAt(3.5)).toBe('move');
    expect(shapeAt(4.5)).toBe('wait');
    expect(shapeAt(5.5)).toBe('arrow');
  });
});

describe('idle hide', () => {
  const telemetry: TelemetryEvent[] = [
    { t: 0.2, x: 0.5, y: 0.5, e: 'move' },
    { t: 0.5, x: 0.5, y: 0.5, e: 'down' },
    { t: 0.58, x: 0.5, y: 0.5, e: 'up' },
  ];

  it('stays visible for 3 s after the last activity, fades over 300 ms, then hides', () => {
    const sim = buildSimulation(makeProject(telemetry));
    const alphaAt = (t: number) => sampleSimulation(sim, t).cursor.alpha;
    expect(alphaAt(0.3)).toBe(1);
    expect(alphaAt(0.58)).toBe(1);
    expect(alphaAt(3.0)).toBe(1);
    expect(alphaAt(3.58)).toBeCloseTo(1, 2);
    // last activity 0.58 → fade starts at 3.58; midpoint 3.73
    expect(alphaAt(3.73)).toBeCloseTo(0.5, 2);
    expect(alphaAt(4.0)).toBeLessThan(0.2);
    expect(alphaAt(4.2)).toBe(0);
    expect(alphaAt(5.9)).toBe(0);
  });

  it('never hides when idleHide is disabled', () => {
    const p = makeProject(telemetry);
    p.cursor.idleHide = false;
    const sim = buildSimulation(p);
    expect(sampleSimulation(sim, 5.5).cursor.alpha).toBe(1);
  });

  it('honours a custom idleDelay', () => {
    const p = makeProject(telemetry);
    p.cursor.idleDelay = 1.0;
    const sim = buildSimulation(p);
    expect(sampleSimulation(sim, 0.58 + 0.85).cursor.alpha).toBe(1);
    expect(sampleSimulation(sim, 0.58 + 1.15).cursor.alpha).toBeCloseTo(0.5, 2);
    expect(sampleSimulation(sim, 0.58 + 1.4).cursor.alpha).toBe(0);
  });

  it('treats keystrokes as activity (resets the idle timer)', () => {
    const sim = buildSimulation(makeProject([
      { t: 0.1, x: 0.5, y: 0.5, e: 'move' },
      { t: 2.5, e: 'key', combo: 'A' },
    ]));
    expect(sampleSimulation(sim, 4.0).cursor.alpha).toBe(1); // 1.5 s after the key
    // Without the key reset the cursor would already be hidden at 4.0 s (last move at 0.1 s).
    // With it, the 3 s idle timer starts at 2.5 s and the 300 ms fade runs 5.5 → 5.8 s.
    expect(sampleSimulation(sim, 5.65).cursor.alpha).toBeCloseTo(0.5, 2);
    expect(sampleSimulation(sim, 5.9).cursor.alpha).toBe(0);
  });
});

describe('cursor smoothing', () => {
  const telemetry: TelemetryEvent[] = [
    { t: 0.0, x: 0.1, y: 0.5, e: 'move' },
    { t: 0.5, x: 0.1, y: 0.5, e: 'move' },
    { t: 0.51, x: 0.9, y: 0.5, e: 'move' },
    { t: 1.5, x: 0.9, y: 0.5, e: 'move' },
  ];

  it('lags behind a sudden step and converges afterwards', () => {
    const raw = buildSimulation(makeProject(telemetry, { smoothing: 0 }));
    const smooth = buildSimulation(makeProject(telemetry, { smoothing: 80 }));
    const rawAt = sampleSimulation(raw, 0.6).cursor.x;
    const smoothAt = sampleSimulation(smooth, 0.6).cursor.x;
    expect(rawAt).toBeCloseTo(0.9, 3);
    expect(smoothAt).toBeGreaterThan(0.25);
    expect(smoothAt).toBeLessThan(rawAt - 0.1);
    // After the spring settles the smoothed cursor matches the raw position.
    expect(sampleSimulation(smooth, 1.45).cursor.x).toBeCloseTo(0.9, 2);
    expect(sampleSimulation(smooth, 0.25).cursor.x).toBeCloseTo(0.1, 3);
  });

  it('smoothing 100 reacts faster than smoothing 25', () => {
    const slow = buildSimulation(makeProject(telemetry, { smoothing: 25 }));
    const fast = buildSimulation(makeProject(telemetry, { smoothing: 100 }));
    const xSlow = sampleSimulation(slow, 0.6).cursor.x;
    const xFast = sampleSimulation(fast, 0.6).cursor.x;
    expect(xFast).toBeGreaterThan(xSlow);
  });
});

describe('cursor tilt', () => {
  it('tilts with velocity clamp(vx * 0.08, ±14°) and goes flat when tilt is disabled', () => {
    const moving: TelemetryEvent[] = [
      { t: 0.0, x: 0.1, y: 0.5, e: 'move' },
      { t: 0.1, x: 0.5, y: 0.5, e: 'move' },
      { t: 0.5, x: 0.5, y: 0.5, e: 'move' },
    ];
    const sim = buildSimulation(makeProject(moving));
    // 0.4 over 0.1 s → vx = 4 → tilt = 0.32°
    expect(sampleSimulation(sim, 0.05).cursor.tilt).toBeCloseTo(0.32, 2);
    expect(sampleSimulation(sim, 0.3).cursor.tilt).toBeCloseTo(0, 2);

    const off = makeProject(moving);
    off.cursor.tilt = false;
    expect(Math.max(...Array.from(buildSimulation(off).tiltDeg))).toBe(0);

    // Single-tick jumps of 0.9 across 1/240 s (events aligned to tick boundaries) → |vx| = 216 → clamped to ±14°.
    const jump: TelemetryEvent[] = [
      { t: 47 * FIXED_DT, x: 0.05, y: 0.5, e: 'move' },
      { t: 48 * FIXED_DT, x: 0.95, y: 0.5, e: 'move' },
      { t: 49 * FIXED_DT, x: 0.05, y: 0.5, e: 'move' },
      { t: 100 * FIXED_DT, x: 0.05, y: 0.5, e: 'move' },
    ];
    const extreme = buildSimulation(makeProject(jump));
    let maxTilt = -Infinity;
    let minTilt = Infinity;
    for (const v of Array.from(extreme.tiltDeg)) { maxTilt = Math.max(maxTilt, v); minTilt = Math.min(minTilt, v); }
    expect(maxTilt).toBeCloseTo(14, 3);
    expect(minTilt).toBeCloseTo(-14, 3);
  });
});

describe('press-scale spring + click ripples', () => {
  const telemetry: TelemetryEvent[] = [
    { t: 0.1, x: 0.5, y: 0.5, e: 'move' },
    { t: 0.5, x: 0.5, y: 0.5, e: 'down', btn: 'left' },
    { t: 0.67, x: 0.5, y: 0.5, e: 'up', btn: 'left' },
  ];

  it('dips toward 0.8 while pressed and springs back to 1.0', () => {
    const sim = buildSimulation(makeProject(telemetry));
    const scaleAt = (t: number) => sampleSimulation(sim, t).cursor.scale;
    expect(scaleAt(0.3)).toBeCloseTo(1, 3);
    expect(scaleAt(0.585)).toBeLessThan(0.92);
    expect(scaleAt(0.585)).toBeGreaterThan(0.74);
    expect(scaleAt(0.67)).toBeLessThan(0.9);
    expect(scaleAt(1.4)).toBeCloseTo(1, 2);
  });

  it('uses the 0.11 s fallback press interval when no button-up event exists', () => {
    const sim = buildSimulation(makeProject([
      { t: 0.1, x: 0.5, y: 0.5, e: 'move' },
      { t: 0.5, x: 0.5, y: 0.5, e: 'down', btn: 'left' },
    ]));
    // pressed until 0.61 s, then released
    expect(sampleSimulation(sim, 0.55).cursor.scale).toBeLessThan(0.95);
    expect(sampleSimulation(sim, 1.3).cursor.scale).toBeCloseTo(1, 2);
  });

  it('returns scale 1 when pressScale is disabled', () => {
    const p = makeProject(telemetry);
    p.cursor.pressScale = false;
    const sim = buildSimulation(p);
    expect(sampleSimulation(sim, 0.585).cursor.scale).toBe(1);
  });

  it('emits ripples for 0.52 s from each click, oldest first', () => {
    const sim = buildSimulation(makeProject([
      ...telemetry,
      { t: 0.62, x: 0.3, y: 0.7, e: 'down', btn: 'left' },
    ]));
    const atClick = sampleSimulation(sim, 0.5).ripples;
    expect(atClick).toHaveLength(1);
    expect(atClick[0]).toMatchObject({ x: 0.5, y: 0.5, btn: 'left', progress: 0, radius: 0.16, alpha: 1 });

    const both = sampleSimulation(sim, 0.7).ripples;
    expect(both).toHaveLength(2);
    expect(both[0].x).toBe(0.5);
    expect(both[1].x).toBe(0.3);
    expect(both[0].radius).toBeGreaterThan(both[1].radius);
    expect(both[0].alpha).toBeLessThan(both[1].alpha);

    // First click ripple has expired by 0.5 + 0.52, second still alive until 0.62 + 0.52.
    const late = sampleSimulation(sim, 1.05).ripples;
    expect(late).toHaveLength(1);
    expect(late[0].x).toBe(0.3);
    expect(sampleSimulation(sim, 1.2).ripples).toEqual([]);
  });

  it('emits no ripples when clickRipple is disabled', () => {
    const p = makeProject(telemetry);
    p.cursor.clickRipple = false;
    expect(sampleSimulation(buildSimulation(p), 0.55).ripples).toEqual([]);
  });
});

describe('keystroke HUD', () => {
  const telemetry: TelemetryEvent[] = [
    { t: 1.0, e: 'key', combo: 'Ctrl+K' },
    { t: 3.0, e: 'key', combo: 'Ctrl+S' },
  ];

  it('fades in, holds, and fades out within the configured duration', () => {
    const p = makeProject(telemetry);
    p.keystrokeHud = { enabled: true, position: 'bottom', duration: 1.4 };
    const sim = buildSimulation(p);
    expect(sampleSimulation(sim, 0.95).keystroke).toBeUndefined();
    const inFade = sampleSimulation(sim, 1.05).keystroke!;
    expect(inFade.combo).toBe('Ctrl+K');
    expect(inFade.age).toBeCloseTo(0.05, 2);
    expect(inFade.alpha).toBeCloseTo(0.05 / 0.14, 2);
    expect(sampleSimulation(sim, 1.3).keystroke!.alpha).toBe(1);
    expect(sampleSimulation(sim, 2.2).keystroke!.alpha).toBeCloseTo(0.2 / 0.24, 2);
    expect(sampleSimulation(sim, 2.45).keystroke).toBeUndefined();
    expect(sampleSimulation(sim, 3.05).keystroke!.combo).toBe('Ctrl+S');
  });

  it('shows nothing when the HUD is disabled', () => {
    const p = makeProject(telemetry);
    p.keystrokeHud.enabled = false;
    expect(sampleSimulation(buildSimulation(p), 1.3).keystroke).toBeUndefined();
  });
});

describe('zoom camera physics', () => {
  const staticCursor: TelemetryEvent[] = [{ t: 0, x: 0.5, y: 0.5, e: 'move' }];

  it('zooms in with the mellow spring, holds the target, then returns to 1×', () => {
    const sim = buildSimulation(makeProject(staticCursor, { zooms: [makeZoom({ target: { x: 0.25, y: 0.5 } })] }));
    expect(sampleSimulation(sim, 0.2).camera.scale).toBeCloseTo(1, 3);
    expect(sampleSimulation(sim, 0.2).camera.zoomAmount).toBeCloseTo(0, 3);

    const mid = sampleSimulation(sim, 2.0).camera;
    expect(mid.scale).toBeCloseTo(2, 2);
    expect(mid.cx).toBeCloseTo(0.25, 2);
    expect(mid.cy).toBeCloseTo(0.5, 2);
    expect(mid.zoomAmount).toBeCloseTo(1, 2);
    expect(sampleSimulation(sim, 2.0).activeZoomId).toBe('z1');

    // Mid-zoom-in is still animating (not an instant cut).
    const rising = sampleSimulation(sim, 1.08).camera.scale;
    expect(rising).toBeGreaterThan(1);
    expect(rising).toBeLessThan(1.95);

    // After the segment ends the camera eases back to 1×.
    expect(sampleSimulation(sim, 3.01).activeZoomId).toBeUndefined();
    const easing = sampleSimulation(sim, 3.35).camera.scale;
    expect(easing).toBeGreaterThan(1.01);
    expect(easing).toBeLessThan(1.95);
    expect(sampleSimulation(sim, 5.5).camera.scale).toBeCloseTo(1, 2);
    expect(sampleSimulation(sim, 5.5).camera.cx).toBeCloseTo(0.5, 2);
  });

  it('clamps the camera center to the screen bounds and the scale to [1, 4]', () => {
    const sim = buildSimulation(makeProject(staticCursor, {
      zooms: [makeZoom({ scale: 3.5, target: { x: 0.98, y: 0.02 } })],
    }));
    const cam = sampleSimulation(sim, 2.0).camera;
    expect(cam.scale).toBeCloseTo(3.5, 2);
    expect(cam.cx).toBeCloseTo(1 - 0.5 / 3.5, 2);
    expect(cam.cy).toBeCloseTo(0.5 / 3.5, 2);
    expect(sim.camScale.every((s) => s >= 1 && s <= 4)).toBe(true);
  });

  it('keeps the camera center inside the valid bounds on every single tick', () => {
    const sim = buildSimulation(makeProject(staticCursor, {
      zooms: [
        makeZoom({ id: 'a', start: 0.5, end: 2.5, scale: 2.5, target: { x: 0.1, y: 0.1 } }),
        makeZoom({ id: 'b', start: 2.5, end: 4.0, scale: 3.0, target: { x: 0.9, y: 0.9 }, springPreset: 'rapid', spring: { ...SPRING_PRESETS.rapid } }),
      ],
    }));
    for (let i = 0; i < sim.ticks; i++) {
      const s = sim.camScale[i];
      const half = 0.5 / s;
      expect(sim.camX[i]).toBeGreaterThanOrEqual(half - 1e-4);
      expect(sim.camX[i]).toBeLessThanOrEqual(1 - half + 1e-4);
      expect(sim.camY[i]).toBeGreaterThanOrEqual(half - 1e-4);
      expect(sim.camY[i]).toBeLessThanOrEqual(1 - half + 1e-4);
      expect(sim.zoomAmount[i]).toBeGreaterThanOrEqual(0);
      expect(sim.zoomAmount[i]).toBeLessThanOrEqual(1);
    }
  });

  it('transitions smoothly between back-to-back zooms without teleporting', () => {
    const sim = buildSimulation(makeProject(staticCursor, {
      zooms: [
        makeZoom({ id: 'a', start: 1, end: 2.5, scale: 2, target: { x: 0.25, y: 0.25 } }),
        makeZoom({ id: 'b', start: 2.5, end: 5, scale: 2.5, target: { x: 0.75, y: 0.75 } }),
      ],
    }));
    expect(sampleSimulation(sim, 2.4).camera.cx).toBeCloseTo(0.25, 2);
    const switching = sampleSimulation(sim, 2.8).camera;
    expect(switching.cx).toBeGreaterThan(0.25);
    expect(switching.cx).toBeLessThan(0.75);
    expect(sampleSimulation(sim, 4.8).camera.cx).toBeCloseTo(0.75, 2);
    expect(sampleSimulation(sim, 4.8).camera.scale).toBeCloseTo(2.5, 2);
    let maxStep = 0;
    for (let i = 1; i < sim.ticks; i++) {
      maxStep = Math.max(maxStep, Math.abs(sim.camX[i] - sim.camX[i - 1]), Math.abs(sim.camScale[i] - sim.camScale[i - 1]));
    }
    // A cut/teleport would move 0.5 in a single tick; a spring moves at most a few percent per 1/240 s.
    expect(maxStep).toBeLessThan(0.05);
  });

  it('follows the cursor only when it exits the 40% inner deadzone', () => {
    const p = makeProject([
      { t: 0.0, x: 0.5, y: 0.5, e: 'move' },
      { t: 2.0, x: 0.5, y: 0.5, e: 'move' },
      { t: 2.3, x: 0.9, y: 0.5, e: 'move' },
      { t: 5.5, x: 0.9, y: 0.5, e: 'move' },
    ], {
      zooms: [makeZoom({
        id: 'follow', start: 0.5, end: 5.5, scale: 2, target: { x: 0.5, y: 0.5 },
        keyframes: [{ t: 0.5, x: 0.5, y: 0.5 }], followCursor: true, followDeadzone: 0.4,
      })],
    });
    const sim = buildSimulation(p);
    // Cursor still inside the deadzone → camera stays centered.
    expect(sampleSimulation(sim, 1.8).camera.cx).toBeCloseTo(0.5, 2);
    expect(sampleSimulation(sim, 2.0).camera.cx).toBeCloseTo(0.5, 2);
    // Cursor moved to 0.9 → desired center 0.9 - 0.1 = 0.8, clamped to 0.75 at 2×.
    const followed = sampleSimulation(sim, 4.8).camera;
    expect(followed.cx).toBeGreaterThan(0.73);
    expect(followed.cx).toBeLessThanOrEqual(0.75 + 1e-3);
    expect(followed.cy).toBeCloseTo(0.5, 2);
    // The cursor remains on screen under the followed camera.
    const frame = sampleSimulation(sim, 4.8);
    expect(frame.cursor.x - frame.camera.cx).toBeLessThanOrEqual(0.5 / frame.camera.scale + 1e-3);
  });

  it('a fixed (non-follow) zoom ignores cursor movement', () => {
    const sim = buildSimulation(makeProject([
      { t: 0.0, x: 0.5, y: 0.5, e: 'move' },
      { t: 1.2, x: 0.92, y: 0.1, e: 'move' },
      { t: 2.0, x: 0.92, y: 0.1, e: 'move' },
    ], { zooms: [makeZoom({ target: { x: 0.55, y: 0.45 }, followCursor: false })] }));
    const cam = sampleSimulation(sim, 2.0).camera;
    expect(cam.cx).toBeCloseTo(0.55, 2);
    expect(cam.cy).toBeCloseTo(0.45, 2);
  });

  it('uses the project default spring for the initial fade-in and the zoom spring while active', () => {
    const p = makeProject(staticCursor, { zooms: [makeZoom({ springPreset: 'slow', spring: { ...SPRING_PRESETS.slow } })] });
    p.camera.defaultSpring = 'rapid';
    const slowSim = buildSimulation(p);
    const q = makeProject(staticCursor, { zooms: [makeZoom({ springPreset: 'rapid', spring: { ...SPRING_PRESETS.rapid } })] });
    q.camera.defaultSpring = 'rapid';
    const rapidSim = buildSimulation(q);
    // Compare how far each spring has travelled 60 ms into the zoom.
    const slowScale = sampleSimulation(slowSim, 1.06).camera.scale;
    const rapidScale = sampleSimulation(rapidSim, 1.06).camera.scale;
    expect(rapidScale).toBeGreaterThan(slowScale);
  });
});

describe('clip / speed mapping of telemetry', () => {
  it('maps source-time telemetry through split clips and speed changes', () => {
    const p = defaultProject('Clips', { width: 1920, height: 1080, fps: 60, duration: 6 });
    p.cursor.smoothing = 0;
    p.clips = [
      { id: 'a', asset: 'screen.webm', sourceIn: 0, sourceOut: 4, speed: 2 }, // timeline [0, 2)
      { id: 'b', asset: 'screen.webm', sourceIn: 4, sourceOut: 6, speed: 1 }, // timeline [2, 4)
    ];
    p.telemetry = [
      { t: 0.5, x: 0.2, y: 0.2, e: 'move' },
      { t: 2.0, x: 0.5, y: 0.5, e: 'down', btn: 'left' },
      { t: 2.05, x: 0.5, y: 0.5, e: 'up', btn: 'left' },
      { t: 4.5, x: 0.7, y: 0.7, e: 'down', btn: 'left' },
      { t: 5.0, x: 0.8, y: 0.8, e: 'move' },
      { t: 2.5, e: 'key', combo: 'S' },
    ];
    const sim = buildSimulation(p);
    expect(sim.duration).toBeCloseTo(4, 6);
    // source 2.0 → clip a → 2.0 / 2 = 1.0; source 4.5 → clip b → 2 + (4.5-4) = 2.5
    expect(sim.clicks.map((c) => [Number(c.t.toFixed(4)), c.x])).toEqual([[1, 0.5], [2.5, 0.7]]);
    expect(sim.keys).toEqual([{ t: 1.25, combo: 'S' }]);

    // Cursor at timeline 0.25 comes from source 0.5.
    expect(sampleSimulation(sim, 0.25).cursor.x).toBeCloseTo(0.2, 2);
    expect(sampleSimulation(sim, 0.25).sourceTime).toBeCloseTo(0.5, 3);
    expect(sampleSimulation(sim, 1.0).sourceTime).toBeCloseTo(2.0, 3);
    expect(sampleSimulation(sim, 3.0).sourceTime).toBeCloseTo(5.0, 3);
    expect(sampleSimulation(sim, 3.0).clipId).toBe('b');
    // Between source 2.05 (→ tl 1.025) and source 4.5 (→ tl 2.5) the cursor interpolates across the clip boundary.
    const before = sampleSimulation(sim, 1.5).cursor.x;
    expect(before).toBeGreaterThan(0.5);
    expect(before).toBeLessThan(0.7);
  });

  it('duplicates events when the same source range appears in two clips', () => {
    const p = defaultProject('Dup', { width: 1920, height: 1080, fps: 60, duration: 2 });
    p.clips = [
      { id: 'a', asset: 'screen.webm', sourceIn: 0, sourceOut: 2, speed: 1 },
      { id: 'b', asset: 'screen.webm', sourceIn: 0, sourceOut: 2, speed: 1 },
    ];
    p.telemetry = [{ t: 0.5, x: 0.4, y: 0.4, e: 'down', btn: 'left' }];
    const sim = buildSimulation(p);
    expect(sim.duration).toBeCloseTo(4, 6);
    expect(sim.clicks.map((c) => Number(c.t.toFixed(3)))).toEqual([0.5, 2.5]);
  });
});

describe('findActiveZoom & createManualZoomAt', () => {
  const zooms: ZoomSegment[] = [
    makeZoom({ id: 'a', start: 1, end: 3 }),
    makeZoom({ id: 'b', start: 3, end: 4 }),
    makeZoom({ id: 'c', start: 5, end: 6 }),
  ];

  it('finds the active zoom on inclusive boundaries', () => {
    expect(findActiveZoom(zooms, 0.99)).toBeNull();
    expect(findActiveZoom(zooms, 1)?.id).toBe('a');
    expect(findActiveZoom(zooms, 2.99)?.id).toBe('a');
    expect(findActiveZoom(zooms, 3)?.id).toBe('b'); // last matching wins
    expect(findActiveZoom(zooms, 4.5)).toBeNull();
    expect(findActiveZoom(zooms, 5.5)?.id).toBe('c');
    expect(findActiveZoom(zooms, 6)?.id).toBe('c');
    expect(findActiveZoom(zooms, 6.01)).toBeNull();
    expect(findActiveZoom([], 2)).toBeNull();
  });

  it('creates a 2 s manual zoom anchored at the playhead with a clamped target', () => {
    const p = defaultProject('Manual', { width: 1920, height: 1080, fps: 60, duration: 6 });
    const z = createManualZoomAt(1.0, { x: 0.05, y: 0.95 }, p);
    expect(z.id).toMatch(/^zoom_/);
    expect(z.start).toBe(1);
    expect(z.end).toBe(3);
    expect(z.scale).toBe(2);
    expect(z.target).toEqual({ x: 0.25, y: 0.75 });
    expect(z.keyframes).toEqual([{ t: 1, x: 0.05, y: 0.95 }]);
    expect(z.followCursor).toBe(true);
    expect(z.followDeadzone).toBe(0.4);
    expect(z.springPreset).toBe('mellow');
    expect(z.spring).toEqual(SPRING_PRESETS.mellow);
    expect(z.origin).toBe('manual');
  });

  it('clamps to the timeline end and honours camera defaults', () => {
    const p = defaultProject('Manual', { width: 1920, height: 1080, fps: 60, duration: 6 });
    const late = createManualZoomAt(5.95, { x: 0.5, y: 0.5 }, p);
    expect(late.start).toBeCloseTo(5.7, 6);
    expect(late.end).toBe(6);
    expect(late.end - late.start).toBeGreaterThanOrEqual(0.3 - 1e-6);

    p.camera.defaultScale = 9;
    p.camera.defaultSpring = 'quick';
    const strong = createManualZoomAt(2, { x: 0.5, y: 0.5 }, p);
    expect(strong.scale).toBe(3.5);
    expect(strong.springPreset).toBe('quick');
    expect(strong.spring).toEqual(SPRING_PRESETS.quick);

    p.camera.defaultSpring = 'custom';
    expect(createManualZoomAt(2, { x: 0.5, y: 0.5 }, p).springPreset).toBe('mellow');

    const full = createManualZoomAt(0, { x: 0.5, y: 0.5 }, p, 10);
    expect(full.end).toBe(6);
  });
});

describe('sampleSimulation guards', () => {
  it('clamps out-of-range / non-finite sample times', () => {
    const sim = buildSimulation(makeProject([
      { t: 0.0, x: 0.3, y: 0.3, e: 'move' },
      { t: 1.5, x: 0.7, y: 0.7, e: 'move' },
    ], { duration: 2 }));
    const a = sampleSimulation(sim, -5);
    const b = sampleSimulation(sim, 0);
    expect(a.time).toBe(0);
    expect(a.cursor.x).toBeCloseTo(b.cursor.x, 6);
    const end = sampleSimulation(sim, 999);
    expect(end.time).toBe(2);
    expect(end.cursor.x).toBeCloseTo(0.7, 3);
    expect(Number.isFinite(sampleSimulation(sim, Number.NaN).cursor.x)).toBe(true);
  });
});
