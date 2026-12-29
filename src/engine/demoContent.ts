// Pure, deterministic content generators for the bundled Sample Demo project.
// No DOM / Electron imports here so Vitest can verify telemetry and audio offline.
import {
  defaultProject, type CursorFlowProject, type CursorShape, type TelemetryEvent,
} from '../types/project';
import { generateAutoZoomSegments } from './autoZoom';

export const DEMO_WIDTH = 1920;
export const DEMO_HEIGHT = 1080;
export const DEMO_FPS = 60;
export const DEMO_DURATION = 6.0;
export const DEMO_SAMPLE_RATE = 48000;

/** Normalized click targets used by both the synthetic UI painter and the telemetry script. */
export const DEMO_TARGETS = {
  navLayers: { x: 0.09375, y: 0.2778 },
  navAssets: { x: 0.09375, y: 0.3389 },
  navStyles: { x: 0.09375, y: 0.40 },
  presentButton: { x: 0.823, y: 0.0574 },
  loopButton: { x: 0.732, y: 0.741 },
  motionButton: { x: 0.732, y: 0.79 },
  notes: { x: 0.735, y: 0.44 },
  chart: { x: 0.52, y: 0.56 },
  sidebarEdge: { x: 0.181, y: 0.52 },
} as const;

export const DEMO_CLICK_TIMES = {
  layers: 0.42,
  assets: 0.70,
  styles: 1.06,
  present: 2.95,
  loop: 4.85,
  motion: 5.15,
} as const;

export const DEMO_KEY_TIMES = {
  palette: 0.66,
  present: 2.30,
  confirm: 3.42,
  save: 5.32,
} as const;

type Waypoint = { t: number; x: number; y: number; shape: CursorShape };

const WAYPOINTS: Waypoint[] = [
  { t: 0.00, x: 0.43, y: 0.64, shape: 'arrow' },
  { t: 0.10, x: 0.43, y: 0.64, shape: 'arrow' },
  { t: 0.40, x: DEMO_TARGETS.navLayers.x, y: DEMO_TARGETS.navLayers.y, shape: 'pointer' },
  { t: 0.60, x: DEMO_TARGETS.navLayers.x, y: DEMO_TARGETS.navLayers.y, shape: 'pointer' },
  { t: 0.66, x: DEMO_TARGETS.navAssets.x, y: DEMO_TARGETS.navAssets.y, shape: 'pointer' },
  { t: 0.80, x: DEMO_TARGETS.navAssets.x, y: DEMO_TARGETS.navAssets.y, shape: 'pointer' },
  { t: 0.86, x: DEMO_TARGETS.navStyles.x, y: DEMO_TARGETS.navStyles.y, shape: 'pointer' },
  { t: 1.22, x: DEMO_TARGETS.navStyles.x, y: DEMO_TARGETS.navStyles.y, shape: 'pointer' },
  { t: 1.68, x: DEMO_TARGETS.notes.x, y: DEMO_TARGETS.notes.y, shape: 'ibeam' },
  { t: 2.02, x: DEMO_TARGETS.notes.x, y: DEMO_TARGETS.notes.y, shape: 'ibeam' },
  { t: 2.18, x: DEMO_TARGETS.sidebarEdge.x, y: DEMO_TARGETS.sidebarEdge.y, shape: 'resize_ew' },
  { t: 2.40, x: DEMO_TARGETS.sidebarEdge.x, y: DEMO_TARGETS.sidebarEdge.y, shape: 'resize_ew' },
  { t: 2.56, x: DEMO_TARGETS.chart.x, y: DEMO_TARGETS.chart.y, shape: 'crosshair' },
  { t: 2.74, x: DEMO_TARGETS.chart.x, y: DEMO_TARGETS.chart.y, shape: 'crosshair' },
  { t: 2.92, x: DEMO_TARGETS.presentButton.x, y: DEMO_TARGETS.presentButton.y, shape: 'pointer' },
  { t: 3.04, x: DEMO_TARGETS.presentButton.x, y: DEMO_TARGETS.presentButton.y, shape: 'wait' },
  { t: 3.55, x: DEMO_TARGETS.presentButton.x, y: DEMO_TARGETS.presentButton.y, shape: 'wait' },
  { t: 3.72, x: 0.83, y: 0.14, shape: 'pointer' },
  { t: 4.50, x: DEMO_TARGETS.loopButton.x, y: DEMO_TARGETS.loopButton.y, shape: 'pointer' },
  { t: 4.98, x: DEMO_TARGETS.loopButton.x, y: DEMO_TARGETS.loopButton.y, shape: 'pointer' },
  { t: 5.04, x: DEMO_TARGETS.motionButton.x, y: DEMO_TARGETS.motionButton.y, shape: 'pointer' },
  { t: 5.30, x: DEMO_TARGETS.motionButton.x, y: DEMO_TARGETS.motionButton.y, shape: 'pointer' },
  { t: 5.82, x: 0.50, y: 0.62, shape: 'arrow' },
  { t: 6.00, x: 0.50, y: 0.62, shape: 'arrow' },
];

