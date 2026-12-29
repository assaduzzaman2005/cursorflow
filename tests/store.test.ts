import { describe, expect, it, vi } from 'vitest';
import { useEditorStore, projectDuration, requireProject } from '../src/store/useEditorStore';
import {
  defaultProject, timelineDuration, type CursorFlowProject,
} from '../src/types/project';
import { SPRING_PRESETS } from '../src/engine/spring';
import { buildDemoTelemetry } from '../src/engine/demoContent';

const get = () => useEditorStore.getState();

function load(project?: CursorFlowProject): CursorFlowProject {
  const p = project ?? defaultProject('Store Test', { width: 1920, height: 1080, fps: 60, duration: 6 });
  useEditorStore.setState({
    project: p,
    projectDir: 'C:/tmp/test.cflow',
    assetPaths: {},
    assetUrls: {},
    missingAssets: [],
    waveforms: {},
    currentTime: 0,
    isPlaying: false,
    selectedZoomId: null,
    selectedClipId: p.clips[0]?.id ?? null,
    inspectorTab: 'background',
    timelineZoom: 110,
    timelineScroll: 0,
    history: { past: [], future: [], lastCoalesceKey: null, lastCoalesceAt: 0 },
    dirty: false,
    busy: null,
    toast: null,
    exportModalOpen: false,
  });
  return p;
}

function addZoomAt(t: number): string {
  get().setCurrentTime(t);
  const id = get().addZoomAtPlayhead();
  if (!id) throw new Error('expected a zoom id');
  return id;
}

function zoomOf(id: string) {
  const z = get().project!.zooms.find((x) => x.id === id);
  if (!z) throw new Error(`zoom ${id} not found`);
  return z;
}

describe('history, undo and redo', () => {
  it('applyProject clones, records history and marks the project dirty', () => {
    load();
    const before = get().project!;
    get().applyProject((d) => { d.name = 'Renamed'; });
    expect(get().project!.name).toBe('Renamed');
    expect(get().project).not.toBe(before);
    expect(before.name).toBe('Store Test'); // previous snapshot not mutated
    expect(get().history.past).toHaveLength(1);
    expect(get().history.past[0]).toBe(before);
    expect(get().history.future).toHaveLength(0);
    expect(get().dirty).toBe(true);
  });

  it('applyProject with history:false mutates without touching history', () => {
    load();
    get().applyProject((d) => { d.name = 'Quiet'; }, { history: false });
    expect(get().project!.name).toBe('Quiet');
    expect(get().history.past).toHaveLength(0);
    expect(get().dirty).toBe(true);
  });

  it('coalesces rapid edits that share a coalesce key within 700 ms', () => {
    const spy = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      load();
      get().updateCursor({ size: 1.5 }, 'cursor-size');
      expect(get().history.past).toHaveLength(1);
      spy.mockReturnValue(1_000_200);
      get().updateCursor({ size: 2.0 }, 'cursor-size');
      expect(get().history.past).toHaveLength(1);
      expect(get().project!.cursor.size).toBe(2.0);
      // 700 ms after the last coalesced edit → a new history entry is created.
      spy.mockReturnValue(1_000_900);
      get().updateCursor({ size: 2.5 }, 'cursor-size');
      expect(get().history.past).toHaveLength(2);
      // Different key never coalesces.
      spy.mockReturnValue(1_000_950);
      get().updateCursor({ smoothing: 10 }, 'cursor-smoothing');
      expect(get().history.past).toHaveLength(3);
    } finally {
      spy.mockRestore();
    }
  });

  it('undo/redo walks the timeline of edits and new edits clear the redo stack', () => {
    load();
    const origSize = get().project!.cursor.size;
    get().updateCursor({ size: 2.2 });
    get().updateCursor({ smoothing: 10 });
    get().undo();
    expect(get().project!.cursor.smoothing).toBe(55);
    expect(get().project!.cursor.size).toBe(2.2);
    get().undo();
    expect(get().project!.cursor.size).toBe(origSize);
    expect(get().history.past).toHaveLength(0);
    get().undo(); // no-op at the bottom
    expect(get().project!.cursor.size).toBe(origSize);

    get().redo();
    expect(get().project!.cursor.size).toBe(2.2);
    get().redo();
    expect(get().project!.cursor.smoothing).toBe(10);
    expect(get().history.future).toHaveLength(0);
    get().redo(); // no-op at the top
    expect(get().project!.cursor.smoothing).toBe(10);

    get().undo();
    expect(get().history.future).toHaveLength(1);
    get().updateCursor({ tilt: false });
    expect(get().project!.cursor.tilt).toBe(false);
    expect(get().history.future).toHaveLength(0);
  });

  it('undo clamps currentTime to the restored timeline and fixes stale selection', () => {
    load();
    get().setCurrentTime(5.0);
    get().splitClipAtPlayhead(); // [0,5] + [5,6]
    const rightId = get().project!.clips[1].id;
    get().setCurrentTime(5.8);
    expect(rightId).toBe(get().selectedClipId);
    get().undo(); // timeline is 6 s again but the right clip id no longer exists
    expect(get().project!.clips).toHaveLength(1);
    expect(get().selectedClipId).toBe(get().project!.clips[0].id);
    // Undo clamps time against the restored total.
    load();
    get().applyProject((d) => { d.clips[0].sourceOut = 8; }); // 8 s
    get().setCurrentTime(7.5);
    get().undo(); // back to 6 s
    expect(get().currentTime).toBe(6);
  });

  it('undo and redo are no-ops without a project', () => {
    useEditorStore.setState({ project: null, history: { past: [], future: [], lastCoalesceKey: null, lastCoalesceAt: 0 } });
    expect(() => { get().undo(); get().redo(); }).not.toThrow();
    expect(get().project).toBeNull();
  });
});

