import { describe, expect, it } from 'vitest';
import {
  ASPECT_RATIOS, CLIP_SPEEDS, CURSOR_SHAPES, aspectNameFromValue, aspectValue, clipAtTimelineTime, clipDuration,
  defaultProject, normalizeProject, timelineDuration, timelineTimesForSourceTime, type CursorFlowProject,
} from '../src/types/project';

function projectWithClips(clips: Array<{ sourceIn: number; sourceOut: number; speed: number }>): CursorFlowProject {
  const p = defaultProject('Clip Test', { width: 1920, height: 1080, fps: 60, duration: 20 });
  p.clips = clips.map((c, i) => ({ id: `clip_${i}`, asset: 'screen.webm', ...c }));
  return p;
}

describe('schema constants', () => {
  it('exposes 4 aspect ratios, 10 cursor shapes and 4 clip speeds', () => {
    expect(ASPECT_RATIOS).toEqual(['16:9', '9:16', '1:1', '4:3']);
    expect(CURSOR_SHAPES).toHaveLength(10);
    expect(new Set(CURSOR_SHAPES).size).toBe(10);
    expect(CLIP_SPEEDS).toEqual([0.5, 1, 1.5, 2]);
  });

  it('maps aspect names to numeric ratios and back', () => {
    expect(aspectValue('16:9')).toBeCloseTo(16 / 9, 12);
    expect(aspectValue('9:16')).toBeCloseTo(9 / 16, 12);
    expect(aspectValue('1:1')).toBe(1);
    expect(aspectValue('4:3')).toBeCloseTo(4 / 3, 12);
    expect(aspectNameFromValue(16 / 9)).toBe('16:9');
    expect(aspectNameFromValue(0.5625)).toBe('9:16');
    expect(aspectNameFromValue(1.0)).toBe('1:1');
    expect(aspectNameFromValue(1.34)).toBe('4:3');
    expect(aspectNameFromValue(2.35)).toBe('16:9');
  });
});

describe('clip durations & timeline mapping', () => {
  it('clipDuration divides source span by speed', () => {
    expect(clipDuration({ id: 'c', asset: 's', sourceIn: 1, sourceOut: 5, speed: 2 })).toBe(2);
    expect(clipDuration({ id: 'c', asset: 's', sourceIn: 0, sourceOut: 3, speed: 0.5 })).toBe(6);
    expect(clipDuration({ id: 'c', asset: 's', sourceIn: 0, sourceOut: 0.001, speed: 1 })).toBeCloseTo(0.001, 9);
  });

  it('timelineDuration sums every clip', () => {
    const p = projectWithClips([
      { sourceIn: 0, sourceOut: 2, speed: 1 },
      { sourceIn: 2, sourceOut: 6, speed: 2 },
      { sourceIn: 1, sourceOut: 1.5, speed: 0.5 },
    ]);
    expect(timelineDuration(p)).toBeCloseTo(2 + 2 + 1, 9);
    expect(timelineDuration(defaultProject())).toBe(6);
  });

  it('clipAtTimelineTime walks contiguous clips and speed-maps the source time', () => {
    const p = projectWithClips([
      { sourceIn: 0, sourceOut: 2, speed: 1 }, // tl [0, 2)
      { sourceIn: 2, sourceOut: 6, speed: 2 }, // tl [2, 4), src = 2 + (t-2)*2
      { sourceIn: 1, sourceOut: 1.5, speed: 0.5 }, // tl [2? no: 4, 5)
    ]);
    expect(timelineDuration(p)).toBeCloseTo(5, 9);
    const a = clipAtTimelineTime(p, 1)!;
    expect(a.index).toBe(0);
    expect(a.sourceTime).toBeCloseTo(1, 9);
    expect(a.clipStart).toBe(0);

    const b = clipAtTimelineTime(p, 3)!;
    expect(b.index).toBe(1);
    expect(b.sourceTime).toBeCloseTo(4, 9);
    expect(b.clipStart).toBe(2);

    const c = clipAtTimelineTime(p, 4.5)!;
    expect(c.index).toBe(2);
    expect(c.sourceTime).toBeCloseTo(1.25, 9);
    expect(c.clipStart).toBe(4);

    // Clamps beyond the end to the last clip's sourceOut region.
    const end = clipAtTimelineTime(p, 999)!;
    expect(end.index).toBe(2);
    expect(end.sourceTime).toBeCloseTo(1.5, 5); // clamped to totalDuration - 1e-6
    // Negative time clamps to the start.
    const neg = clipAtTimelineTime(p, -5)!;
    expect(neg.index).toBe(0);
    expect(neg.sourceTime).toBeCloseTo(0, 9);
    expect(clipAtTimelineTime(projectWithClips([]), 1)).toBeNull();
  });

  it('timelineTimesForSourceTime maps a source time into every clip that uses it', () => {
    const p = projectWithClips([
      { sourceIn: 0, sourceOut: 4, speed: 2 }, // tl [0,2)
      { sourceIn: 4, sourceOut: 6, speed: 1 }, // tl [2,4)
      { sourceIn: 1, sourceOut: 3, speed: 2 }, // tl [4,5) — repeats source 1..3
    ]);
    // source 2.0 → clip0 local (2-0)/2 = 1.0; clip2 local (2-1)/2 = 0.5 → tl 4.5
    expect(timelineTimesForSourceTime(p, 2.0)).toEqual([
      { t: 1.0, clipIndex: 0 },
      { t: 4.5, clipIndex: 2 },
    ]);
    // boundary source 4.0 belongs to clip0 (end) and clip1 (start)
    expect(timelineTimesForSourceTime(p, 4.0)).toEqual([
      { t: 2.0, clipIndex: 0 },
      { t: 2.0, clipIndex: 1 },
    ]);
    // outside all ranges
    expect(timelineTimesForSourceTime(p, 9)).toEqual([]);
    expect(timelineTimesForSourceTime(p, -1)).toEqual([]);
    // trimming sourceIn shifts timeline position
    const trimmed = projectWithClips([{ sourceIn: 2, sourceOut: 6, speed: 2 }]);
    expect(timelineTimesForSourceTime(trimmed, 3)).toEqual([{ t: 0.5, clipIndex: 0 }]);
    expect(timelineTimesForSourceTime(trimmed, 1)).toEqual([]);
  });
});