export interface DemoClickDef {
  t: number;
  x: number;
  y: number;
  btn: 'left' | 'right' | 'middle';
  shape: CursorShape;
}

export const DEMO_CLICKS: DemoClickDef[] = [
  { t: DEMO_CLICK_TIMES.layers, ...DEMO_TARGETS.navLayers, btn: 'left', shape: 'pointer' },
  { t: DEMO_CLICK_TIMES.assets, ...DEMO_TARGETS.navAssets, btn: 'left', shape: 'pointer' },
  { t: DEMO_CLICK_TIMES.styles, ...DEMO_TARGETS.navStyles, btn: 'left', shape: 'pointer' },
  { t: DEMO_CLICK_TIMES.present, ...DEMO_TARGETS.presentButton, btn: 'left', shape: 'pointer' },
  { t: DEMO_CLICK_TIMES.loop, ...DEMO_TARGETS.loopButton, btn: 'left', shape: 'pointer' },
  { t: DEMO_CLICK_TIMES.motion, ...DEMO_TARGETS.motionButton, btn: 'left', shape: 'pointer' },
];

export const DEMO_KEYS: Array<{ t: number; combo: string }> = [
  { t: DEMO_KEY_TIMES.palette, combo: 'Ctrl+K' },
  { t: DEMO_KEY_TIMES.present, combo: 'Ctrl+Shift+P' },
  { t: DEMO_KEY_TIMES.confirm, combo: 'Enter' },
  { t: DEMO_KEY_TIMES.save, combo: 'Ctrl+S' },
];

function smootherStep(p: number): number {
  const t = Math.min(1, Math.max(0, p));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Cursor position/shape at an arbitrary demo time (used by the mock UI hover effects too). */
export function demoPointerAt(t: number): { x: number; y: number; shape: CursorShape } {
  if (t <= WAYPOINTS[0].t) return { x: WAYPOINTS[0].x, y: WAYPOINTS[0].y, shape: WAYPOINTS[0].shape };
  for (let i = 0; i < WAYPOINTS.length - 1; i++) {
    const a = WAYPOINTS[i];
    const b = WAYPOINTS[i + 1];
    if (t >= a.t && t <= b.t) {
      const k = b.t > a.t ? smootherStep((t - a.t) / (b.t - a.t)) : 1;
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, shape: b.shape };
    }
  }
  const last = WAYPOINTS[WAYPOINTS.length - 1];
  return { x: last.x, y: last.y, shape: last.shape };
}