describe('settings updates & clamping', () => {
  it('clamps cursor settings', () => {
    load();
    get().updateCursor({ size: 99, smoothing: -5, idleDelay: 0.01 });
    expect(get().project!.cursor.size).toBe(3);
    expect(get().project!.cursor.smoothing).toBe(0);
    expect(get().project!.cursor.idleDelay).toBe(0.5);
    get().updateCursor({ size: -3, smoothing: 500, idleDelay: 9999, pack: 'minimal', idleHide: false });
    expect(get().project!.cursor).toMatchObject({ size: 1, smoothing: 100, idleDelay: 999, pack: 'minimal', idleHide: false });
  });

  it('clamps camera, audio, webcam and keystroke settings', () => {
    load();
    get().updateCamera({ motionBlur: 9, defaultScale: 99, defaultSpring: 'rapid' });
    expect(get().project!.camera).toEqual({ defaultSpring: 'rapid', defaultScale: 3.5, motionBlur: 1 });
    get().updateCamera({ defaultScale: 0.1, motionBlur: -2 });
    expect(get().project!.camera.defaultScale).toBe(1.25);
    expect(get().project!.camera.motionBlur).toBe(0);

    get().updateAudio('system', { volume: 9, mute: true });
    expect(get().project!.audio.system).toEqual({ mute: true, volume: 2 });
    get().updateAudio('mic', { volume: -1, noiseGate: true, gateThreshold: 0.03 });
    expect(get().project!.audio.mic).toMatchObject({ volume: 0, noiseGate: true, gateThreshold: 0.03 });
    expect(get().project!.audio.system.mute).toBe(true); // other section untouched

    get().updateWebcam({ size: 2, enabled: true, corner: 'tl', shape: 'rounded', mirrored: true });
    expect(get().project!.webcam).toMatchObject({ size: 0.35, enabled: true, corner: 'tl', shape: 'rounded', mirrored: true });
    get().updateWebcam({ size: 0.01 });
    expect(get().project!.webcam.size).toBe(0.12);

    get().updateKeystroke({ duration: 0.01, enabled: false, position: 'top' });
    expect(get().project!.keystrokeHud).toEqual({ enabled: false, position: 'top', duration: 0.5 });
    get().updateKeystroke({ duration: 99 });
    expect(get().project!.keystrokeHud.duration).toBe(5);
  });

  it('updates background, frame and aspect ratio', () => {
    load();
    get().updateBackground({ mode: 'solid', solid: '#101217' });
    expect(get().project!.style.background).toMatchObject({ mode: 'solid', solid: '#101217' });
    get().updateBackground({ mode: 'image', imageAsset: 'assets/bg.png' });
    expect(get().project!.assets.backgroundImage).toBe('assets/bg.png');
    get().updateBackground({ imageAsset: undefined, mode: 'mesh', preset: 'ink' });
    expect(get().project!.assets.backgroundImage).toBeUndefined();
    expect(get().project!.style.background.preset).toBe('ink');

    get().updateFrame({ padding: 0.1, borderRadius: 32, border: false });
    expect(get().project!.style.frame).toMatchObject({ padding: 0.1, borderRadius: 32, border: false });

    get().setAspectRatio('9:16');
    expect(get().project!.style.frame.aspectRatio).toBe('9:16');
    const historyLen = get().history.past.length;
    get().setAspectRatio('21:9' as never);
    expect(get().project!.style.frame.aspectRatio).toBe('9:16');
    expect(get().history.past.length).toBe(historyLen);
  });

  it('registerAsset records path and url without touching history', () => {
    load();
    get().registerAsset('system', 'C:/p/system.wav', 'cflow://asset/abc');
    get().registerAsset('backgroundImage', 'C:/p/bg.png', 'cflow://asset/def');
    expect(get().assetPaths).toMatchObject({ system: 'C:/p/system.wav', backgroundImage: 'C:/p/bg.png' });
    expect(get().assetUrls.backgroundImage).toBe('cflow://asset/def');
    expect(get().history.past).toHaveLength(0);
  });
});

