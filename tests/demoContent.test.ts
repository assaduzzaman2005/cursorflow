import { describe, expect, it } from 'vitest';
import {
  DEMO_CLICK_TIMES, DEMO_CLICKS, DEMO_DURATION, DEMO_FPS, DEMO_HEIGHT, DEMO_KEYS, DEMO_KEY_TIMES,
  DEMO_SAMPLE_RATE, DEMO_TARGETS, DEMO_WIDTH, buildDemoProject, buildDemoTelemetry, demoPackageName,
  demoPointerAt, synthesizeDemoAudio,
} from '../src/engine/demoContent';
import { generateAutoZoomSegments } from '../src/engine/autoZoom';
import { timelineDuration } from '../src/types/project';

describe('demo constants and click/key script', () => {
  it('declares a 6 s 1920×1080@60 demo', () => {
    expect(DEMO_WIDTH).toBe(1920);
    expect(DEMO_HEIGHT).toBe(1080);
    expect(DEMO_FPS).toBe(60);
    expect(DEMO_DURATION).toBe(6.0);
    expect(DEMO_SAMPLE_RATE).toBe(48000);
    expect(demoPackageName()).toBe('Sample Demo.cflow');
  });

  it('has 6 left clicks in the three clusters and 4 keyboard combos', () => {
    expect(DEMO_CLICKS).toHaveLength(6);
    expect(DEMO_CLICKS.every((c) => c.btn === 'left')).toBe(true);
    expect(DEMO_CLICKS.map((c) => c.t)).toEqual([0.42, 0.7, 1.06, 2.95, 4.85, 5.15]);
    expect(DEMO_CLICKS.map((c) => [c.x, c.y])).toEqual([
      [DEMO_TARGETS.navLayers.x, DEMO_TARGETS.navLayers.y],
      [DEMO_TARGETS.navAssets.x, DEMO_TARGETS.navAssets.y],
      [DEMO_TARGETS.navStyles.x, DEMO_TARGETS.navStyles.y],
      [DEMO_TARGETS.presentButton.x, DEMO_TARGETS.presentButton.y],
      [DEMO_TARGETS.loopButton.x, DEMO_TARGETS.loopButton.y],
      [DEMO_TARGETS.motionButton.x, DEMO_TARGETS.motionButton.y],
    ]);
    expect(DEMO_CLICK_TIMES.present).toBe(2.95);
    for (const c of DEMO_CLICKS) {
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.x).toBeLessThanOrEqual(1);
      expect(c.y).toBeGreaterThanOrEqual(0);
      expect(c.y).toBeLessThanOrEqual(1);
    }
    expect(DEMO_KEYS).toEqual([
      { t: DEMO_KEY_TIMES.palette, combo: 'Ctrl+K' },
      { t: DEMO_KEY_TIMES.present, combo: 'Ctrl+Shift+P' },
      { t: DEMO_KEY_TIMES.confirm, combo: 'Enter' },
      { t: DEMO_KEY_TIMES.save, combo: 'Ctrl+S' },
    ]);
  });
});

describe('demoPointerAt', () => {
  it('sits on click targets at click times and clamps outside the timeline', () => {
    expect(demoPointerAt(0.42).x).toBeCloseTo(DEMO_TARGETS.navLayers.x, 6);
    expect(demoPointerAt(0.42).y).toBeCloseTo(DEMO_TARGETS.navLayers.y, 6);
    expect(demoPointerAt(0.42).shape).toBe('pointer');
    expect(demoPointerAt(2.95).x).toBeCloseTo(DEMO_TARGETS.presentButton.x, 5);
    expect(demoPointerAt(2.95).y).toBeCloseTo(DEMO_TARGETS.presentButton.y, 5);
    expect(demoPointerAt(4.85).y).toBeCloseTo(DEMO_TARGETS.loopButton.y, 5);
    expect(demoPointerAt(5.15).y).toBeCloseTo(DEMO_TARGETS.motionButton.y, 5);
    expect(demoPointerAt(-1)).toEqual({ x: 0.43, y: 0.64, shape: 'arrow' });
    expect(demoPointerAt(99)).toEqual({ x: 0.5, y: 0.62, shape: 'arrow' });
    expect(demoPointerAt(1.9).shape).toBe('ibeam');
    expect(demoPointerAt(3.2).shape).toBe('wait');
  });

  it('every waypoint coordinate is normalized within [0,1]', () => {
    for (let t = 0; t <= 6; t += 0.05) {
      const p = demoPointerAt(t);
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(1);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(1);
    }
  });
});

