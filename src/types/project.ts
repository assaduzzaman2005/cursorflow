export type AspectRatio = '16:9' | '9:16' | '1:1' | '4:3';
export type CursorShape =
  | 'arrow' | 'pointer' | 'ibeam' | 'crosshair' | 'resize_ew' | 'resize_ns'
  | 'resize_nwse' | 'resize_nesw' | 'move' | 'wait';
export type CursorPack = 'classic' | 'dark' | 'minimal';
export type SpringPresetName = 'slow' | 'mellow' | 'quick' | 'rapid' | 'custom';
export type BackgroundMode = 'mesh' | 'solid' | 'image' | 'transparent';
export type WebcamCorner = 'tl' | 'tr' | 'bl' | 'br';

export interface SpringParams { stiffness: number; damping: number; }
export interface Point { x: number; y: number; }

export interface TelemetryEvent {
  t: number;
  x?: number;
  y?: number;
  e: 'move' | 'down' | 'up' | 'key' | 'wheel';
  btn?: 'left' | 'right' | 'middle';
  shape?: string;
  combo?: string;
}

export interface VideoClip {
  id: string;
  asset: string;
  sourceIn: number;
  sourceOut: number;
  speed: number;
}

export interface ZoomKeyframe { t: number; x: number; y: number; }

export interface ZoomSegment {
  id: string;
  start: number;
  end: number;
  scale: number;
  target: Point;
  keyframes: ZoomKeyframe[];
  followCursor: boolean;
  followDeadzone: number;
  springPreset: SpringPresetName;
  spring: SpringParams;
  origin: 'auto' | 'manual';
}

export interface BackgroundStyle {
  mode: BackgroundMode;
  preset: string;
  solid: string;
  imageAsset?: string;
  imageUrl?: string;
}

export interface FrameStyle {
  aspectRatio: AspectRatio;
  /** Fraction of the short output edge, 0..0.15. */
  padding: number;
  /** Corner radius in 1080p-reference pixels, 0..64. */
  borderRadius: number;
  shadowOpacity: number;
  shadowBlur: number;
  border: boolean;
}

export interface CursorSettings {
  pack: CursorPack;
  /** 1.0..3.0 */
  size: number;
  /** 0..100 */
  smoothing: number;
  idleHide: boolean;
  idleDelay: number;
  tilt: boolean;
  clickRipple: boolean;
  pressScale: boolean;
}

export interface AudioTrackSettings {
  mute: boolean;
  /** 0..2 */
  volume: number;
  noiseGate?: boolean;
  gateThreshold?: number;
}

export interface AudioSettings {
  system: AudioTrackSettings;
  mic: AudioTrackSettings;
}

export interface WebcamSettings {
  enabled: boolean;
  corner: WebcamCorner;
  shape: 'circle' | 'rounded';
  /** Fraction of the short output edge, 0.12..0.35. */
  size: number;
  autoShrink: boolean;
  mirrored: boolean;
}

export interface KeystrokeSettings {
  enabled: boolean;
  position: 'bottom' | 'top';
  duration: number;
}

export interface ProjectSource { width: number; height: number; fps: number; duration: number; }

export interface ProjectAssets {
  screen: string;
  webcam?: string;
  mic?: string;
  system?: string;
  backgroundImage?: string;
}

export interface CursorFlowProject {
  schemaVersion: 1;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  source: ProjectSource;
  assets: ProjectAssets;
  clips: VideoClip[];
  zooms: ZoomSegment[];
  cursor: CursorSettings;
  camera: {
    defaultSpring: SpringPresetName;
    defaultScale: number;
    /** Shutter amount 0..1. */
    motionBlur: number;
  };
  style: {
    background: BackgroundStyle;
    frame: FrameStyle;
  };
  audio: AudioSettings;
  webcam: WebcamSettings;
  keystrokeHud: KeystrokeSettings;
  telemetry?: TelemetryEvent[];
  demo?: { placeholderWebcam?: boolean; synthetic?: boolean };
}

