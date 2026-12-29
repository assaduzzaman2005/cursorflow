import { create } from 'zustand';
import {
  ASPECT_RATIOS, clamp, clipAtTimelineTime, clipDuration, defaultProject, newId, normalizeProject, timelineDuration,
  type AspectRatio, type AudioSettings, type BackgroundStyle, type CursorFlowProject, type CursorSettings, type FrameStyle,
  type KeystrokeSettings, type SpringPresetName, type VideoClip, type WebcamSettings, type ZoomSegment,
} from '../types/project';
import { generateAutoZoomSegments } from '../engine/autoZoom';
import { SPRING_PRESETS } from '../engine/spring';
import { buildSimulation, createManualZoomAt, findActiveZoom, sampleSimulation } from '../engine/simulation';
import { parseWavPeaks } from '../engine/wav';
import type { AppInfo, ProjectBundle } from '../shared/ipc';
import { getSimulation } from './simulationCache';

export type InspectorTab = 'background' | 'zoom' | 'cursor' | 'audio' | 'webcam' | 'keystrokes';

export interface WaveformState {
  peaks: Float32Array;
  duration: number;
  sampleRate: number;
}

export interface ToastState { id: number; kind: 'info' | 'success' | 'error'; message: string; }

const HISTORY_LIMIT = 100;
const COALESCE_MS = 700;
const RECENT_KEY = 'cursorflow.recentProjects';
const RECENT_LIMIT = 6;
let toastSeq = 0;

function loadRecentProjects(): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p): p is string => typeof p === 'string' && p.length > 0).slice(0, RECENT_LIMIT);
  } catch { return []; }
}

function rememberRecentProject(recent: string[], dir: string): string[] {
  if (!dir) return recent;
  const next = [dir, ...recent.filter((d) => d !== dir)].slice(0, RECENT_LIMIT);
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* non-fatal */ }
  return next;
}

interface HistoryState {
  past: CursorFlowProject[];
  future: CursorFlowProject[];
  lastCoalesceKey: string | null;
  lastCoalesceAt: number;
}

export interface EditorState {
  appInfo: AppInfo | null;
  project: CursorFlowProject | null;
  projectDir: string | null;
  /** Most-recently opened/saved project folders (newest first, persisted in localStorage). */
  recentProjects: string[];
  assetPaths: Record<string, string | undefined>;
  assetUrls: Record<string, string | undefined>;
  missingAssets: string[];
  waveforms: { system?: WaveformState; mic?: WaveformState };
  currentTime: number;
  isPlaying: boolean;
  selectedZoomId: string | null;
  selectedClipId: string | null;
  inspectorTab: InspectorTab;
  timelineZoom: number; // px per second
  timelineScroll: number;
  history: HistoryState;
  dirty: boolean;
  busy: string | null;
  toast: ToastState | null;
  exportModalOpen: boolean;

  // lifecycle
  setAppInfo(info: AppInfo): void;
  showToast(kind: ToastState['kind'], message: string): void;
  applyBundle(bundle: ProjectBundle): Promise<void>;
  loadProjectFromDir(dir: string): Promise<boolean>;
  openProjectDialog(): Promise<void>;
  saveProject(): Promise<boolean>;
  saveProjectAs(): Promise<boolean>;
  closeProject(): void;

  // project mutation core
  applyProject(recipe: (draft: CursorFlowProject) => void, opts?: { coalesceKey?: string; history?: boolean }): void;
  registerAsset(key: 'backgroundImage' | 'screen' | 'webcam' | 'mic' | 'system', path: string, url: string): void;
  undo(): void;
  redo(): void;