describe('buildDemoTelemetry', () => {
  const telemetry = buildDemoTelemetry();

  it('contains exactly 6 click downs with matching ups, 4 keys and plenty of moves', () => {
    const downs = telemetry.filter((e) => e.e === 'down');
    const ups = telemetry.filter((e) => e.e === 'up');
    const keys = telemetry.filter((e) => e.e === 'key');
    const moves = telemetry.filter((e) => e.e === 'move');
    const wheels = telemetry.filter((e) => e.e === 'wheel');
    expect(downs).toHaveLength(6);
    expect(ups).toHaveLength(6);
    expect(keys).toHaveLength(4);
    expect(wheels).toHaveLength(0);
    expect(moves.length).toBeGreaterThan(60);
    expect(keys.map((k) => k.combo)).toEqual(['Ctrl+K', 'Ctrl+Shift+P', 'Enter', 'Ctrl+S']);
    expect(downs.map((d) => d.t)).toEqual([0.42, 0.7, 1.06, 2.95, 4.85, 5.15]);
    for (let i = 0; i < 6; i++) {
      expect(ups[i].t).toBeGreaterThan(downs[i].t);
      expect(ups[i].t - downs[i].t).toBeLessThan(0.2);
      expect(ups[i].x).toBe(downs[i].x);
      expect(ups[i].y).toBe(downs[i].y);
      expect(downs[i].btn).toBe('left');
    }
  });

  it('is sorted by time, covers the full 6 s and keeps all coordinates normalized', () => {
    expect(telemetry.length).toBeGreaterThan(80);
    let prev = -Infinity;
    for (const ev of telemetry) {
      expect(Number.isFinite(ev.t)).toBe(true);
      expect(ev.t).toBeGreaterThanOrEqual(0);
      expect(ev.t).toBeLessThanOrEqual(6);
      expect(ev.t).toBeGreaterThanOrEqual(prev);
      prev = ev.t;
      expect(['move', 'down', 'up', 'key']).toContain(ev.e);
      if (ev.x !== undefined) {
        expect(Number.isFinite(ev.x)).toBe(true);
        expect(ev.x).toBeGreaterThanOrEqual(0);
        expect(ev.x).toBeLessThanOrEqual(1);
      }
      if (ev.y !== undefined) {
        expect(Number.isFinite(ev.y)).toBe(true);
        expect(ev.y).toBeGreaterThanOrEqual(0);
        expect(ev.y).toBeLessThanOrEqual(1);
      }
      if (ev.e === 'move' || ev.e === 'down' || ev.e === 'up') {
        expect(typeof ev.shape).toBe('string');
        expect(typeof ev.x).toBe('number');
        expect(typeof ev.y).toBe('number');
      }
    }
    expect(telemetry[0].t).toBe(0);
    // The deduped move stream stops once the pointer settles on its final waypoint (5.833 s).
    expect(telemetry[telemetry.length - 1].t).toBeGreaterThanOrEqual(5.8);
    expect(telemetry[telemetry.length - 1].t).toBeLessThanOrEqual(6);
  });

  it('is deterministic', () => {
    expect(buildDemoTelemetry()).toEqual(telemetry);
    expect(buildDemoTelemetry()).not.toBe(telemetry);
  });

  it('exercises several cursor shapes', () => {
    const shapes = new Set(telemetry.map((e) => e.shape).filter(Boolean));
    for (const s of ['arrow', 'pointer', 'ibeam', 'crosshair', 'resize_ew', 'wait']) {
      expect(shapes.has(s)).toBe(true);
    }
  });
});

describe('auto-zoom over the demo clicks', () => {
  it('yields 3 zoom segments at the documented ranges', () => {
    const segs = generateAutoZoomSegments(
      DEMO_CLICKS.map((c) => ({ t: c.t, x: c.x, y: c.y })),
      DEMO_DURATION,
      { scale: 2.0, springPreset: 'mellow' },
    );
    expect(segs).toHaveLength(3);
    expect(segs.map((s) => [s.start, s.end].map((v) => Number(v.toFixed(3))))).toEqual([
      [0.07, 2.41],
      [2.6, 4.3],
      [4.5, 6],
    ]);
    expect(segs.map((s) => s.keyframes.map((k) => k.t))).toEqual([[0.42, 0.7, 1.06], [2.95], [4.85, 5.15]]);
  });
});