describe('defaultProject', () => {
  it('creates an empty-ish 6 s project matching the documented defaults', () => {
    const p = defaultProject('Hello', { width: 2560, height: 1440, fps: 30, duration: 12 });
    expect(p.schemaVersion).toBe(1);
    expect(p.name).toBe('Hello');
    expect(p.source).toEqual({ width: 2560, height: 1440, fps: 30, duration: 12 });
    expect(p.clips).toHaveLength(1);
    expect(p.clips[0]).toMatchObject({ asset: 'screen.webm', sourceIn: 0, sourceOut: 12, speed: 1 });
    expect(p.zooms).toEqual([]);
    expect(p.camera).toEqual({ defaultSpring: 'mellow', defaultScale: 2.0, motionBlur: 0.6 });
    expect(p.cursor).toEqual({
      pack: 'classic', size: 1.25, smoothing: 55, idleHide: true, idleDelay: 3.0,
      tilt: true, clickRipple: true, pressScale: true,
    });
    expect(p.style.background).toEqual({ mode: 'mesh', preset: 'obsidian', solid: '#101217' });
    expect(p.style.frame).toEqual({ aspectRatio: '16:9', padding: 0.055, borderRadius: 18, shadowOpacity: 0.5, shadowBlur: 1, border: true });
    expect(p.audio.system).toEqual({ mute: false, volume: 1 });
    expect(p.audio.mic).toEqual({ mute: false, volume: 1, noiseGate: false, gateThreshold: 0.02 });
    expect(p.webcam).toEqual({ enabled: false, corner: 'br', shape: 'circle', size: 0.22, autoShrink: true, mirrored: false });
    expect(p.keystrokeHud).toEqual({ enabled: true, position: 'bottom', duration: 1.4 });
    expect(p.id).toMatch(/^prj_/);
    expect(new Date(p.createdAt).toString()).not.toBe('Invalid Date');
  });
});

