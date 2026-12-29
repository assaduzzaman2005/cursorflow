import { clamp, type Point } from '../types/project';

export interface PixelRect { x: number; y: number; w: number; h: number; }
export interface FrameLayout {
  outW: number;
  outH: number;
  srcW: number;
  srcH: number;
  /** Screen video rect in output pixels (top-left origin). */
  rect: PixelRect;
  paddingPx: number;
  /** Reference scale factor relative to 1080p short edge. */
  refScale: number;
}

export interface CameraTransform { cx: number; cy: number; scale: number; }

/** Fits the source video (native aspect) inside a padded output canvas, centered, never distorted. */
export function computeLayout(outW: number, outH: number, srcW: number, srcH: number, paddingFraction: number): FrameLayout {
  const W = Math.max(2, Math.round(outW));
  const H = Math.max(2, Math.round(outH));
  const srcAspect = Math.max(0.01, srcW / Math.max(1, srcH));
  const paddingPx = clamp(paddingFraction, 0, 0.2) * Math.min(W, H);
  const availW = Math.max(2, W - 2 * paddingPx);
  const availH = Math.max(2, H - 2 * paddingPx);
  let w: number;
  let h: number;
  if (availW / availH > srcAspect) { h = availH; w = h * srcAspect; }
  else { w = availW; h = w / srcAspect; }
  return {
    outW: W, outH: H, srcW, srcH,
    rect: { x: (W - w) / 2, y: (H - h) / 2, w, h },
    paddingPx,
    refScale: Math.min(W, H) / 1080,
  };
}

/** Transforms a normalized video-space point into output pixels (top-left origin). */
export function videoPointToOutput(layout: FrameLayout, cam: CameraTransform, p: Point): { x: number; y: number; visible: boolean } {
  const s = Math.max(1, cam.scale);
  const sx = (p.x - cam.cx) * s + 0.5;
  const sy = (p.y - cam.cy) * s + 0.5;
  return {
    x: layout.rect.x + sx * layout.rect.w,
    y: layout.rect.y + sy * layout.rect.h,
    visible: sx >= 0 && sx <= 1 && sy >= 0 && sy <= 1,
  };
}

/** Converts a click in output pixels into normalized video space under the current camera. */
export function outputPointToVideo(layout: FrameLayout, cam: CameraTransform, outX: number, outY: number): Point {
  const s = Math.max(1, cam.scale);
  const sx = (outX - layout.rect.x) / Math.max(1e-6, layout.rect.w);
  const sy = (outY - layout.rect.y) / Math.max(1e-6, layout.rect.h);
  return {
    x: clamp(cam.cx + (sx - 0.5) / s, 0, 1),
    y: clamp(cam.cy + (sy - 0.5) / s, 0, 1),
  };
}

/** Whether output pixel lies inside the rounded screen rect (for editor overlays). */
export function pointInRect(px: number, py: number, r: PixelRect): boolean {
  return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
}
