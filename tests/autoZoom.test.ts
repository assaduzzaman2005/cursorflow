import { describe, expect, it } from 'vitest';
import {
  AUTO_ZOOM, clampCameraCenter, clusterClicks, deadzoneTarget, frameDurationAroundCluster,
  generateAutoZoomSegments, safeBoxHalfSize,
} from '../src/engine/autoZoom';
import { SPRING_PRESETS } from '../src/engine/spring';

describe('auto-zoom constants', () => {
  it('matches the auto-zoom specification', () => {
    expect(AUTO_ZOOM.clusterGapSec).toBe(2.5);
    expect(AUTO_ZOOM.clusterDistance).toBe(0.25);
    expect(AUTO_ZOOM.leadInSec).toBe(0.35);
    expect(AUTO_ZOOM.tailSec).toBe(1.35);
    expect(AUTO_ZOOM.defaultScale).toBe(2.0);
    expect(AUTO_ZOOM.minScale).toBe(1.25);
    expect(AUTO_ZOOM.maxScale).toBe(3.5);
    expect(AUTO_ZOOM.followDeadzone).toBe(0.4);
  });
});

describe('clusterClicks', () => {
  it('groups clicks inside the 2.5 s / 0.25 centroid window', () => {
    const clusters = clusterClicks([
      { t: 0.42, x: 0.09, y: 0.28 },
      { t: 0.70, x: 0.09, y: 0.34 },
      { t: 1.06, x: 0.09, y: 0.40 },
    ]);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].clicks).toHaveLength(3);
    expect(clusters[0].start).toBeCloseTo(0.42, 6);
    expect(clusters[0].end).toBeCloseTo(1.06, 6);
    expect(clusters[0].centroid.x).toBeCloseTo(0.09, 6);
    expect(clusters[0].centroid.y).toBeCloseTo(0.34, 6);
  });

  it('uses the running centroid for the distance check', () => {
    // click 2 is 0.2 from the running centroid (<= 0.25) so it joins; running centroid becomes 0.1.
    const first = clusterClicks([
      { t: 0, x: 0, y: 0 },
      { t: 0.2, x: 0.2, y: 0 },
    ]);
    expect(first).toHaveLength(1);
    expect(first[0].centroid.x).toBeCloseTo(0.1, 6);
    // adding a third click at 0.3: distance to running centroid 0.1 is 0.2 <= 0.25 → still one cluster.
    const second = clusterClicks([
      { t: 0, x: 0, y: 0 },
      { t: 0.2, x: 0.2, y: 0 },
      { t: 0.4, x: 0.3, y: 0 },
    ]);
    expect(second).toHaveLength(1);
    expect(second[0].centroid.x).toBeCloseTo(0.1666667, 5);
  });

  it('starts a new cluster when the gap exceeds 2.5 s', () => {
    const clusters = clusterClicks([
      { t: 0.0, x: 0.5, y: 0.5 },
      { t: 2.5, x: 0.5, y: 0.5 }, // gap == 2.5 → still same cluster
      { t: 5.01, x: 0.5, y: 0.5 }, // gap == 2.51 → new cluster
    ]);
    expect(clusters).toHaveLength(2);
    expect(clusters[0].clicks).toHaveLength(2);
    expect(clusters[1].start).toBeCloseTo(5.01, 6);
  });

  it('starts a new cluster when the distance exceeds 0.25', () => {
    const clusters = clusterClicks([
      { t: 0.0, x: 0.1, y: 0.1 },
      { t: 0.2, x: 0.36, y: 0.1 }, // 0.26 away → new
      { t: 0.4, x: 0.36, y: 0.1 }, // joins the second cluster
    ]);
    expect(clusters).toHaveLength(2);
    expect(clusters[0].clicks).toHaveLength(1);
    expect(clusters[1].clicks).toHaveLength(2);
  });

  it('respects custom gap/distance options', () => {
    const clicks = [
      { t: 0, x: 0, y: 0 },
      { t: 1.0, x: 0, y: 0 },
    ];
    expect(clusterClicks(clicks, { clusterGapSec: 0.5 })).toHaveLength(2);
    expect(clusterClicks([{ t: 0, x: 0, y: 0 }, { t: 0.1, x: 0.3, y: 0 }], { clusterDistance: 0.5 })).toHaveLength(1);
  });

  it('sorts unsorted input, clamps coordinates and drops non-finite clicks', () => {
    const clusters = clusterClicks([
      { t: 0.5, x: 0.2, y: 0.2 },
      { t: Number.NaN, x: 0.5, y: 0.5 },
      { t: 0.2, x: 1.4, y: -0.3 },
      { t: Number.POSITIVE_INFINITY, x: 0.1, y: 0.1 },
    ]);
    // The clamped click (1, 0) is 0.82 away from (0.2, 0.2) → a second cluster.
    expect(clusters).toHaveLength(2);
    expect(clusters[0].clicks.map((c) => c.t)).toEqual([0.2]);
    expect(clusters[0].clicks[0].x).toBe(1);
    expect(clusters[0].clicks[0].y).toBe(0);
    expect(clusters[1].clicks.map((c) => c.t)).toEqual([0.5]);
    expect(clusters[1].clicks[0]).toEqual({ t: 0.5, x: 0.2, y: 0.2 });
  });

  it('returns no clusters for empty input', () => {
    expect(clusterClicks([])).toEqual([]);
  });
});