describe('normalizeProject', () => {
  it('fills defaults for empty/garbage input', () => {
    const p = normalizeProject(null);
    expect(p.schemaVersion).toBe(1);
    expect(p.name).toBe('Untitled');
    expect(p.source).toEqual({ width: 1920, height: 1080, fps: 60, duration: 6 });
    expect(p.clips).toHaveLength(1);
    expect(p.clips[0].sourceIn).toBe(0);
    expect(p.clips[0].sourceOut).toBe(6);
    expect(p.zooms).toEqual([]);
    expect(p.style.frame.aspectRatio).toBe('16:9');
    expect(p.clips[0].id).toBeTruthy();
  });

  it('clamps cursor, frame, camera and webcam ranges', () => {
    const raw = {
      cursor: { size: 99, smoothing: -5, idleDelay: 0.1, pack: 'dark', tilt: false },
      style: { frame: { padding: 9, borderRadius: 999 }, background: { mode: 'solid', solid: '#123456' } },
      camera: { motionBlur: 5, defaultScale: 50, defaultSpring: 'rapid' },
      webcam: { size: 0.01, enabled: true, corner: 'tl' },
      keystrokeHud: { duration: 99 },
      audio: { system: { volume: 9 }, mic: { noiseGate: true } },
    };
    const p = normalizeProject(raw);
    expect(p.cursor.size).toBe(3);
    expect(p.cursor.smoothing).toBe(0);
    expect(p.cursor.idleDelay).toBe(0.1);
    expect(p.cursor.pack).toBe('dark');
    expect(p.cursor.tilt).toBe(false);
    expect(p.style.frame.padding).toBe(0.15);
    expect(p.style.frame.borderRadius).toBe(64);
    expect(p.style.background.mode).toBe('solid');
    expect(p.style.background.solid).toBe('#123456');
    expect(p.camera.motionBlur).toBe(1);
    expect(p.camera.defaultScale).toBe(50);
    expect(p.webcam.size).toBe(0.12);
    expect(p.webcam.enabled).toBe(true);
    expect(p.webcam.corner).toBe('tl');
    expect(p.keystrokeHud.duration).toBe(99);
    expect(p.audio.system.volume).toBe(9);
    expect(p.audio.mic.noiseGate).toBe(true);
    expect(p.audio.mic.volume).toBe(1); // default filled
  });

  it('sanitizes clips, zooms and timeline bounds', () => {
    const raw = {
      source: { width: 1280, height: 720, fps: 30, duration: 10 },
      assets: { screen: 'custom.webm', mic: 'mic.wav' },
      clips: [
        { id: 'a', sourceIn: -3, sourceOut: 4, speed: 9 },
        { id: 'b', sourceIn: 4, sourceOut: 9, speed: 0.01 },
      ],
      zooms: [
        { id: 'z2', start: 8.5, end: 99, scale: 9, target: { x: 2, y: -1 }, springPreset: 'quick' },
        { id: 'z1', start: 0, end: 2, scale: 0.1, followDeadzone: 5 },
        { id: 'drop', start: 1, end: 1.01 },
        { id: 'z3', start: -4, end: 0.05, origin: 'auto' },
      ],
    };
    const p = normalizeProject(raw);
    expect(p.clips).toHaveLength(2);
    expect(p.clips[0]).toMatchObject({ id: 'a', sourceIn: 0, sourceOut: 4, speed: 4, asset: 'custom.webm' });
    expect(p.clips[1]).toMatchObject({ id: 'b', sourceIn: 4, sourceOut: 9, speed: 0.25, asset: 'custom.webm' });
    // timeline: clip a = 4/4 = 1 s, clip b = 5/0.25 = 20 s → total 21 s
    expect(timelineDuration(p)).toBeCloseTo(21, 9);
    const ids = p.zooms.map((z) => z.id);
    // 'drop' is widened to the 0.2 s minimum, so it survives; z1/z3 tie at start 0 and keep input order.
    expect(ids).toEqual(['z1', 'z3', 'drop', 'z2']);
    const drop = p.zooms.find((z) => z.id === 'drop')!;
    expect(drop.start).toBe(1);
    expect(drop.end).toBeCloseTo(1.2, 9);
    const z3 = p.zooms.find((z) => z.id === 'z3')!;
    expect(z3.start).toBe(0);
    expect(z3.end).toBe(0.2);
    expect(z3.origin).toBe('auto');
    const z2 = p.zooms.find((z) => z.id === 'z2')!;
    expect(z2.start).toBeCloseTo(8.5, 9);
    expect(z2.end).toBeCloseTo(21, 9);
    expect(z2.scale).toBe(3.5);
    expect(z2.origin).toBe('manual'); // anything not 'auto' normalizes to manual
    const z1 = p.zooms.find((z) => z.id === 'z1')!;
    expect(z1.scale).toBe(1.25);
    expect(z1.followDeadzone).toBe(0.8);
    expect(p.assets.mic).toBe('mic.wav');
    expect(p.assets.screen).toBe('custom.webm');
  });

  it('preserves telemetry, keyframes, spring params and sort order', () => {
    const telemetry = [{ t: 100, x: 0.5, y: 0.5, e: 'move' as const }];
    const p = normalizeProject({
      telemetry,
      zooms: [
        { id: 'late', start: 4, end: 5, springPreset: 'custom', spring: { stiffness: 321, damping: 45 }, keyframes: [{ t: 4, x: 0.2, y: 0.3 }], origin: 'auto' },
        { id: 'early', start: 1, end: 2 },
      ],
      demo: { placeholderWebcam: true, synthetic: true },
    });
    expect(p.telemetry).toBe(telemetry);
    expect(p.zooms[0].id).toBe('early');
    expect(p.zooms[1]).toMatchObject({ id: 'late', origin: 'auto', springPreset: 'custom', spring: { stiffness: 321, damping: 45 } });
    expect(p.zooms[1].keyframes).toEqual([{ t: 4, x: 0.2, y: 0.3 }]);
    expect(p.zooms[1].followCursor).toBe(true);
    expect(p.demo).toEqual({ placeholderWebcam: true, synthetic: true });
  });
});
