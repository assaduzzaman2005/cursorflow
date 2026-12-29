import { describe, expect, it } from 'vitest';
import { computeLayout, outputPointToVideo, pointInRect, videoPointToOutput } from '../src/engine/layout';

describe('computeLayout', () => {
  it('fits a 16:9 source into a 16:9 canvas with exact padding', () => {
    const l = computeLayout(1920, 1080, 1920, 1080, 0.055);
    expect(l.paddingPx).toBeCloseTo(59.4, 9);
    expect(l.rect.y).toBeCloseTo(59.4, 9);
    expect(l.rect.h).toBeCloseTo(961.2, 9);
    expect(l.rect.w).toBeCloseTo(1708.8, 9);
    expect(l.rect.x).toBeCloseTo(105.6, 9);
    expect(l.refScale).toBe(1);
    expect(l.outW).toBe(1920);
    expect(l.outH).toBe(1080);
  });

  it('letterboxes a 16:9 source into a square canvas', () => {
    const l = computeLayout(1080, 1080, 1920, 1080, 0);
    expect(l.rect).toEqual({ x: 0, y: 236.25, w: 1080, h: 607.5 });
    expect(l.refScale).toBe(1);
  });

  it('fits a landscape source into a 9:16 portrait canvas', () => {
    const l = computeLayout(1080, 1920, 1920, 1080, 0.05);
    expect(l.paddingPx).toBeCloseTo(54, 9);
    expect(l.rect.w).toBeCloseTo(972, 9);
    expect(l.rect.h).toBeCloseTo(546.75, 9);
    expect(l.rect.x).toBeCloseTo(54, 9);
    expect(l.rect.y).toBeCloseTo(686.625, 9);
    expect(l.refScale).toBe(1);
  });

  it('scales reference pixels for 4K / 1440p / 720p outputs', () => {
    expect(computeLayout(3840, 2160, 1920, 1080, 0.055).refScale).toBe(2);
    expect(computeLayout(2560, 1440, 1920, 1080, 0.055).refScale).toBeCloseTo(1440 / 1080, 12);
    expect(computeLayout(1280, 720, 1920, 1080, 0.055).refScale).toBeCloseTo(720 / 1080, 12);
    const l4k = computeLayout(3840, 2160, 1920, 1080, 0.055);
    expect(l4k.paddingPx).toBeCloseTo(118.8, 9);
    expect(l4k.rect.h).toBeCloseTo(1922.4, 9);
  });

  it('clamps the padding fraction to 0..0.2', () => {
    expect(computeLayout(1000, 1000, 1000, 1000, 0.9).paddingPx).toBeCloseTo(200, 9);
    expect(computeLayout(1000, 1000, 1000, 1000, -3).paddingPx).toBe(0);
  });

  it('never distorts the source aspect ratio for odd inputs', () => {
    for (const [outW, outH, srcW, srcH, pad] of [
      [1920, 1080, 1000, 1000, 0.05],
      [1080, 1920, 2560, 1080, 0.1],
      [1440, 1080, 1080, 1920, 0.03],
      [720, 720, 3000, 600, 0],
      [3840, 2160, 800, 1200, 0.15],
    ]) {
      const l = computeLayout(outW, outH, srcW, srcH, pad);
      expect(l.rect.w / l.rect.h).toBeCloseTo(srcW / srcH, 9);
      expect(l.rect.x).toBeGreaterThanOrEqual(-1e-9);
      expect(l.rect.y).toBeGreaterThanOrEqual(-1e-9);
      expect(l.rect.x + l.rect.w).toBeLessThanOrEqual(outW + 1e-6);
      expect(l.rect.y + l.rect.h).toBeLessThanOrEqual(outH + 1e-6);
      // centered
      expect(l.rect.x * 2 + l.rect.w).toBeCloseTo(outW, 6);
      expect(l.rect.y * 2 + l.rect.h).toBeCloseTo(outH, 6);
    }
  });
});