describe('clampCameraCenter', () => {
  it('keeps the viewport inside the screen for a zoomed camera', () => {
    expect(clampCameraCenter(0.1, 0.9, 2)).toEqual({ x: 0.25, y: 0.75 });
    expect(clampCameraCenter(0.5, 0.5, 2)).toEqual({ x: 0.5, y: 0.5 });
    expect(clampCameraCenter(0.01, 0.01, 4)).toEqual({ x: 0.125, y: 0.125 });
    expect(clampCameraCenter(0.99, 0.99, 4)).toEqual({ x: 0.875, y: 0.875 });
  });

  it('treats scale below 1 / non-finite as no zoom', () => {
    // At 1× the viewport covers the whole screen, so the only valid center is (0.5, 0.5).
    expect(clampCameraCenter(0.05, 0.95, 0.5)).toEqual({ x: 0.5, y: 0.5 });
    expect(clampCameraCenter(0.05, 0.95, Number.NaN)).toEqual({ x: 0.5, y: 0.5 });
    expect(clampCameraCenter(-2, 3, 1)).toEqual({ x: 0.5, y: 0.5 });
  });
});

describe('deadzoneTarget and safeBoxHalfSize', () => {
  it('computes the safe half-size inside the zoomed viewport', () => {
    expect(safeBoxHalfSize(2)).toBeCloseTo(0.5 / 2 * 0.4, 12); // 0.1
    expect(safeBoxHalfSize(4)).toBeCloseTo(0.05, 12);
    expect(safeBoxHalfSize(1)).toBeCloseTo(0.2, 12);
    // deadzone is clamped to [0.05, 1]
    expect(safeBoxHalfSize(2, 0)).toBeCloseTo((0.5 / 2) * 0.05, 12);
    expect(safeBoxHalfSize(2, 9)).toBeCloseTo(0.25, 12);
  });

  it('leaves the camera still while the cursor is inside the inner deadzone', () => {
    const cam = { x: 0.5, y: 0.5 };
    // scale 2 → viewport half 0.25; deadzone 0.4 → safe half 0.1
    expect(deadzoneTarget({ x: 0.55, y: 0.45 }, cam, 2)).toEqual({ x: 0.5, y: 0.5 });
    expect(deadzoneTarget({ x: 0.6, y: 0.4 }, cam, 2)).toEqual({ x: 0.5, y: 0.5 });
  });

  it('slides the camera just enough to pin the cursor to the safe-box edge', () => {
    const cam = { x: 0.5, y: 0.5 };
    const target = deadzoneTarget({ x: 0.7, y: 0.5 }, cam, 2);
    expect(target.x).toBeCloseTo(0.6, 12); // 0.7 - 0.1
    expect(target.y).toBeCloseTo(0.5, 12);
    // Desired center would be (0.3, 0.8), but y is clamped to the 2× screen bound 0.75.
    const diag = deadzoneTarget({ x: 0.2, y: 0.9 }, cam, 2);
    expect(diag.x).toBeCloseTo(0.3, 12);
    expect(diag.y).toBeCloseTo(0.75, 12);
  });

  it('clamps the deadzone-adjusted target to the screen bounds', () => {
    const target = deadzoneTarget({ x: 0.99, y: 0.01 }, { x: 0.5, y: 0.5 }, 2);
    expect(target).toEqual({ x: 0.75, y: 0.25 });
  });
});