describe('clip editing', () => {
  it('splits the clip under the playhead into two contiguous clips', () => {
    load();
    get().setCurrentTime(2.5);
    expect(get().splitClipAtPlayhead()).toBe(true);
    const clips = get().project!.clips;
    expect(clips).toHaveLength(2);
    expect(clips[0].sourceIn).toBe(0);
    expect(clips[0].sourceOut).toBeCloseTo(2.5, 6);
    expect(clips[1].sourceIn).toBeCloseTo(2.5, 6);
    expect(clips[1].sourceOut).toBe(6);
    expect(clips[1].id).not.toBe(clips[0].id);
    expect(clips[1].asset).toBe('screen.webm');
    expect(get().selectedClipId).toBe(clips[1].id);
    expect(get().selectedZoomId).toBeNull();
    expect(timelineDuration(get().project!)).toBeCloseTo(6, 6);

    get().undo();
    expect(get().project!.clips).toHaveLength(1);
    expect(get().project!.clips[0].sourceOut).toBe(6);
  });

  it('refuses to split too close to a clip edge and explains why', () => {
    load();
    get().setCurrentTime(0.03);
    expect(get().splitClipAtPlayhead()).toBe(false);
    get().setCurrentTime(5.97);
    expect(get().splitClipAtPlayhead()).toBe(false);
    expect(get().project!.clips).toHaveLength(1);
    expect(get().history.past).toHaveLength(0);
    expect(get().toast?.kind).toBe('info');
    expect(get().toast?.message).toMatch(/inside the clip/i);
  });

  it('splits respect clip speed (source time = timeline offset × speed)', () => {
    const p = defaultProject('Speed', { width: 1920, height: 1080, fps: 60, duration: 6 });
    p.clips[0].speed = 2; // timeline 0..3
    load(p);
    get().setCurrentTime(1.0);
    expect(get().splitClipAtPlayhead()).toBe(true);
    const [a, b] = get().project!.clips;
    expect(a).toMatchObject({ sourceIn: 0, sourceOut: 2, speed: 2 });
    expect(b).toMatchObject({ sourceIn: 2, sourceOut: 6, speed: 2 });
    expect(timelineDuration(get().project!)).toBeCloseTo(3, 6);
    // The second clip starts at timeline 1.0 (source 2.0) and lasts 2 s.
    expect(get().project!.clips[1].sourceOut - get().project!.clips[1].sourceIn).toBe(4);
  });

  it('splits respect trimmed clips', () => {
    const p = defaultProject('Trim', { width: 1920, height: 1080, fps: 60, duration: 6 });
    p.clips[0].sourceIn = 1;
    p.clips[0].sourceOut = 5; // timeline 0..4
    load(p);
    get().setCurrentTime(1.0);
    expect(get().splitClipAtPlayhead()).toBe(true);
    expect(get().project!.clips.map((c) => [c.sourceIn, c.sourceOut])).toEqual([[1, 2], [2, 5]]);
    expect(timelineDuration(get().project!)).toBeCloseTo(4, 6);
  });

  it('splits the correct clip among several and keeps earlier clips intact', () => {
    load();
    get().setCurrentTime(2);
    get().splitClipAtPlayhead(); // [0,2] + [2,6]
    get().setCurrentTime(4);
    expect(get().splitClipAtPlayhead()).toBe(true);
    expect(get().project!.clips.map((c) => [c.sourceIn, c.sourceOut])).toEqual([[0, 2], [2, 4], [4, 6]]);
    expect(timelineDuration(get().project!)).toBeCloseTo(6, 6);
  });

  it('trimClip clamps both edges, updates source.duration and re-clamps zooms', () => {
    const p = defaultProject('Trim', { width: 1920, height: 1080, fps: 60, duration: 6 });
    p.zooms = [{
      id: 'z', start: 4, end: 6, scale: 2, target: { x: 0.5, y: 0.5 }, keyframes: [],
      followCursor: false, followDeadzone: 0.4, springPreset: 'mellow', spring: { ...SPRING_PRESETS.mellow }, origin: 'manual',
    }];
    load(p);
    const id = get().project!.clips[0].id;

    get().trimClip(id, 'start', 1.5);
    expect(get().project!.clips[0].sourceIn).toBeCloseTo(1.5, 6);
    expect(timelineDuration(get().project!)).toBeCloseTo(4.5, 6);

    get().trimClip(id, 'start', 99);
    expect(get().project!.clips[0].sourceIn).toBeCloseTo(5.88, 6);
    get().trimClip(id, 'start', -5);
    expect(get().project!.clips[0].sourceIn).toBe(0);

    // A trim below the 0.12 s minimum clamps to sourceIn + 0.12.
    get().trimClip(id, 'end', 0.001);
    expect(get().project!.clips[0].sourceOut).toBeCloseTo(0.12, 6);
    // zoom was clamped to the 0.12 s timeline and then dropped for being shorter than the minimum
    expect(get().project!.zooms).toHaveLength(0);

    // Trimming out can never exceed the recorded source duration (6 s), so 8 clamps back to 6.
    get().trimClip(id, 'end', 8);
    expect(get().project!.clips[0].sourceOut).toBe(6);
    expect(get().project!.source.duration).toBe(6);
    expect(timelineDuration(get().project!)).toBeCloseTo(6, 6);
  });

  it('trimming the end shortens the timeline and clamps zooms inside it', () => {
    const p = defaultProject('TrimZoom', { width: 1920, height: 1080, fps: 60, duration: 6 });
    p.zooms = [{
      id: 'z', start: 4, end: 6, scale: 2, target: { x: 0.5, y: 0.5 }, keyframes: [],
      followCursor: false, followDeadzone: 0.4, springPreset: 'mellow', spring: { ...SPRING_PRESETS.mellow }, origin: 'manual',
    }];
    load(p);
    get().trimClip(get().project!.clips[0].id, 'end', 3.0);
    const z = get().project!.zooms[0];
    expect(z.end).toBeLessThanOrEqual(3.0 + 1e-9);
    expect(z.start).toBeLessThanOrEqual(3.0 - 0.2 + 1e-9);
    expect(z.end - z.start).toBeGreaterThan(0);
  });

  it('setClipSpeed changes timeline length and clamps to 0.5–2×', () => {
    load();
    const id = get().project!.clips[0].id;
    get().setClipSpeed(id, 2);
    expect(get().project!.clips[0].speed).toBe(2);
    expect(timelineDuration(get().project!)).toBeCloseTo(3, 6);
    get().setClipSpeed(id, 0.5);
    expect(timelineDuration(get().project!)).toBeCloseTo(12, 6);
    get().setClipSpeed(id, 99);
    expect(get().project!.clips[0].speed).toBe(2);
    get().setClipSpeed(id, 0.01);
    expect(get().project!.clips[0].speed).toBe(0.5);
    get().setClipSpeed('missing', 2);
    expect(get().project!.clips[0].speed).toBe(0.5);
  });

  it('rippleDeleteClip removes the clip and ripples the rest left', () => {
    load();
    const firstId = get().project!.clips[0].id;
    get().setCurrentTime(3.5);
    get().splitClipAtPlayhead(); // [0,3.5] (firstId) + [3.5,6]
    get().selectClip(firstId);
    get().deleteSelection();
    expect(get().project!.clips).toHaveLength(1);
    expect(get().project!.clips[0].sourceIn).toBeCloseTo(3.5, 6);
    expect(get().project!.clips[0].sourceOut).toBe(6);
    expect(timelineDuration(get().project!)).toBeCloseTo(2.5, 6);
    expect(get().selectedClipId).toBe(get().project!.clips[0].id);
  });

  it('rippleDeleteClip refuses to delete the last remaining clip', () => {
    load();
    const before = get().project;
    expect(get().rippleDeleteClip(before!.clips[0].id)).toBe(false);
    expect(get().project).toBe(before);
    expect(get().history.past).toHaveLength(0);
    expect(get().toast).toMatchObject({ kind: 'info' });
    expect(get().toast!.message).toMatch(/at least one video clip/);
    expect(get().rippleDeleteClip('nope')).toBe(false);
  });

  it('deleteSelection prioritizes the selected zoom over the selected clip', () => {
    load();
    const zid = addZoomAt(1);
    get().selectClip(get().project!.clips[0].id);
    get().setCurrentTime(2);
    get().selectZoom(zid);
    get().deleteSelection();
    expect(get().project!.zooms).toHaveLength(0);
    expect(get().project!.clips).toHaveLength(1);
    expect(get().selectedZoomId).toBeNull();
  });
});