describe('videoPointToOutput', () => {
  const layout = computeLayout(1920, 1080, 1920, 1080, 0.055);

  it('maps normalized video corners to the padded rect at 1× zoom', () => {
    const cam = { cx: 0.5, cy: 0.5, scale: 1 };
    expect(videoPointToOutput(layout, cam, { x: 0, y: 0 })).toEqual({ x: layout.rect.x, y: layout.rect.y, visible: true });
    const center = videoPointToOutput(layout, cam, { x: 0.5, y: 0.5 });
    expect(center.x).toBeCloseTo(960, 9);
    expect(center.y).toBeCloseTo(540, 9);
    const br = videoPointToOutput(layout, cam, { x: 1, y: 1 });
    expect(br.x).toBeCloseTo(layout.rect.x + layout.rect.w, 9);
    expect(br.y).toBeCloseTo(layout.rect.y + layout.rect.h, 9);
    expect(br.visible).toBe(true);
  });

  it('applies camera zoom around the camera center', () => {
    const cam = { cx: 0.5, cy: 0.5, scale: 2 };
    const tl = videoPointToOutput(layout, cam, { x: 0.25, y: 0.25 });
    expect(tl.x).toBeCloseTo(layout.rect.x, 9);
    expect(tl.y).toBeCloseTo(layout.rect.y, 9);
    expect(tl.visible).toBe(true);
    const outside = videoPointToOutput(layout, cam, { x: 0.1, y: 0.1 });
    expect(outside.visible).toBe(false);
    expect(outside.x).toBeLessThan(layout.rect.x);
    // zoomed-in point appears larger on screen
    const p = videoPointToOutput(layout, { cx: 0.5, cy: 0.5, scale: 2 }, { x: 0.6, y: 0.5 });
    expect(p.x).toBeCloseTo(layout.rect.x + 0.7 * layout.rect.w, 9);
  });

  it('scales with camera scale < 1 treated as 1', () => {
    const a = videoPointToOutput(layout, { cx: 0.5, cy: 0.5, scale: 0.5 }, { x: 0.75, y: 0.5 });
    expect(a.x).toBeCloseTo(layout.rect.x + 0.75 * layout.rect.w, 9);
  });
});

describe('outputPointToVideo', () => {
  it('is the inverse of videoPointToOutput and clamps to [0,1]', () => {
    const layout = computeLayout(1920, 1080, 1920, 1080, 0.055);
    for (const cam of [{ cx: 0.5, cy: 0.5, scale: 1 }, { cx: 0.3, cy: 0.6, scale: 2 }, { cx: 0.75, cy: 0.25, scale: 3.5 }]) {
      // Points inside the visible viewport of this camera: center and offsets within ±0.5/scale.
      const half = 0.5 / cam.scale;
      const visiblePoints = [
        { x: cam.cx, y: cam.cy },
        { x: cam.cx - half * 0.8, y: cam.cy + half * 0.6 },
        { x: cam.cx + half * 0.5, y: cam.cy - half * 0.9 },
        { x: cam.cx - half, y: cam.cy - half },
        { x: cam.cx + half, y: cam.cy + half },
      ];
      for (const p of visiblePoints) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(1);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(1);
        const out = videoPointToOutput(layout, cam, p);
        expect(out.visible).toBe(true);
        const back = outputPointToVideo(layout, cam, out.x, out.y);
        expect(back.x).toBeCloseTo(p.x, 9);
        expect(back.y).toBeCloseTo(p.y, 9);
      }
    }
    const corner = outputPointToVideo(layout, { cx: 0.5, cy: 0.5, scale: 2 }, 0, 0);
    expect(corner.x).toBeGreaterThanOrEqual(0);
    expect(corner.y).toBeGreaterThanOrEqual(0);
    const far = outputPointToVideo(layout, { cx: 0.5, cy: 0.5, scale: 2 }, 99999, 99999);
    expect(far.x).toBeLessThanOrEqual(1);
    expect(far.y).toBeLessThanOrEqual(1);
  });

  it('maps the rect center to the camera center', () => {
    const layout = computeLayout(1080, 1920, 1920, 1080, 0.05);
    const v = outputPointToVideo(layout, { cx: 0.4, cy: 0.7, scale: 2.5 }, layout.rect.x + layout.rect.w / 2, layout.rect.y + layout.rect.h / 2);
    expect(v.x).toBeCloseTo(0.4, 9);
    expect(v.y).toBeCloseTo(0.7, 9);
  });
});

describe('pointInRect', () => {
  const r = { x: 10, y: 20, w: 100, h: 50 };
  it('includes edges and excludes outside points', () => {
    expect(pointInRect(10, 20, r)).toBe(true);
    expect(pointInRect(110, 70, r)).toBe(true);
    expect(pointInRect(60, 45, r)).toBe(true);
    expect(pointInRect(9.9, 45, r)).toBe(false);
    expect(pointInRect(110.1, 45, r)).toBe(false);
    expect(pointInRect(60, 70.1, r)).toBe(false);
  });
});