  // settings
  updateBackground(patch: Partial<BackgroundStyle>, coalesceKey?: string): void;
  updateFrame(patch: Partial<FrameStyle>, coalesceKey?: string): void;
  setAspectRatio(ratio: AspectRatio): void;
  updateCursor(patch: Partial<CursorSettings>, coalesceKey?: string): void;
  updateCamera(patch: Partial<CursorFlowProject['camera']>, coalesceKey?: string): void;
  updateAudio<K extends keyof AudioSettings>(section: K, patch: Partial<AudioSettings[K]>, coalesceKey?: string): void;
  updateWebcam(patch: Partial<WebcamSettings>, coalesceKey?: string): void;
  updateKeystroke(patch: Partial<KeystrokeSettings>, coalesceKey?: string): void;

  // zoom
  addZoomAtPlayhead(): string | null;
  autoZoomFromClicks(): number;
  updateZoom(id: string, patch: Partial<ZoomSegment>, coalesceKey?: string): void;
  setZoomSpring(id: string, preset: SpringPresetName, custom?: { stiffness: number; damping: number }): void;
  setZoomTarget(id: string, point: { x: number; y: number }): void;
  setZoomFollow(id: string, followCursor: boolean): void;
  duplicateZoom(id: string): string | null;
  removeZoom(id: string): void;

  // clips
  splitClipAtPlayhead(): boolean;
  trimClip(clipId: string, edge: 'start' | 'end', newSourceTime: number): void;
  setClipSpeed(clipId: string, speed: number): void;
  rippleDeleteClip(clipId: string): boolean;
  deleteSelection(): void;

  // playback / ui
  setCurrentTime(t: number): void;
  setPlaying(playing: boolean): void;
  togglePlay(): void;
  stepFrame(dir: 1 | -1): void;
  selectZoom(id: string | null): void;
  selectClip(id: string | null): void;
  setInspectorTab(tab: InspectorTab): void;
  setTimelineZoom(pxPerSec: number): void;
  setTimelineScroll(px: number): void;
  setExportModalOpen(open: boolean): void;
  setBusy(label: string | null): void;
}

function cloneProject(project: CursorFlowProject): CursorFlowProject {
  const { telemetry, ...rest } = project;
  const draft = structuredClone(rest) as CursorFlowProject;
  draft.telemetry = telemetry;
  return draft;
}

/** Minimum zoom duration (seconds) — anything shorter after clamping is discarded. */
const MIN_ZOOM_DURATION = 0.2;
const ZOOM_EPS = 1e-6;

function clampProjectTimeState(draft: CursorFlowProject): void {
  const total = timelineDuration(draft);
  draft.zooms = draft.zooms
    .map((z) => ({ ...z, start: clamp(z.start, 0, Math.max(0, total - MIN_ZOOM_DURATION)), end: clamp(z.end, MIN_ZOOM_DURATION, total) }))
    .filter((z) => z.end - z.start >= MIN_ZOOM_DURATION - ZOOM_EPS)
    .sort((a, b) => a.start - b.start);
}

const emptyHistory = (): HistoryState => ({ past: [], future: [], lastCoalesceKey: null, lastCoalesceAt: 0 });

async function fetchWaveform(url?: string): Promise<WaveformState | undefined> {
  if (!url) return undefined;
  try {
    const res = await fetch(url);
    if (!res.ok) return undefined;
    const buf = await res.arrayBuffer();
    const parsed = parseWavPeaks(buf, 1400);
    return { peaks: parsed.peaks, duration: parsed.duration, sampleRate: parsed.sampleRate };
  } catch { return undefined; }
}