/** Deterministic sample telemetry: ~30 Hz interpolated moves + 6 clicks + 4 key combos. */
export function buildDemoTelemetry(): TelemetryEvent[] {
  const events: TelemetryEvent[] = [];
  const moveHz = 30;
  const steps = Math.round(DEMO_DURATION * moveHz);
  const round4 = (v: number) => Math.round(v * 10000) / 10000;
  const lastEmitted = new Map<string, number>();
  for (let i = 0; i <= steps; i++) {
    const t = Math.round((i / moveHz) * 1000) / 1000;
    const p = demoPointerAt(t);
    const prev = lastEmitted.get('pos');
    if (prev === undefined || Math.abs(prev - p.x) > 1e-4 || Math.abs((lastEmitted.get('y') ?? 9) - p.y) > 1e-4) {
      events.push({ t, x: round4(Math.min(1, Math.max(0, p.x))), y: round4(Math.min(1, Math.max(0, p.y))), e: 'move', shape: p.shape });
      lastEmitted.set('pos', p.x);
      lastEmitted.set('y', p.y);
    }
  }
  for (const c of DEMO_CLICKS) {
    const hold = 0.085;
    events.push({ t: c.t, x: c.x, y: c.y, e: 'down', btn: c.btn, shape: c.shape });
    events.push({ t: Math.round((c.t + hold) * 1000) / 1000, x: c.x, y: c.y, e: 'up', btn: c.btn, shape: c.shape });
    events.push({ t: Math.round((c.t + hold + 0.02) * 1000) / 1000, x: c.x, y: c.y, e: 'move', shape: c.shape });
  }
  for (const k of DEMO_KEYS) events.push({ t: k.t, e: 'key', combo: k.combo });
  events.sort((a, b) => a.t - b.t);
  return events;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fadeEnvelope(t: number, duration: number, fadeIn = 0.25, fadeOut = 0.45): number {
  const a = Math.min(1, Math.max(0, t / fadeIn));
  const b = Math.min(1, Math.max(0, (duration - t) / fadeOut));
  return Math.min(a, b);
}

function syllableEnvelope(t: number, start: number, end: number, seed: number): number {
  if (t < start || t > end) return 0;
  const local = t - start;
  const span = end - start;
  const edge = Math.min(1, local / 0.06, (span - local) / 0.09);
  const syllable = 0.55 + 0.45 * Math.sin(local * Math.PI * 2 * 3.2 + seed);
  const gate = Math.pow(Math.sin(local * Math.PI * 2 * 1.6 + seed * 0.7) * 0.5 + 0.5, 1.4);
  return Math.max(0, edge) * (0.35 + 0.65 * gate) * (0.7 + 0.3 * syllable);
}

/**
 * Synthesizes original royalty-free demo audio:
 *  - system: warm pad chord + soft UI click ticks at click times + gentle whoosh on zoom blocks
 *  - mic: speech-like formant murmur following a phrase rhythm (no real words / no samples)
 */
export function synthesizeDemoAudio(sampleRate = DEMO_SAMPLE_RATE): { system: Float32Array; mic: Float32Array; sampleRate: number; duration: number } {
  const n = Math.round(DEMO_DURATION * sampleRate);
  const system = new Float32Array(n);
  const mic = new Float32Array(n);
  const rnd = mulberry32(0xc0ffee);
  const chord = [110.0, 164.81, 196.0, 261.63, 329.63]; // A minor 7 spread
  const chordGains = [0.34, 0.26, 0.2, 0.16, 0.1];
  const clicks = DEMO_CLICKS.map((c) => c.t);
  const zoomStarts = [0.07, 2.6, 4.5];
  const phrases: Array<[number, number, number]> = [
    [0.25, 1.25, 0.3], [1.65, 2.55, 1.7], [3.0, 3.95, 0.9], [4.25, 5.2, 2.4], [5.4, 5.85, 0.4],
  ];
  const formants = [520, 1480, 2480, 3320];
  const formantGains = [0.5, 0.32, 0.14, 0.06];

  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const env = fadeEnvelope(t, DEMO_DURATION);

    // ── System bed: slow-detuned pad through soft LFOs ──
    let pad = 0;
    for (let c = 0; c < chord.length; c++) {
      const f = chord[c];
      const detune = 1 + 0.0035 * Math.sin(t * 0.9 + c * 1.7);
      const lfo = 0.72 + 0.28 * Math.sin(t * (0.65 + c * 0.13) * Math.PI + c);
      pad += chordGains[c] * lfo * (
        Math.sin(2 * Math.PI * f * detune * t) * 0.72
        + Math.sin(2 * Math.PI * f * 2 * t + 0.4 * c) * 0.16
        + Math.sin(2 * Math.PI * f * 0.5 * t + 0.2) * 0.12
      );
    }
    // Gentle filtered-noise air layer (deterministic).
    const air = (rnd() - 0.5) * 0.035;
    let sys = (pad * 0.21 + air * (0.6 + 0.4 * Math.sin(t * 1.3))) * env;

    // Soft click ticks.
    for (const ct of clicks) {
      const dt = t - ct;
      if (dt >= 0 && dt < 0.09) {
        const e = Math.exp(-dt * 52);
        sys += Math.sin(2 * Math.PI * 1180 * dt) * 0.11 * e + Math.sin(2 * Math.PI * 2360 * dt) * 0.04 * e;
      }
    }
    // Zoom whooshes (band-limited rising noise-ish sine cluster).
    for (const zs of zoomStarts) {
      const dt = t - zs;
      if (dt >= 0 && dt < 0.42) {
        const p = dt / 0.42;
        const sw = Math.sin(Math.PI * p);
        const f = 280 + 520 * p * p;
        sys += Math.sin(2 * Math.PI * f * dt + 1.2 * Math.sin(2 * Math.PI * 6 * dt)) * 0.045 * sw;
      }
    }
    // Bass root pulse.
    sys += Math.sin(2 * Math.PI * 55 * t) * 0.07 * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.5 * t)) * env;
    system[i] = Math.max(-1, Math.min(1, sys));

    // ── Mic: narration-like formant babble ──
    let voiceEnv = 0;
    let phraseIdx = -1;
    for (let p = 0; p < phrases.length; p++) {
      const e = syllableEnvelope(t, phrases[p][0], phrases[p][1], phrases[p][2]);
      if (e > voiceEnv) { voiceEnv = e; phraseIdx = p; }
    }
    let v = 0;
    if (voiceEnv > 0.0005) {
      const pitch = 132 + 14 * Math.sin(t * 2.1) + 5 * Math.sin(t * 7.3) + phraseIdx * 2.5;
      const phase = 2 * Math.PI * pitch * t;
      // Glottal-like harmonic stack.
      const glottal = Math.sin(phase) * 0.6 + Math.sin(phase * 2) * 0.25 + Math.sin(phase * 3) * 0.12 + Math.sin(phase * 4) * 0.06;
      const fShift = 1 + 0.1 * Math.sin(t * 5.3) + 0.04 * Math.sin(t * 13.1);
      let formant = 0;
      for (let k = 0; k < formants.length; k++) {
        formant += formantGains[k] * Math.sin(2 * Math.PI * formants[k] * fShift * t + k * 1.1) * (0.65 + 0.35 * Math.sin(t * 4.2 + k));
      }
      v = (glottal * 0.34 + formant * 0.55) * voiceEnv;
    }
    mic[i] = Math.max(-1, Math.min(1, v * 0.3 * env));
  }
  return { system, mic, sampleRate, duration: DEMO_DURATION };
}