describe('buildDemoProject', () => {
  const project = buildDemoProject();

  it('describes the 1920×1080@60 6 s demo with one full clip', () => {
    expect(project.name).toBe('Sample Demo');
    expect(project.source).toEqual({ width: 1920, height: 1080, fps: 60, duration: 6 });
    expect(project.clips).toHaveLength(1);
    expect(project.clips[0]).toMatchObject({ asset: 'screen.webm', sourceIn: 0, sourceOut: 6, speed: 1 });
    expect(timelineDuration(project)).toBeCloseTo(6, 9);
    expect(project.schemaVersion).toBe(1);
  });

  it('embeds the generated telemetry, 3 zoom segments, audio mix, webcam and keystroke HUD', () => {
    expect(project.telemetry).toEqual(buildDemoTelemetry());
    expect(project.zooms).toHaveLength(3);
    expect(project.zooms.every((z) => z.origin === 'auto' && z.scale === 2 && z.springPreset === 'mellow')).toBe(true);
    expect(project.zooms.map((z) => Number(z.start.toFixed(2)))).toEqual([0.07, 2.6, 4.5]);
    expect(project.assets).toEqual({ screen: 'screen.webm', system: 'system.wav', mic: 'mic.wav' });
    expect(project.audio).toEqual({
      system: { mute: false, volume: 0.75 },
      mic: { mute: false, volume: 0.7, noiseGate: true, gateThreshold: 0.018 },
    });
    expect(project.webcam).toEqual({ enabled: true, corner: 'br', shape: 'circle', size: 0.2, autoShrink: true, mirrored: true });
    expect(project.keystrokeHud).toEqual({ enabled: true, position: 'bottom', duration: 1.5 });
    expect(project.demo).toEqual({ placeholderWebcam: true, synthetic: true });
    expect(project.camera).toEqual({ defaultSpring: 'mellow', defaultScale: 2.0, motionBlur: 0.65 });
  });

  it('is deterministic apart from fresh ids and timestamps', () => {
    const again = buildDemoProject();
    expect(again.telemetry).toEqual(project.telemetry);
    expect(again.zooms.map((z) => [z.start, z.end, z.scale])).toEqual(project.zooms.map((z) => [z.start, z.end, z.scale]));
    expect(again.zooms[0].id).not.toBe(project.zooms[0].id);
  });
});

describe('synthesizeDemoAudio', () => {
  it('renders 6 s of deterministic 48 kHz stereo-ready mono float audio with bounded amplitude', () => {
    const a = synthesizeDemoAudio();
    expect(a.sampleRate).toBe(48000);
    expect(a.duration).toBe(6);
    expect(a.system).toHaveLength(288000);
    expect(a.mic).toHaveLength(288000);

    const stats = (data: Float32Array) => {
      let peak = 0;
      let sumSq = 0;
      let nonZero = 0;
      let nonFinite = 0;
      for (let i = 0; i < data.length; i++) {
        const v = data[i];
        if (!Number.isFinite(v)) { nonFinite += 1; continue; }
        const abs = Math.abs(v);
        if (abs > peak) peak = abs;
        if (abs > 1e-4) nonZero += 1;
        sumSq += v * v;
      }
      return { peak, rms: Math.sqrt(sumSq / data.length), nonZero, nonFinite };
    };
    const sys = stats(a.system);
    const mic = stats(a.mic);
    expect(sys.nonFinite).toBe(0);
    expect(mic.nonFinite).toBe(0);
    expect(sys.peak).toBeLessThanOrEqual(1);
    expect(mic.peak).toBeLessThanOrEqual(1);
    expect(sys.peak).toBeGreaterThan(0.1);
    expect(sys.peak).toBeLessThanOrEqual(1);
    expect(mic.peak).toBeGreaterThan(0.03);
    expect(mic.peak).toBeLessThanOrEqual(1);
    expect(sys.rms).toBeGreaterThan(0.03);
    expect(mic.rms).toBeGreaterThan(0.003);
    expect(sys.nonZero).toBeGreaterThan(250000);
    // Speech-like mic track has silent gaps between phrases.
    expect(mic.nonZero).toBeGreaterThan(60000);
    expect(mic.nonZero).toBeLessThan(230000);
  });

  it('fades in and out (starts and ends near silence)', () => {
    const { system, mic } = synthesizeDemoAudio();
    expect(Math.abs(system[0])).toBeLessThan(0.05);
    expect(Math.abs(system[system.length - 1])).toBeLessThan(0.05);
    expect(Math.abs(mic[0])).toBeLessThan(0.05);
    expect(Math.abs(mic[mic.length - 1])).toBeLessThan(0.05);
  });

  it('is deterministic for a fixed seed and honours custom sample rates', () => {
    const a = synthesizeDemoAudio();
    const b = synthesizeDemoAudio();
    expect(a.system[12345]).toBe(b.system[12345]);
    expect(a.mic[54321]).toBe(b.mic[54321]);
    expect(a.system).toEqual(b.system);
    expect(a.mic).toEqual(b.mic);
    const low = synthesizeDemoAudio(8000);
    expect(low.sampleRate).toBe(8000);
    expect(low.system).toHaveLength(48000);
    expect(low.mic).toHaveLength(48000);
  });
});
