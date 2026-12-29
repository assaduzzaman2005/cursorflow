import {
  clamp, newId, type Point, type SpringParams, type SpringPresetName, type ZoomKeyframe, type ZoomSegment,
} from '../types/project';
import { SPRING_PRESETS } from './spring';

export const AUTO_ZOOM = {
  clusterGapSec: 2.5,
  clusterDistance: 0.25,
  leadInSec: 0.35,
  tailSec: 1.35,
  defaultScale: 2.0,
  minScale: 1.25,
  maxScale: 3.5,
  followDeadzone: 0.4,
} as const;

export interface ZoomClick {
  t: number;
  x: number;
  y: number;
}

export interface ClickCluster {
  clicks: ZoomClick[];
  centroid: Point;
  start: number;
  end: number;
}

export interface AutoZoomOptions {
  clusterGapSec?: number;
  clusterDistance?: number;
  leadInSec?: number;
  tailSec?: number;
  scale?: number;
  springPreset?: Exclude<SpringPresetName, 'custom'>;
  spring?: SpringParams;
  deadzone?: number;
}

function finiteClick(c: ZoomClick): boolean {
  return Number.isFinite(c.t) && Number.isFinite(c.x) && Number.isFinite(c.y);
}

/**
 * Clusters clicks that occur within `clusterGapSec` of the previous click and within
 * `clusterDistance` (normalized screen units) of the cluster's running centroid.
 */
export function clusterClicks(clicks: ZoomClick[], opts: Pick<AutoZoomOptions, 'clusterGapSec' | 'clusterDistance'> = {}): ClickCluster[] {
  const gap = opts.clusterGapSec ?? AUTO_ZOOM.clusterGapSec;
  const maxDist = opts.clusterDistance ?? AUTO_ZOOM.clusterDistance;
  const sorted = clicks.filter(finiteClick).map((c) => ({ t: c.t, x: clamp(c.x, 0, 1), y: clamp(c.y, 0, 1) })).sort((a, b) => a.t - b.t);
  const clusters: ClickCluster[] = [];
  let current: ZoomClick[] = [];
  let sumX = 0;
  let sumY = 0;

  const flush = () => {
    if (!current.length) return;
    const centroid = { x: sumX / current.length, y: sumY / current.length };
    clusters.push({ clicks: current.slice(), centroid, start: current[0].t, end: current[current.length - 1].t });
    current = [];
    sumX = 0;
    sumY = 0;
  };

  for (const c of sorted) {
    if (!current.length) {
      current.push(c); sumX = c.x; sumY = c.y;
      continue;
    }
    const prev = current[current.length - 1];
    const centroid = { x: sumX / current.length, y: sumY / current.length };
    const dist = Math.hypot(c.x - centroid.x, c.y - centroid.y);
    if (c.t - prev.t <= gap && dist <= maxDist) {
      current.push(c); sumX += c.x; sumY += c.y;
    } else {
      flush();
      current.push(c); sumX = c.x; sumY = c.y;
    }
  }
  flush();
  return clusters;
}

/** Clamp camera center so the zoomed viewport never leaves the normalized [0,1]² screen. */
export function clampCameraCenter(cx: number, cy: number, scale: number): Point {
  const s = Math.max(1, Number.isFinite(scale) ? scale : 1);
  const half = 0.5 / s;
  return { x: clamp(cx, half, 1 - half), y: clamp(cy, half, 1 - half) };
}

/**
 * Inner deadzone camera target. When the smoothed cursor leaves the inner `deadzone`
 * fraction of the zoomed viewport, the desired center is shifted just enough to keep
 * the cursor on the safe-box boundary. Inside the box the camera stays put.
 */
export function deadzoneTarget(cursor: Point, camCenter: Point, scale: number, deadzone: number = AUTO_ZOOM.followDeadzone): Point {
  const s = Math.max(1, scale);
  const halfViewport = 0.5 / s;
  const safeHalf = halfViewport * clamp(deadzone, 0.05, 1);
  let x = camCenter.x;
  let y = camCenter.y;
  const dx = cursor.x - camCenter.x;
  const dy = cursor.y - camCenter.y;
  if (Math.abs(dx) > safeHalf) x = cursor.x - Math.sign(dx) * safeHalf;
  if (Math.abs(dy) > safeHalf) y = cursor.y - Math.sign(dy) * safeHalf;
  return clampCameraCenter(x, y, s);
}

/** When zoomed with the cursor at the edge of the safe box, computes the safe half-size (normalized). */
export function safeBoxHalfSize(scale: number, deadzone: number = AUTO_ZOOM.followDeadzone): number {
  return (0.5 / Math.max(1, scale)) * clamp(deadzone, 0.05, 1);
}

/** Generates one continuous zoom segment per click cluster with lead-in, hold/tail and focus keyframes. */
export function generateAutoZoomSegments(clicks: ZoomClick[], totalDuration: number, options: AutoZoomOptions = {}): ZoomSegment[] {
  const leadIn = options.leadInSec ?? AUTO_ZOOM.leadInSec;
  const tail = options.tailSec ?? AUTO_ZOOM.tailSec;
  const preset = options.springPreset ?? 'mellow';
  const spring = options.spring ?? SPRING_PRESETS[preset];
  const scale = clamp(options.scale ?? AUTO_ZOOM.defaultScale, AUTO_ZOOM.minScale, AUTO_ZOOM.maxScale);
  const deadzone = clamp(options.deadzone ?? AUTO_ZOOM.followDeadzone, 0.15, 0.8);
  const duration = Math.max(0.1, totalDuration);
  const clusters = clusterClicks(clicks, options);
  const segments: ZoomSegment[] = [];

  for (const cluster of clusters) {
    let start = Math.max(0, cluster.start - leadIn);
    let end = Math.min(duration, cluster.end + tail);
    if (end - start < 0.3) {
      end = Math.min(duration, start + 0.3);
      start = Math.max(0, end - 0.3);
    }
    if (end <= start) continue;
    const keyframes: ZoomKeyframe[] = cluster.clicks.map((c) => ({
      t: clamp(c.t, start, end), x: clamp(c.x, 0, 1), y: clamp(c.y, 0, 1),
    }));
    const focus = keyframes[0];
    const target = clampCameraCenter(focus.x, focus.y, scale);
    segments.push({
      id: newId('zoom'),
      start, end, scale, target: { x: target.x, y: target.y }, keyframes,
      followCursor: true, followDeadzone: deadzone, springPreset: preset, spring: { ...spring }, origin: 'auto',
    });
  }
  // Merge accidental overlaps so at most one segment is active at any time.
  const merged: ZoomSegment[] = [];
  for (const seg of segments.sort((a, b) => a.start - b.start)) {
    const prev = merged[merged.length - 1];
    if (prev && seg.start < prev.end - 1e-6) {
      prev.end = Math.max(prev.end, seg.end);
      prev.keyframes = [...prev.keyframes, ...seg.keyframes].sort((a, b) => a.t - b.t);
    } else merged.push(seg);
  }
  return merged;
}

/** Frames around a click cluster for UI previews/tests. */
export function frameDurationAroundCluster(cluster: ClickCluster, totalDuration: number, options: AutoZoomOptions = {}): { start: number; end: number } {
  const lead = options.leadInSec ?? AUTO_ZOOM.leadInSec;
  const tail = options.tailSec ?? AUTO_ZOOM.tailSec;
  return { start: Math.max(0, cluster.start - lead), end: Math.min(totalDuration, cluster.end + tail) };
}