describe('generateAutoZoomSegments', () => {
  const demoClicks = [
    { t: 0.42, x: 0.09375, y: 0.2778 },
    { t: 0.70, x: 0.09375, y: 0.3389 },
    { t: 1.06, x: 0.09375, y: 0.40 },
    { t: 2.95, x: 0.823, y: 0.0574 },
    { t: 4.85, x: 0.732, y: 0.741 },
    { t: 5.15, x: 0.732, y: 0.79 },
  ];

  it('produces three segments with lead-in 0.35 s and tail 1.35 s for the demo clicks', () => {
    const segs = generateAutoZoomSegments(demoClicks, 6.0);
    expect(segs).toHaveLength(3);
    const ranges = segs.map((s) => [Number(s.start.toFixed(3)), Number(s.end.toFixed(3))]);
    expect(ranges).toEqual([
      [0.07, 2.41],
      [2.6, 4.3],
      [4.5, 6],
    ]);
    expect(segs.map((s) => s.keyframes.length)).toEqual([3, 1, 2]);
    for (const seg of segs) {
      expect(seg.origin).toBe('auto');
      expect(seg.scale).toBe(2.0);
      expect(seg.followCursor).toBe(true);
      expect(seg.followDeadzone).toBe(0.4);
      expect(seg.springPreset).toBe('mellow');
      expect(seg.spring).toEqual(SPRING_PRESETS.mellow);
      expect(seg.id).toMatch(/^zoom_/);
    }
    // Targets are clamped camera centers derived from the first click of each cluster.
    expect(segs[0].target).toEqual(clampCameraCenter(0.09375, 0.2778, 2));
    expect(segs[0].target.x).toBe(0.25); // 0.09375 clamps to the 2× left edge
    expect(segs[0].target.y).toBeCloseTo(0.2778, 6);
    expect(segs[1].target.x).toBeCloseTo(0.75, 6); // 0.823 clamps to the 2× right edge
    expect(segs[2].target.x).toBeCloseTo(0.732, 6);
  });

  it('clamps the zoom scale to the 1.25–3.5× range', () => {
    const clicks = [{ t: 1, x: 0.5, y: 0.5 }];
    expect(generateAutoZoomSegments(clicks, 5, { scale: 0.2 })[0].scale).toBe(1.25);
    expect(generateAutoZoomSegments(clicks, 5, { scale: 99 })[0].scale).toBe(3.5);
    expect(generateAutoZoomSegments(clicks, 5, { scale: 2.75 })[0].scale).toBe(2.75);
  });

  it('honours custom lead-in / tail / spring / deadzone options', () => {
    const segs = generateAutoZoomSegments([{ t: 2, x: 0.5, y: 0.5 }], 6, {
      leadInSec: 0.5, tailSec: 1.0, springPreset: 'rapid', deadzone: 2,
    });
    expect(segs).toHaveLength(1);
    expect(segs[0].start).toBeCloseTo(1.5, 6);
    expect(segs[0].end).toBeCloseTo(3.0, 6);
    expect(segs[0].springPreset).toBe('rapid');
    expect(segs[0].spring).toEqual(SPRING_PRESETS.rapid);
    expect(segs[0].followDeadzone).toBe(0.8); // clamped to max 0.8
    const low = generateAutoZoomSegments([{ t: 2, x: 0.5, y: 0.5 }], 6, { deadzone: 0.01 });
    expect(low[0].followDeadzone).toBe(0.15);
  });

  it('clamps segments to the timeline bounds', () => {
    const segs = generateAutoZoomSegments([{ t: 0.0, x: 0.5, y: 0.5 }, { t: 0.05, x: 0.5, y: 0.5 }], 0.2);
    expect(segs).toHaveLength(1);
    expect(segs[0].start).toBe(0);
    expect(segs[0].end).toBeLessThanOrEqual(0.2);
    const late = generateAutoZoomSegments([{ t: 9.95, x: 0.5, y: 0.5 }], 10);
    expect(late[0].end).toBe(10);
    const startEarly = generateAutoZoomSegments([{ t: 0.1, x: 0.5, y: 0.5 }], 10);
    expect(startEarly[0].start).toBe(0);
  });

  it('keeps every keyframe clamped within its segment and sorted', () => {
    const segs = generateAutoZoomSegments(demoClicks, 6.0);
    for (const seg of segs) {
      let prev = -Infinity;
      for (const kf of seg.keyframes) {
        expect(kf.t).toBeGreaterThanOrEqual(seg.start - 1e-9);
        expect(kf.t).toBeLessThanOrEqual(seg.end + 1e-9);
        expect(kf.t).toBeGreaterThanOrEqual(prev);
        prev = kf.t;
        expect(kf.x).toBeGreaterThanOrEqual(0);
        expect(kf.x).toBeLessThanOrEqual(1);
      }
    }
  });

  it('merges overlapping segments so at most one zoom is ever active', () => {
    const segs = generateAutoZoomSegments(
      [{ t: 0.5, x: 0.1, y: 0.1 }, { t: 2.8, x: 0.9, y: 0.9 }],
      6,
      { leadInSec: 1.5, tailSec: 1.5 },
    );
    expect(segs).toHaveLength(1);
    expect(segs[0].keyframes.map((k) => Number(k.t.toFixed(3)))).toEqual([0.5, 2.8]);
    expect(segs[0].end).toBeCloseTo(4.3, 6);
    // Non-overlapping stays separate.
    expect(generateAutoZoomSegments([{ t: 0.5, x: 0.1, y: 0.1 }, { t: 2.8, x: 0.9, y: 0.9 }], 6)).toHaveLength(2);
  });

  it('returns an empty list when there are no clicks', () => {
    expect(generateAutoZoomSegments([], 6)).toEqual([]);
  });

  it('frameDurationAroundCluster computes the lead/tail window', () => {
    const clusters = clusterClicks(demoClicks);
    const last = frameDurationAroundCluster(clusters[2], 6.0);
    expect(last.start).toBeCloseTo(4.5, 9);
    expect(last.end).toBe(6.0);
    const first = frameDurationAroundCluster(clusters[0], 6.0, { leadInSec: 0.1, tailSec: 0.2 });
    expect(first.start).toBeCloseTo(0.32, 9);
    expect(first.end).toBeCloseTo(1.26, 9);
  });
});