export const ASPECT_RATIOS: AspectRatio[] = ['16:9', '9:16', '1:1', '4:3'];
export const CURSOR_SHAPES: CursorShape[] = [
  'arrow', 'pointer', 'ibeam', 'crosshair', 'resize_ew', 'resize_ns', 'resize_nwse', 'resize_nesw', 'move', 'wait',
];
export const CLIP_SPEEDS = [0.5, 1, 1.5, 2] as const;

export function aspectValue(ratio: AspectRatio): number {
  switch (ratio) {
    case '16:9': return 16 / 9;
    case '9:16': return 9 / 16;
    case '1:1': return 1;
    case '4:3': return 4 / 3;
  }
}

export function aspectNameFromValue(value: number): AspectRatio {
  let best: AspectRatio = '16:9';
  let bestDiff = Infinity;
  for (const r of ASPECT_RATIOS) {
    const d = Math.abs(aspectValue(r) - value);
    if (d < bestDiff) { bestDiff = d; best = r; }
  }
  return best;
}

let idCounter = 0;
export function newId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function clipDuration(clip: VideoClip): number {
  return Math.max(0.001, (clip.sourceOut - clip.sourceIn) / (clip.speed || 1));
}

export function timelineDuration(project: CursorFlowProject): number {
  return project.clips.reduce((sum, c) => sum + clipDuration(c), 0);
}

export interface ClipAtTime { clip: VideoClip; index: number; clipStart: number; sourceTime: number; }

/** Maps absolute timeline time to source video time through contiguous speed-adjusted clips. */
export function clipAtTimelineTime(project: CursorFlowProject, t: number): ClipAtTime | null {
  if (!project.clips.length) return null;
  let cursor = 0;
  const total = timelineDuration(project);
  const tt = clamp(t, 0, Math.max(0, total - 1e-6));
  for (let i = 0; i < project.clips.length; i++) {
    const c = project.clips[i];
    const dur = clipDuration(c);
    if (tt < cursor + dur || i === project.clips.length - 1) {
      const local = clamp(tt - cursor, 0, dur);
      return { clip: c, index: i, clipStart: cursor, sourceTime: c.sourceIn + local * (c.speed || 1) };
    }
    cursor += dur;
  }
  return null;
}

/** Maps a source-time value (e.g. telemetry event) into every timeline occurrence inside clips. */
export function timelineTimesForSourceTime(project: CursorFlowProject, sourceT: number): Array<{ t: number; clipIndex: number }> {
  const out: Array<{ t: number; clipIndex: number }> = [];
  let tlStart = 0;
  project.clips.forEach((c, idx) => {
    const dur = clipDuration(c);
    if (sourceT >= c.sourceIn - 1e-6 && sourceT <= c.sourceOut + 1e-6) {
      const local = (sourceT - c.sourceIn) / (c.speed || 1);
      out.push({ t: tlStart + clamp(local, 0, dur), clipIndex: idx });
    }
    tlStart += dur;
  });
  return out;
}

export function defaultCursorSettings(): CursorSettings {
  return {
    pack: 'classic', size: 1.25, smoothing: 55, idleHide: true, idleDelay: 3.0,
    tilt: true, clickRipple: true, pressScale: true,
  };
}

export function defaultProject(name = 'Untitled', source: ProjectSource = { width: 1920, height: 1080, fps: 60, duration: 6 }): CursorFlowProject {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    id: newId('prj'),
    name,
    createdAt: now,
    updatedAt: now,
    source: { ...source },
    assets: { screen: 'screen.webm' },
    clips: [{ id: newId('clip'), asset: 'screen.webm', sourceIn: 0, sourceOut: source.duration, speed: 1 }],
    zooms: [],
    cursor: defaultCursorSettings(),
    camera: { defaultSpring: 'mellow', defaultScale: 2.0, motionBlur: 0.6 },
    style: {
      background: { mode: 'mesh', preset: 'obsidian', solid: '#101217' },
      frame: { aspectRatio: '16:9', padding: 0.055, borderRadius: 18, shadowOpacity: 0.5, shadowBlur: 1, border: true },
    },
    audio: {
      system: { mute: false, volume: 1 },
      mic: { mute: false, volume: 1, noiseGate: false, gateThreshold: 0.02 },
    },
    webcam: { enabled: false, corner: 'br', shape: 'circle', size: 0.22, autoShrink: true, mirrored: false },
    keystrokeHud: { enabled: true, position: 'bottom', duration: 1.4 },
  };
}