/** Builds the full Sample Demo project (3 auto-zoom segments, placeholder webcam, HUD enabled). */
export function buildDemoProject(): CursorFlowProject {
  const project = defaultProject('Sample Demo', { width: DEMO_WIDTH, height: DEMO_HEIGHT, fps: DEMO_FPS, duration: DEMO_DURATION });
  const telemetry = buildDemoTelemetry();
  project.telemetry = telemetry;
  project.clips = [{ ...project.clips[0], sourceIn: 0, sourceOut: DEMO_DURATION, speed: 1 }];
  project.assets = { screen: 'screen.webm', system: 'system.wav', mic: 'mic.wav' };
  project.camera = { defaultSpring: 'mellow', defaultScale: 2.0, motionBlur: 0.65 };
  project.webcam = { enabled: true, corner: 'br', shape: 'circle', size: 0.2, autoShrink: true, mirrored: true };
  project.keystrokeHud = { enabled: true, position: 'bottom', duration: 1.5 };
  project.audio = {
    system: { mute: false, volume: 0.75 },
    mic: { mute: false, volume: 0.7, noiseGate: true, gateThreshold: 0.018 },
  };
  project.demo = { placeholderWebcam: true, synthetic: true };
  const clicks = DEMO_CLICKS.map((c) => ({ t: c.t, x: c.x, y: c.y }));
  project.zooms = generateAutoZoomSegments(clicks, DEMO_DURATION, { scale: 2.0, springPreset: 'mellow' });
  return project;
}

/** Deterministic summary helper shared by the demo generator UI and tests. */
export function demoPackageName(): string {
  return 'Sample Demo.cflow';
}