describe('zoom editing', () => {
  it('addZoomAtPlayhead creates a manual 2 s zoom centered on (0.5,0.5) without telemetry', () => {
    load();
    const id = addZoomAt(1.0);
    const z = zoomOf(id);
    expect(z.start).toBe(1);
    expect(z.end).toBe(3);
    expect(z.scale).toBe(2);
    expect(z.origin).toBe('manual');
    expect(z.followCursor).toBe(true);
    expect(z.target).toEqual({ x: 0.5, y: 0.5 });
    expect(z.keyframes).toEqual([{ t: 1, x: 0.5, y: 0.5 }]);
    expect(get().selectedZoomId).toBe(id);
    expect(get().selectedClipId).toBeNull();
    expect(get().inspectorTab).toBe('zoom');
    expect(get().history.past).toHaveLength(1);
  });

  it('addZoomAtPlayhead reuses the zoom already active at the playhead', () => {
    load();
    const id = addZoomAt(1.0);
    get().setCurrentTime(2.0);
    expect(get().addZoomAtPlayhead()).toBe(id);
    expect(get().project!.zooms).toHaveLength(1);
    expect(get().history.past).toHaveLength(1);
    // Outside the segment a new one is created.
    get().setCurrentTime(4.0);
    const id2 = get().addZoomAtPlayhead();
    expect(id2).not.toBe(id);
    expect(get().project!.zooms).toHaveLength(2);
  });

  it('addZoomAtPlayhead truncates to avoid overlapping the next zoom and clamps at the end', () => {
    load();
    const later = addZoomAt(3.5);
    expect(zoomOf(later).start).toBe(3.5);
    expect(zoomOf(later).end).toBeCloseTo(5.5, 6);

    const earlier = addZoomAt(0.2);
    expect(zoomOf(earlier).start).toBe(0.2);
    expect(zoomOf(earlier).end).toBeCloseTo(2.2, 6); // 3.5 is far enough away to keep the full 2 s
    expect(get().project!.zooms.map((z) => z.start)).toEqual([0.2, 3.5]);

    // Near the end of the timeline the zoom is pulled back to the 0.3 s minimum and clamped to 6 s.
    load();
    const last = addZoomAt(5.9);
    expect(zoomOf(last).start).toBeCloseTo(5.7, 6);
    expect(zoomOf(last).end).toBe(6);
  });

  it('truncates a new zoom when it would overlap the following zoom', () => {
    load();
    get().setCurrentTime(1.0);
    const first = get().addZoomAtPlayhead()!; // [1,3]
    get().setCurrentTime(0.2);
    const second = get().addZoomAtPlayhead()!; // [0.2, 2.2] → clamped to before 1.0
    const z = zoomOf(second);
    expect(z.start).toBeCloseTo(0.2, 6);
    expect(z.end).toBeCloseTo(0.95, 6);
    expect(z.end).toBeLessThan(zoomOf(first).start);
  });

  it('addZoomAtPlayhead targets the smoothed cursor when telemetry exists', () => {
    const p = defaultProject('T', { width: 1920, height: 1080, fps: 60, duration: 6 });
    p.telemetry = buildDemoTelemetry();
    p.cursor.smoothing = 0;
    load(p);
    const id = addZoomAt(1.0); // cursor resting on the Styles nav item (0.09375, 0.40)
    const z = zoomOf(id);
    expect(z.target.x).toBe(0.25); // clamped camera center at 2×
    expect(z.target.y).toBeCloseTo(0.4, 2);
    expect(z.keyframes[0].x).toBeCloseTo(0.09375, 4);
    expect(z.keyframes[0].y).toBeCloseTo(0.4, 2);
  });

  it('autoZoomFromClicks replaces zooms with 3 click-cluster segments from demo telemetry', () => {
    const p = defaultProject('Auto', { width: 1920, height: 1080, fps: 60, duration: 6 });
    p.telemetry = buildDemoTelemetry();
    load(p);
    expect(get().autoZoomFromClicks()).toBe(3);
    const zooms = get().project!.zooms;
    expect(zooms).toHaveLength(3);
    expect(zooms.map((z) => [Number(z.start.toFixed(2)), Number(z.end.toFixed(2))])).toEqual([
      [0.07, 2.41],
      [2.6, 4.3],
      [4.5, 6],
    ]);
    expect(zooms.every((z) => z.origin === 'auto' && z.scale === 2 && z.springPreset === 'mellow')).toBe(true);
    expect(get().selectedZoomId).toBe(zooms[0].id);
    expect(get().selectedClipId).toBeNull();
    expect(get().inspectorTab).toBe('zoom');
    expect(get().history.past).toHaveLength(1);
    get().undo();
    expect(get().project!.zooms).toHaveLength(0);
  });

  it('autoZoomFromClicks uses project camera defaults and reports when there are no clicks', () => {
    const p = defaultProject('Auto', { width: 1920, height: 1080, fps: 60, duration: 6 });
    p.telemetry = buildDemoTelemetry();
    p.camera = { defaultSpring: 'quick', defaultScale: 2.5, motionBlur: 0.6 };
    load(p);
    expect(get().autoZoomFromClicks()).toBe(3);
    for (const z of get().project!.zooms) {
      expect(z.scale).toBe(2.5);
      expect(z.springPreset).toBe('quick');
      expect(z.spring).toEqual(SPRING_PRESETS.quick);
    }

    load();
    expect(get().autoZoomFromClicks()).toBe(0);
    expect(get().project!.zooms).toHaveLength(0);
    expect(get().history.past).toHaveLength(0);
    expect(get().toast).toMatchObject({ kind: 'info' });
    expect(get().toast!.message).toMatch(/No click events/);
  });

  it('updateZoom moves segments with their keyframes and clamps ranges', () => {
    load();
    const id = addZoomAt(1.0); // [1,3], keyframe at 1
    get().updateZoom(id, { start: 1.5, end: 3.5 });
    expect(zoomOf(id).start).toBe(1.5);
    expect(zoomOf(id).end).toBe(3.5);
    expect(zoomOf(id).keyframes).toEqual([{ t: 1.5, x: 0.5, y: 0.5 }]);

    // Moving beyond the end clamps to [total-0.2, total] and clamps keyframes into range.
    get().updateZoom(id, { start: 5.5, end: 9 });
    expect(zoomOf(id).start).toBe(5.5);
    expect(zoomOf(id).end).toBe(6);
    expect(zoomOf(id).keyframes).toEqual([{ t: 5.5, x: 0.5, y: 0.5 }]);

    // Resize clamps to at least 0.2 s and keyframes are clamped into the new range.
    get().updateZoom(id, { start: -4, end: 0.01 });
    expect(zoomOf(id).start).toBe(0);
    expect(zoomOf(id).end).toBe(0.2);
    expect(zoomOf(id).keyframes[0].t).toBeCloseTo(0.2, 9);

    get().updateZoom('missing', { start: 1 });
    expect(get().project!.zooms).toHaveLength(1);
  });

  it('updateZoom clamps scale, target, deadzone, and resolves spring presets', () => {
    load();
    const id = addZoomAt(1.0);
    get().updateZoom(id, { scale: 9 });
    expect(zoomOf(id).scale).toBe(3.5);
    get().updateZoom(id, { scale: 0.2 });
    expect(zoomOf(id).scale).toBe(1.25);
    get().updateZoom(id, { scale: 2.75 });
    expect(zoomOf(id).scale).toBe(2.75);

    get().updateZoom(id, { target: { x: 2, y: -1 } });
    expect(zoomOf(id).target).toEqual({ x: 1, y: 0 });
    get().updateZoom(id, { followDeadzone: 5 });
    expect(zoomOf(id).followDeadzone).toBe(0.8);
    get().updateZoom(id, { followDeadzone: 0 });
    expect(zoomOf(id).followDeadzone).toBe(0.15);

    get().updateZoom(id, { springPreset: 'quick' });
    expect(zoomOf(id).springPreset).toBe('quick');
    expect(zoomOf(id).spring).toEqual(SPRING_PRESETS.quick);
    get().updateZoom(id, { springPreset: 'rapid', spring: { stiffness: 500, damping: 40 } });
    expect(zoomOf(id).spring).toEqual({ stiffness: 500, damping: 40 });
    get().updateZoom(id, { springPreset: 'rapid' });
    expect(zoomOf(id).spring).toEqual(SPRING_PRESETS.rapid);

    get().updateZoom(id, { keyframes: [{ t: 2, x: 0.4, y: 0.6 }] });
    expect(zoomOf(id).keyframes).toEqual([{ t: 2, x: 0.4, y: 0.6 }]);
    get().updateZoom(id, { origin: 'auto' });
    expect(zoomOf(id).origin).toBe('auto');
  });

  it('updateZoom keeps the zoom list sorted by start time', () => {
    const p = defaultProject('Sort', { width: 1920, height: 1080, fps: 60, duration: 10 });
    load(p);
    const a = addZoomAt(1);
    const b = addZoomAt(6);
    expect(get().project!.zooms.map((z) => z.id)).toEqual([a, b]);
    get().updateZoom(a, { start: 8, end: 9.99 });
    expect(get().project!.zooms.map((z) => z.id)).toEqual([b, a]);
  });

  it('setZoomSpring clamps custom stiffness/damping', () => {
    load();
    const id = addZoomAt(1);
    get().setZoomSpring(id, 'rapid');
    expect(zoomOf(id).springPreset).toBe('rapid');
    expect(zoomOf(id).spring).toEqual(SPRING_PRESETS.rapid);
    get().setZoomSpring(id, 'custom', { stiffness: 9999, damping: 1 });
    expect(zoomOf(id).springPreset).toBe('custom');
    expect(zoomOf(id).spring).toEqual({ stiffness: 900, damping: 2 });
    get().setZoomSpring(id, 'custom', { stiffness: 1, damping: 999 });
    expect(zoomOf(id).spring).toEqual({ stiffness: 20, damping: 120 });
  });

  it('setZoomTarget pins a fixed target and clears keyframes; setZoomFollow restores cursor following', () => {
    load();
    const id = addZoomAt(1);
    get().setZoomTarget(id, { x: 1.5, y: -0.5 });
    expect(zoomOf(id).target).toEqual({ x: 1, y: 0 });
    expect(zoomOf(id).followCursor).toBe(false);
    expect(zoomOf(id).keyframes).toEqual([]);

    get().setZoomFollow(id, true);
    expect(zoomOf(id).followCursor).toBe(true);
    expect(zoomOf(id).keyframes).toEqual([{ t: zoomOf(id).start, x: 1, y: 0 }]);

    get().setZoomFollow(id, false);
    expect(zoomOf(id).followCursor).toBe(false);
    expect(zoomOf(id).keyframes).toEqual([]);
  });

  it('duplicateZoom places the copy after the source, or before it when there is no room', () => {
    load();
    get().setCurrentTime(1);
    const id = get().addZoomAtPlayhead()!; // [1,3], keyframe at t=1
    const copyId = get().duplicateZoom(id)!;
    expect(copyId).not.toBe(id);
    const copy = zoomOf(copyId);
    expect(copy.origin).toBe('manual');
    expect(copy.start).toBeCloseTo(3.05, 6);
    expect(copy.end).toBeCloseTo(5.05, 6);
    expect(copy.keyframes).toEqual([{ t: 3.05, x: 0.5, y: 0.5 }]);
    expect(get().project!.zooms.map((z) => z.id)).toEqual([id, copyId]);
    expect(get().selectedZoomId).toBe(copyId);

    // No room after → placed before the source.
    load();
    const late = addZoomAt(3.9); // [3.9, 5.9] → duplicate needs 5.95..7.95 (no room)
    const before = zoomOf(get().duplicateZoom(late)!);
    expect(before.start).toBeCloseTo(3.9 - 2.0 - 0.05, 6);
    expect(before.end).toBeCloseTo(3.85, 6);
    expect(before.end).toBeLessThan(zoomOf(late).start);

    // Duplicating an auto zoom marks the copy as manual and shifts its keyframes.
    load();
    const p = defaultProject('Dup', { width: 1920, height: 1080, fps: 60, duration: 8 });
    load(p);
    const auto = addZoomAt(1);
    get().updateZoom(auto, { origin: 'auto', keyframes: [{ t: 1.2, x: 0.3, y: 0.7 }] });
    const manualCopy = zoomOf(get().duplicateZoom(auto)!);
    expect(manualCopy.origin).toBe('manual');
    expect(manualCopy.keyframes[0].t).toBeCloseTo(1.2 + (manualCopy.start - 1), 6);
    expect(manualCopy.keyframes[0].x).toBe(0.3);

    expect(get().duplicateZoom('nope')).toBeNull();
  });

  it('removeZoom deletes the segment and clears its selection', () => {
    load();
    const a = addZoomAt(1);
    const b = addZoomAt(4);
    get().selectZoom(b);
    get().removeZoom(b);
    expect(get().project!.zooms.map((z) => z.id)).toEqual([a]);
    expect(get().selectedZoomId).toBeNull();
    get().removeZoom(a);
    expect(get().project!.zooms).toHaveLength(0);
    expect(get().project!.clips).toHaveLength(1);
  });
});