/** Defensive normalization for project.json loaded from disk (fills defaults, clamps ranges). */
export function normalizeProject(raw: unknown): CursorFlowProject {
  const base = defaultProject();
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<CursorFlowProject>;
  const src = { ...base.source, ...(r.source || {}) };
  const clips = Array.isArray(r.clips) && r.clips.length
    ? r.clips
      .filter((c) => c && typeof c.sourceIn === 'number' && typeof c.sourceOut === 'number')
      .map((c) => ({
        id: c.id || newId('clip'), asset: c.asset || r.assets?.screen || 'screen.webm',
        sourceIn: Math.max(0, c.sourceIn), sourceOut: Math.max(c.sourceIn + 0.02, c.sourceOut),
        speed: clamp(c.speed || 1, 0.25, 4),
      }))
    : base.clips;
  const project: CursorFlowProject = {
    ...base, ...r,
    schemaVersion: 1,
    id: r.id || base.id,
    name: r.name || base.name,
    createdAt: r.createdAt || base.createdAt,
    updatedAt: r.updatedAt || base.updatedAt,
    source: {
      width: Math.max(2, Math.round(src.width)), height: Math.max(2, Math.round(src.height)),
      fps: src.fps || 60, duration: Math.max(0.1, src.duration || 6),
    },
    assets: { ...base.assets, ...(r.assets || {}), screen: r.assets?.screen || 'screen.webm' },
    clips,
    zooms: Array.isArray(r.zooms) ? r.zooms.map((z) => ({
      id: z.id || newId('zoom'), start: Math.max(0, z.start || 0), end: Math.max((z.start || 0) + 0.2, z.end || 2),
      scale: clamp(z.scale || 2, 1.25, 3.5), target: z.target || { x: 0.5, y: 0.5 },
      keyframes: Array.isArray(z.keyframes) ? z.keyframes : [],
      followCursor: z.followCursor !== false, followDeadzone: clamp(z.followDeadzone ?? 0.4, 0.15, 0.8),
      springPreset: z.springPreset || 'mellow', spring: z.spring || { stiffness: 180, damping: 26 },
      origin: z.origin === 'auto' ? 'auto' : 'manual',
    })) : [],
    cursor: { ...base.cursor, ...(r.cursor || {}) },
    camera: { ...base.camera, ...(r.camera || {}) },
    style: {
      background: { ...base.style.background, ...(r.style?.background || {}) },
      frame: { ...base.style.frame, ...(r.style?.frame || {}) },
    },
    audio: {
      system: { ...base.audio.system, ...(r.audio?.system || {}) },
      mic: { ...base.audio.mic, ...(r.audio?.mic || {}) },
    },
    webcam: { ...base.webcam, ...(r.webcam || {}) },
    keystrokeHud: { ...base.keystrokeHud, ...(r.keystrokeHud || {}) },
    telemetry: Array.isArray(r.telemetry) ? r.telemetry : undefined,
    demo: r.demo,
  };
  project.cursor.size = clamp(project.cursor.size, 1, 3);
  project.cursor.smoothing = clamp(project.cursor.smoothing, 0, 100);
  project.style.frame.padding = clamp(project.style.frame.padding, 0, 0.15);
  project.style.frame.borderRadius = clamp(project.style.frame.borderRadius, 0, 64);
  project.camera.motionBlur = clamp(project.camera.motionBlur, 0, 1);
  project.webcam.size = clamp(project.webcam.size, 0.12, 0.35);
  const total = timelineDuration(project);
  project.zooms = project.zooms
    .map((z) => ({ ...z, start: clamp(z.start, 0, Math.max(0, total - 0.2)), end: clamp(z.end, 0.2, total) }))
    .filter((z) => z.end - z.start >= 0.2 - 1e-6)
    .sort((a, b) => a.start - b.start);
  return project;
}