export const useEditorStore = create<EditorState>((set, get) => ({
  appInfo: null,
  project: null,
  projectDir: null,
  recentProjects: loadRecentProjects(),
  assetPaths: {},
  assetUrls: {},
  missingAssets: [],
  waveforms: {},
  currentTime: 0,
  isPlaying: false,
  selectedZoomId: null,
  selectedClipId: null,
  inspectorTab: 'background',
  timelineZoom: 110,
  timelineScroll: 0,
  history: emptyHistory(),
  dirty: false,
  busy: null,
  toast: null,
  exportModalOpen: false,

  setAppInfo: (info) => set({ appInfo: info }),
  showToast: (kind, message) => {
    const id = ++toastSeq;
    set({ toast: { id, kind, message } });
    setTimeout(() => { if (get().toast?.id === id) set({ toast: null }); }, 3600);
  },

  applyBundle: async (bundle) => {
    const project = normalizeProject(bundle.project);
    set((s) => ({
      project, projectDir: bundle.dir, recentProjects: rememberRecentProject(s.recentProjects, bundle.dir),
      assetPaths: bundle.assetPaths, assetUrls: bundle.assetUrls,
      missingAssets: bundle.missing, waveforms: {}, currentTime: 0, isPlaying: false,
      selectedZoomId: null, selectedClipId: project.clips[0]?.id ?? null,
      history: emptyHistory(), dirty: false, timelineScroll: 0,
    }));
    const [system, mic] = await Promise.all([
      fetchWaveform(bundle.assetUrls.system), fetchWaveform(bundle.assetUrls.mic),
    ]);
    if (get().project?.id === project.id && get().projectDir === bundle.dir) set({ waveforms: { system, mic } });
  },

  loadProjectFromDir: async (dir) => {
    set({ busy: 'Opening project…' });
    try {
      const bundle = await window.cursorflow.projectLoad(dir);
      await get().applyBundle(bundle);
      if (bundle.missing.length) get().showToast('info', `Opened with ${bundle.missing.length} missing asset(s): ${bundle.missing.join(', ')}`);
      return true;
    } catch (err) {
      get().showToast('error', `Could not open project: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    } finally { set({ busy: null }); }
  },

  openProjectDialog: async () => {
    try {
      const bundle = await window.cursorflow.projectOpenDialog();
      if (bundle) await get().applyBundle(bundle);
    } catch (err) {
      get().showToast('error', `Could not open project: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  saveProject: async () => {
    const { project, projectDir } = get();
    if (!project) return false;
    if (!projectDir) return get().saveProjectAs();
    set({ busy: 'Saving…' });
    try {
      const r = await window.cursorflow.projectSave({ dir: projectDir, project });
      set((s) => ({
        dirty: false, project: s.project ? { ...s.project, updatedAt: r.savedAt } : s.project,
        recentProjects: rememberRecentProject(s.recentProjects, projectDir),
      }));
      get().showToast('success', 'Project saved');
      return true;
    } catch (err) {
      get().showToast('error', `Save failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    } finally { set({ busy: null }); }
  },

  saveProjectAs: async () => {
    const { project, projectDir } = get();
    if (!project) return false;
    set({ busy: 'Saving project…' });
    try {
      const bundle = await window.cursorflow.projectSaveAs({ project, suggestedName: project.name, sourceDir: projectDir || undefined });
      if (!bundle) return false;
      await get().applyBundle(bundle);
      get().showToast('success', 'Project saved');
      return true;
    } catch (err) {
      get().showToast('error', `Save failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    } finally { set({ busy: null }); }
  },

  closeProject: () => set({
    project: null, projectDir: null, assetPaths: {}, assetUrls: {}, waveforms: {}, currentTime: 0, isPlaying: false,
    selectedZoomId: null, selectedClipId: null, history: emptyHistory(), dirty: false, exportModalOpen: false,
  }),

  applyProject: (recipe, opts) => {
    const prev = get().project;
    if (!prev) return;
    const draft = cloneProject(prev);
    recipe(draft);
    draft.updatedAt = new Date().toISOString();
    const total = timelineDuration(draft);
    const now = Date.now();
    const hist = get().history;
    let nextHistory = hist;
    if (opts?.history !== false) {
      const key = opts?.coalesceKey;
      const canCoalesce = Boolean(key) && hist.lastCoalesceKey === key && now - hist.lastCoalesceAt < COALESCE_MS && hist.past.length > 0;
      if (canCoalesce) {
        nextHistory = { ...hist, lastCoalesceAt: now };
      } else {
        nextHistory = {
          past: [...hist.past.slice(-(HISTORY_LIMIT - 1)), prev],
          future: [],
          lastCoalesceKey: key || null,
          lastCoalesceAt: now,
        };
      }
    }
    set({
      project: draft, history: nextHistory, dirty: true,
      currentTime: clamp(get().currentTime, 0, total),
    });
  },

  undo: () => {
    const { project, history } = get();
    if (!project || !history.past.length) return;
    const prev = history.past[history.past.length - 1];
    const remaining = history.past.slice(0, -1);
    const total = timelineDuration(prev);
    set({
      project: prev,
      history: { past: remaining, future: [project, ...history.future].slice(0, HISTORY_LIMIT), lastCoalesceKey: null, lastCoalesceAt: 0 },
      currentTime: clamp(get().currentTime, 0, total), dirty: true,
      selectedZoomId: prev.zooms.some((z) => z.id === get().selectedZoomId) ? get().selectedZoomId : null,
      selectedClipId: prev.clips.some((c) => c.id === get().selectedClipId) ? get().selectedClipId : (prev.clips[0]?.id ?? null),
    });
  },

  redo: () => {
    const { project, history } = get();
    if (!project || !history.future.length) return;
    const next = history.future[0];
    const total = timelineDuration(next);
    set({
      project: next,
      history: { past: [...history.past, project].slice(-HISTORY_LIMIT), future: history.future.slice(1), lastCoalesceKey: null, lastCoalesceAt: 0 },
      currentTime: clamp(get().currentTime, 0, total), dirty: true,
      selectedZoomId: next.zooms.some((z) => z.id === get().selectedZoomId) ? get().selectedZoomId : null,
      selectedClipId: next.clips.some((c) => c.id === get().selectedClipId) ? get().selectedClipId : (next.clips[0]?.id ?? null),
    });
  },

  registerAsset: (key, path, url) => set((s) => ({
    assetPaths: { ...s.assetPaths, [key]: path },
    assetUrls: { ...s.assetUrls, [key]: url },
  })),

  // ───────────── Settings ─────────────
  updateBackground: (patch, coalesceKey) => get().applyProject((d) => {
    d.style.background = { ...d.style.background, ...patch };
    if ('imageAsset' in patch) {
      if (patch.imageAsset) d.assets.backgroundImage = patch.imageAsset;
      else delete d.assets.backgroundImage;
    }
  }, { coalesceKey }),
  updateFrame: (patch, coalesceKey) => get().applyProject((d) => { d.style.frame = { ...d.style.frame, ...patch }; }, { coalesceKey }),
  setAspectRatio: (ratio) => {
    if (!ASPECT_RATIOS.includes(ratio)) return;
    get().applyProject((d) => { d.style.frame.aspectRatio = ratio; });
  },
  updateCursor: (patch, coalesceKey) => get().applyProject((d) => {
    d.cursor = { ...d.cursor, ...patch };
    d.cursor.size = clamp(d.cursor.size, 1, 3);
    d.cursor.smoothing = clamp(d.cursor.smoothing, 0, 100);
    d.cursor.idleDelay = clamp(d.cursor.idleDelay, 0.5, 999);
  }, { coalesceKey }),
  updateCamera: (patch, coalesceKey) => get().applyProject((d) => {
    d.camera = { ...d.camera, ...patch };
    d.camera.motionBlur = clamp(d.camera.motionBlur, 0, 1);
    d.camera.defaultScale = clamp(d.camera.defaultScale, 1.25, 3.5);
  }, { coalesceKey }),
  updateAudio: (section, patch, coalesceKey) => get().applyProject((d) => {
    d.audio[section] = { ...d.audio[section], ...patch } as AudioSettings[typeof section];
    d.audio[section].volume = clamp(d.audio[section].volume, 0, 2);
  }, { coalesceKey }),
  updateWebcam: (patch, coalesceKey) => get().applyProject((d) => {
    d.webcam = { ...d.webcam, ...patch };
    d.webcam.size = clamp(d.webcam.size, 0.12, 0.35);
  }, { coalesceKey }),
  updateKeystroke: (patch, coalesceKey) => get().applyProject((d) => {
    d.keystrokeHud = { ...d.keystrokeHud, ...patch };
    d.keystrokeHud.duration = clamp(d.keystrokeHud.duration, 0.5, 5);
  }, { coalesceKey }),

  // ───────────── Zoom ─────────────
  addZoomAtPlayhead: () => {
    const { project, currentTime } = get();
    if (!project) return null;
    const sim = getSimulation(project);
    const existing = findActiveZoom(project.zooms, currentTime);
    if (existing) {
      set({ selectedZoomId: existing.id, selectedClipId: null, inspectorTab: 'zoom' });
      return existing.id;
    }
    const frame = sampleSimulation(sim, currentTime);
    const target = sim.hasTelemetryCursor ? { x: frame.cursor.x, y: frame.cursor.y } : { x: 0.5, y: 0.5 };
    const seg = createManualZoomAt(currentTime, target, project, 2.0);
    const nextZoom = project.zooms.find((z) => z.start > seg.start + 0.05);
    if (nextZoom && seg.end > nextZoom.start - 0.05) seg.end = Math.max(seg.start + 0.3, nextZoom.start - 0.05);
    seg.keyframes = [{ t: seg.start, x: clamp(target.x, 0, 1), y: clamp(target.y, 0, 1) }];
    get().applyProject((d) => { d.zooms = [...d.zooms, seg].sort((a, b) => a.start - b.start); });
    set({ selectedZoomId: seg.id, selectedClipId: null, inspectorTab: 'zoom' });
    return seg.id;
  },

  autoZoomFromClicks: () => {
    const { project } = get();
    if (!project) return 0;
    const sim = buildSimulation(project);
    const total = timelineDuration(project);
    const clicks = sim.clicks.map((c) => ({ t: c.t, x: c.x, y: c.y }));
    if (!clicks.length) {
      get().showToast('info', 'No click events in telemetry to auto-zoom on');
      return 0;
    }
    const segs = generateAutoZoomSegments(clicks, total, {
      scale: project.camera.defaultScale,
      springPreset: project.camera.defaultSpring === 'custom' ? 'mellow' : project.camera.defaultSpring,
    });
    get().applyProject((d) => { d.zooms = segs; });
    set({ selectedZoomId: segs[0]?.id ?? null, selectedClipId: null, inspectorTab: segs.length ? 'zoom' : get().inspectorTab });
    return segs.length;
  },

  updateZoom: (id, patch, coalesceKey) => {
    const project = get().project;
    if (!project) return;
    const total = timelineDuration(project);
    get().applyProject((d) => {
      const z = d.zooms.find((x) => x.id === id);
      if (!z) return;
      const oldStart = z.start;
      const oldEnd = z.end;
      const hasStart = patch.start !== undefined;
      const hasEnd = patch.end !== undefined;
      let newStart = hasStart ? patch.start! : oldStart;
      let newEnd = hasEnd ? patch.end! : oldEnd;
      newStart = clamp(newStart, 0, Math.max(0, total - 0.2));
      newEnd = clamp(newEnd, newStart + 0.2, total);
      if (hasStart || hasEnd) {
        const movedTogether = hasStart && hasEnd && Math.abs((newEnd - newStart) - (oldEnd - oldStart)) < 0.02;
        if (movedTogether && z.keyframes.length) {
          const delta = newStart - oldStart;
          z.keyframes = z.keyframes.map((k) => ({ ...k, t: clamp(k.t + delta, newStart, newEnd) }));
        } else if (z.keyframes.length) {
          z.keyframes = z.keyframes.map((k) => ({ ...k, t: clamp(k.t, newStart, newEnd) }));
        }
        z.start = newStart; z.end = newEnd;
      }
      if (patch.scale !== undefined) z.scale = clamp(patch.scale, 1.25, 3.5);
      if (patch.target !== undefined) z.target = { x: clamp(patch.target.x, 0, 1), y: clamp(patch.target.y, 0, 1) };
      if (patch.followCursor !== undefined) z.followCursor = patch.followCursor;
      if (patch.followDeadzone !== undefined) z.followDeadzone = clamp(patch.followDeadzone, 0.15, 0.8);
      if (patch.keyframes !== undefined) z.keyframes = patch.keyframes;
      if (patch.springPreset !== undefined) {
        z.springPreset = patch.springPreset;
        if (patch.springPreset !== 'custom' && !patch.spring) z.spring = { ...SPRING_PRESETS[patch.springPreset] };
      }
      if (patch.spring !== undefined) z.spring = { ...patch.spring };
      if (patch.origin !== undefined) z.origin = patch.origin;
      d.zooms.sort((a, b) => a.start - b.start);
      clampProjectTimeState(d);
    }, { coalesceKey });
  },

  setZoomSpring: (id, preset, custom) => {
    get().updateZoom(id, {
      springPreset: preset,
      ...(custom ? { spring: { stiffness: clamp(custom.stiffness, 20, 900), damping: clamp(custom.damping, 2, 120) } } : {}),
    });
  },

  setZoomTarget: (id, point) => {
    get().applyProject((d) => {
      const z = d.zooms.find((x) => x.id === id);
      if (!z) return;
      z.target = { x: clamp(point.x, 0, 1), y: clamp(point.y, 0, 1) };
      z.followCursor = false;
      z.keyframes = [];
    });
  },

  setZoomFollow: (id, followCursor) => {
    get().applyProject((d) => {
      const z = d.zooms.find((x) => x.id === id);
      if (!z) return;
      z.followCursor = followCursor;
      z.keyframes = followCursor ? [{ t: z.start, x: clamp(z.target.x, 0, 1), y: clamp(z.target.y, 0, 1) }] : [];
    });
  },

  duplicateZoom: (id) => {
    const project = get().project;
    if (!project) return null;
    const src = project.zooms.find((z) => z.id === id);
    if (!src) return null;
    const total = timelineDuration(project);
    const len = src.end - src.start;
    let start = src.end + 0.05;
    if (start + len > total) start = Math.max(0, src.start - len - 0.05);
    start = clamp(start, 0, Math.max(0, total - len));
    const copy: ZoomSegment = {
      ...structuredClone(src), id: newId('zoom'), start, end: start + len, origin: 'manual',
      keyframes: src.keyframes.map((k) => ({ ...k, t: clamp(k.t + (start - src.start), start, start + len) })),
    };
    get().applyProject((d) => { d.zooms = [...d.zooms, copy].sort((a, b) => a.start - b.start); });
    set({ selectedZoomId: copy.id, selectedClipId: null, inspectorTab: 'zoom' });
    return copy.id;
  },

  removeZoom: (id) => {
    get().applyProject((d) => { d.zooms = d.zooms.filter((z) => z.id !== id); });
    if (get().selectedZoomId === id) set({ selectedZoomId: null });
  },

  // ───────────── Clips ─────────────
  splitClipAtPlayhead: () => {
    const { project, currentTime } = get();
    if (!project) return false;
    const info = clipAtTimelineTime(project, currentTime);
    if (!info) return false;
    const c = info.clip;
    const st = info.sourceTime;
    if (st - c.sourceIn < 0.08 || c.sourceOut - st < 0.08) {
      get().showToast('info', 'Move the playhead inside the clip to split');
      return false;
    }
    const rightId = newId('clip');
    get().applyProject((d) => {
      const idx = d.clips.findIndex((x) => x.id === c.id);
      if (idx < 0) return;
      const left: VideoClip = { ...d.clips[idx], sourceOut: st };
      const right: VideoClip = { ...d.clips[idx], id: rightId, sourceIn: st, sourceOut: c.sourceOut };
      d.clips.splice(idx, 1, left, right);
    });
    set({ selectedClipId: rightId, selectedZoomId: null });
    return true;
  },

  trimClip: (clipId, edge, newSourceTime) => {
    const project = get().project;
    if (!project) return;
    const maxSource = project.source.duration;
    get().applyProject((d) => {
      const c = d.clips.find((x) => x.id === clipId);
      if (!c) return;
      if (edge === 'start') c.sourceIn = clamp(newSourceTime, 0, c.sourceOut - 0.12);
      else c.sourceOut = clamp(newSourceTime, c.sourceIn + 0.12, Math.max(maxSource, c.sourceOut));
      clampProjectTimeState(d);
      if (c.sourceOut > d.source.duration) d.source.duration = c.sourceOut;
    }, { coalesceKey: `trim:${clipId}:${edge}` });
  },

  setClipSpeed: (clipId, speed) => {
    get().applyProject((d) => {
      const c = d.clips.find((x) => x.id === clipId);
      if (!c) return;
      c.speed = clamp(speed, 0.5, 2);
      clampProjectTimeState(d);
    });
  },

  rippleDeleteClip: (clipId) => {
    const project = get().project;
    if (!project) return false;
    if (project.clips.length <= 1) {
      get().showToast('info', 'A project needs at least one video clip');
      return false;
    }
    if (!project.clips.some((c) => c.id === clipId)) return false;
    get().applyProject((d) => {
      d.clips = d.clips.filter((c) => c.id !== clipId);
      clampProjectTimeState(d);
    });
    if (get().selectedClipId === clipId) set({ selectedClipId: get().project?.clips[0]?.id ?? null });
    return true;
  },

  deleteSelection: () => {
    const { selectedZoomId, selectedClipId } = get();
    if (selectedZoomId) { get().removeZoom(selectedZoomId); return; }
    if (selectedClipId) { get().rippleDeleteClip(selectedClipId); }
  },

  // ───────────── Playback / UI ─────────────
  setCurrentTime: (t) => {
    const p = get().project;
    const total = p ? timelineDuration(p) : 0;
    set({ currentTime: clamp(Number.isFinite(t) ? t : 0, 0, total) });
  },
  setPlaying: (playing) => set({ isPlaying: playing }),
  togglePlay: () => {
    const { project, isPlaying, currentTime } = get();
    if (!project) return;
    const total = timelineDuration(project);
    if (!isPlaying && currentTime >= total - 0.02) set({ currentTime: 0 });
    set({ isPlaying: !isPlaying });
  },
  stepFrame: (dir) => get().setCurrentTime(get().currentTime + dir / 60),
  selectZoom: (id) => set({ selectedZoomId: id, selectedClipId: id ? null : get().selectedClipId, inspectorTab: id ? 'zoom' : get().inspectorTab }),
  selectClip: (id) => set({ selectedClipId: id, selectedZoomId: id ? null : get().selectedZoomId }),
  setInspectorTab: (tab) => set({ inspectorTab: tab }),
  setTimelineZoom: (px) => set({ timelineZoom: clamp(px, 36, 480) }),
  setTimelineScroll: (px) => set({ timelineScroll: Math.max(0, px) }),
  setExportModalOpen: (open) => set({ exportModalOpen: open, isPlaying: false }),
  setBusy: (label) => set({ busy: label }),
}));

/** Gets current project or throws (for UI actions only available when a project is loaded). */
export function requireProject(): CursorFlowProject {
  const p = useEditorStore.getState().project;
  if (!p) throw new Error('No project loaded');
  return p;
}

export function projectDuration(project: CursorFlowProject | null): number {
  return project ? timelineDuration(project) : 0;
}

export { clipDuration };