describe('playback & UI state', () => {
  it('clamps current time to the timeline and steps frames at 1/60 s', () => {
    load();
    get().setCurrentTime(-5);
    expect(get().currentTime).toBe(0);
    get().setCurrentTime(999);
    expect(get().currentTime).toBe(6);
    get().setCurrentTime(Number.NaN);
    expect(get().currentTime).toBe(0);
    get().stepFrame(1);
    expect(get().currentTime).toBeCloseTo(1 / 60, 9);
    get().stepFrame(-1);
    expect(get().currentTime).toBeCloseTo(0, 9);
    get().stepFrame(-1);
    expect(get().currentTime).toBe(0);
  });

  it('togglePlay restarts from the end and pauses/resumes', () => {
    load();
    expect(get().isPlaying).toBe(false);
    get().togglePlay();
    expect(get().isPlaying).toBe(true);
    get().setCurrentTime(6);
    get().togglePlay(); // pauses at the end
    expect(get().isPlaying).toBe(false);
    get().togglePlay(); // restarting from the end rewinds to 0
    expect(get().isPlaying).toBe(true);
    expect(get().currentTime).toBe(0);
  });

  it('opening the export modal stops playback', () => {
    load();
    get().setPlaying(true);
    get().setExportModalOpen(true);
    expect(get().exportModalOpen).toBe(true);
    expect(get().isPlaying).toBe(false);
    get().setExportModalOpen(false);
    expect(get().exportModalOpen).toBe(false);
  });

  it('clamps timeline zoom and scroll', () => {
    load();
    get().setTimelineZoom(9999);
    expect(get().timelineZoom).toBe(480);
    get().setTimelineZoom(1);
    expect(get().timelineZoom).toBe(36);
    get().setTimelineZoom(120);
    expect(get().timelineZoom).toBe(120);
    get().setTimelineScroll(-20);
    expect(get().timelineScroll).toBe(0);
    get().setTimelineScroll(340);
    expect(get().timelineScroll).toBe(340);
  });

  it('zoom and clip selections are mutually exclusive', () => {
    load();
    get().setCurrentTime(1);
    const zid = get().addZoomAtPlayhead()!;
    get().selectClip(get().project!.clips[0].id);
    expect(get().selectedZoomId).toBeNull();
    expect(get().inspectorTab).toBe('zoom'); // stays on the zoom tab
    get().selectZoom(zid);
    expect(get().selectedClipId).toBeNull();
    expect(get().inspectorTab).toBe('zoom');
    get().selectZoom(null);
    expect(get().selectedZoomId).toBeNull();
    get().setInspectorTab('audio');
    expect(get().inspectorTab).toBe('audio');
  });

  it('closeProject resets editor state', () => {
    load();
    get().setCurrentTime(3);
    get().updateCursor({ size: 2 });
    get().setExportModalOpen(true);
    get().closeProject();
    const s = get();
    expect(s.project).toBeNull();
    expect(s.projectDir).toBeNull();
    expect(s.currentTime).toBe(0);
    expect(s.isPlaying).toBe(false);
    expect(s.history.past).toHaveLength(0);
    expect(s.dirty).toBe(false);
    expect(s.exportModalOpen).toBe(false);
  });

  it('projectDuration and requireProject helpers', () => {
    load();
    expect(projectDuration(get().project)).toBe(6);
    expect(projectDuration(null)).toBe(0);
    expect(requireProject().name).toBe('Store Test');
    useEditorStore.setState({ project: null });
    expect(() => requireProject()).toThrow(/No project loaded/);
  });

  it('tracks recently opened project folders, de-duplicated and newest first', async () => {
    useEditorStore.setState({ recentProjects: [] });
    const bundle = (dir: string) => ({
      dir, project: defaultProject('Recent', { width: 1280, height: 720, fps: 30, duration: 2 }),
      assetPaths: {}, assetUrls: {}, missing: [],
    });
    await get().applyBundle(bundle('C:/Projects/Alpha.cflow'));
    await get().applyBundle(bundle('C:/Projects/Beta.cflow'));
    expect(get().recentProjects.slice(0, 2)).toEqual(['C:/Projects/Beta.cflow', 'C:/Projects/Alpha.cflow']);
    await get().applyBundle(bundle('C:/Projects/Alpha.cflow'));
    expect(get().recentProjects.slice(0, 2)).toEqual(['C:/Projects/Alpha.cflow', 'C:/Projects/Beta.cflow']);
    expect(new Set(get().recentProjects).size).toBe(get().recentProjects.length);
    get().closeProject();
    // Closing the editor keeps the recent-folder list available from the Project menu.
    expect(get().recentProjects[0]).toBe('C:/Projects/Alpha.cflow');
  });
});
