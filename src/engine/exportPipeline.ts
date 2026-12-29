// Offline export pipeline: renders each frame with the exact same simulation table + WebGL2
// compositor used by the live preview, reads back raw RGBA and streams it to main's FFmpeg job.
import { CursorFlowRenderer } from './webglRenderer';
import { buildSimulation, sampleSimulation } from './simulation';
import { runWebCodecsMp4Export } from './webcodecsExport';
import { timelineDuration, type CursorFlowProject } from '../types/project';
import type { ExportAudioTrackSpec, ExportEncoder, ExportFormat, QualityPreset } from '../shared/exportSpec';
import type { ExportOutcome } from '../shared/ipc';

export interface ExportRequestOptions {
  project: CursorFlowProject;
  /** cflow:// URLs for renderer-side video/image loading. */
  assetUrls: Record<string, string | undefined>;
  /** Absolute file paths for FFmpeg audio inputs. */
  assetPaths: Record<string, string | undefined>;
  format: ExportFormat;
  width: number;
  height: number;
  fps: number;
  quality: QualityPreset;
  outputPath: string;
  encoder: 'auto' | ExportEncoder;
  /** When true (default), a QSV failure automatically retries once with libx264. */
  allowQsvRetry?: boolean;
  signal?: AbortSignal;
  onPhase?: (phase: string) => void;
}

export interface ExportRunResult {
  outcome: ExportOutcome;
  retriedWithX264: boolean;
  framesRendered: number;
  /** Per-stage timing breakdown (ms) of the last attempt, for performance diagnostics. */
  profile?: ExportProfile;
}

export interface ExportProfile {
  frames: number;
  /** Time spent seeking + waiting for decoded source/webcam video frames. */
  seekMs: number;
  /** WebGL2 draw (texture upload + compositing). */
  renderMs: number;
  /** gl.readPixels GPU→CPU readback. */
  readbackMs: number;
  /** Frame transport to the encoder process (incl. backpressure ack). */
  transportMs: number;
  /** Encoder finalize (flush, mux trailer, GIF passes). */
  finalizeMs: number;
  totalMs: number;
}

export class ExportCancelledError extends Error {
  constructor() { super('Export cancelled'); this.name = 'ExportCancelledError'; }
}

/** Builds the audio track list passed to FFmpeg from project settings + available assets. */
export function collectAudioTracks(project: CursorFlowProject, assetPaths: Record<string, string | undefined>): ExportAudioTrackSpec[] {
  const tracks: ExportAudioTrackSpec[] = [];
  const sys = project.audio.system;
  const sysPath = project.assets.system ? assetPaths.system : undefined;
  if (sysPath && !sys.mute && sys.volume > 0.0005) {
    tracks.push({ path: sysPath, kind: 'system', volume: sys.volume });
  }
  const mic = project.audio.mic;
  const micPath = project.assets.mic ? assetPaths.mic : undefined;
  if (micPath && !mic.mute && mic.volume > 0.0005) {
    tracks.push({
      path: micPath, kind: 'mic', volume: mic.volume,
      noiseGate: Boolean(mic.noiseGate), gateThreshold: mic.gateThreshold ?? 0.02,
    });
  }
  return tracks;
}

function hiddenHost(): HTMLDivElement {
  const host = document.createElement('div');
  host.id = 'cursorflow-export-host';
  host.style.cssText = 'position:fixed;left:-30000px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;';
  document.body.appendChild(host);
  return host;
}

function waitEvent(target: EventTarget, okEvent: string, errEvent: string | null, timeoutMs: number, label: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      target.removeEventListener(okEvent, onOk);
      if (errEvent) target.removeEventListener(errEvent, onErr);
      clearTimeout(timer);
      if (err) reject(err); else resolve();
    };
    const onOk = () => finish();
    const onErr = () => finish(new Error(`${label} failed to load`));
    const timer = setTimeout(() => finish(new Error(`${label} timed out after ${timeoutMs} ms`)), timeoutMs);
    target.addEventListener(okEvent, onOk, { once: true });
    if (errEvent) target.addEventListener(errEvent, onErr, { once: true });
  });
}

async function loadVideo(url: string, host: HTMLElement, label: string): Promise<HTMLVideoElement> {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.style.cssText = 'position:absolute;left:0;top:0;width:640px;height:360px;opacity:0;';
  host.appendChild(v);
  const ready = waitEvent(v, 'loadeddata', 'error', 20000, label);
  v.src = url;
  v.load();
  await ready;
  return v;
}

async function loadImage(url: string, label: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.decoding = 'async';
  const ready = waitEvent(img, 'load', 'error', 15000, label);
  img.src = url;
  await ready;
  if (img.decode) { try { await img.decode(); } catch { /* decode is best-effort */ } }
  return img;
}

/** Seeks a hidden <video> precisely and waits for the decoded frame to be ready. */
export function seekVideoFrame(v: HTMLVideoElement, time: number, timeoutMs = 9000): Promise<void> {
  const target = Math.max(0, Number.isFinite(time) ? time : 0);
  if (v.readyState >= 2 && Math.abs(v.currentTime - target) < 0.0008) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let done = false;
    let raf = 0;
    const finish = (why: string) => {
      if (done) return;
      done = true;
      v.removeEventListener('seeked', onSeeked);
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      if (why !== 'seeked' && why !== 'immediate') console.warn(`[export] seek ${target.toFixed(3)}s resolved via ${why} (readyState=${v.readyState})`);
      resolve();
    };
    const onSeeked = () => finish('seeked');
    const timer = setTimeout(() => finish('timeout'), timeoutMs);
    v.addEventListener('seeked', onSeeked, { once: true });
    try {
      v.currentTime = target;
    } catch {
      finish('exception');
      return;
    }
    // If the browser determined no seek is required (same position), resolve on the next frame.
    const check = () => {
      if (done) return;
      if (!v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - target) < 0.002) { finish('immediate'); return; }
      raf = requestAnimationFrame(check);
    };
    raf = requestAnimationFrame(check);
  });
}

/**
 * Runs a full project export. Returns the final outcome; never throws for cancellation or
 * encoder errors (inspect `outcome.ok`). QSV failures automatically retry once with libx264.
 */
export async function runProjectExport(opts: ExportRequestOptions): Promise<ExportRunResult> {
  const api = window.cursorflow;
  const { project, assetUrls, assetPaths, format, width, height, fps, quality, outputPath, signal } = opts;
  const duration = Math.max(0.05, timelineDuration(project));
  const frameCount = Math.max(1, Math.round(duration * fps));
  const sim = buildSimulation(project);
  const audioTracks = collectAudioTracks(project, assetPaths);
  const clips = project.clips.map((c) => ({ sourceIn: c.sourceIn, sourceOut: c.sourceOut, speed: c.speed }));
  const host = hiddenHost();
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:2px;height:2px;';
  host.appendChild(canvas);

  let renderer: CursorFlowRenderer | null = null;
  let screenVideo: HTMLVideoElement | null = null;
  let webcamVideo: HTMLVideoElement | null = null;
  let framesRendered = 0;
  let profile: ExportProfile | undefined;

  const checkAbort = () => { if (signal?.aborted) throw new ExportCancelledError(); };

  try {
    opts.onPhase?.('Preparing renderer');
    renderer = new CursorFlowRenderer(canvas, { preserveDrawingBuffer: false });
    renderer.setProject(project);
    renderer.resize(width, height);
    await renderer.prepare(project.cursor.pack);
    checkAbort();

    const screenUrl = assetUrls.screen;
    if (!screenUrl) throw new Error('Project screen video is missing');
    screenVideo = await loadVideo(screenUrl, host, 'screen video');
    if (project.webcam.enabled && assetUrls.webcam) {
      try { webcamVideo = await loadVideo(assetUrls.webcam, host, 'webcam video'); }
      catch (err) { console.warn('[export] webcam video unavailable, using placeholder:', err); webcamVideo = null; }
    }
    if (project.style.background.mode === 'image' && project.style.background.imageAsset) {
      const bgUrl = assetUrls.backgroundImage || project.style.background.imageUrl;
      if (bgUrl) {
        try { renderer.setBackgroundImage(await loadImage(bgUrl, 'background image')); }
        catch (err) { console.warn('[export] background image unavailable:', err); renderer.setBackgroundImage(null); }
      }
    }
    checkAbort();

    const attempt = async (prefer: 'auto' | ExportEncoder): Promise<ExportOutcome> => {
      checkAbort();
      // Fast path: MP4 through WebCodecs decode + WebGL2 + WebCodecs H.264 encode + FFmpeg audio remux.
      // Explicit libx264 (including QSV retries) and WebM/GIF stay on the FFmpeg raw-frame pipeline.
      if (format === 'mp4' && (prefer === 'auto' || prefer === 'h264_qsv')) {
        opts.onPhase?.(prefer === 'auto' ? 'Starting hardware H.264 encoder' : 'Starting Quick Sync');
        let fast: Awaited<ReturnType<typeof runWebCodecsMp4Export>> = null;
        try {
          fast = await runWebCodecsMp4Export({
            renderer: renderer!, sim, project,
            screenPath: assetPaths.screen,
            webcamPath: project.webcam.enabled ? assetPaths.webcam : undefined,
            screenVideo, webcamVideo, width, height, fps, frameCount, duration, quality, outputPath,
            audioTracks, clips, prefer, signal, onPhase: opts.onPhase,
            onFrames: (n) => { framesRendered = n; },
            seekVideo: seekVideoFrame,
          });
        } catch (err) {
          if (signal?.aborted || (err instanceof Error && /cancel/i.test(err.message))) throw new ExportCancelledError();
          console.warn('[export] WebCodecs fast path unavailable, using FFmpeg pipeline:', err);
          fast = null;
        }
        if (fast) {
          profile = fast.profile;
          framesRendered = fast.framesRendered;
          console.log('[export] profile', JSON.stringify(profile));
          return fast.outcome;
        }
      }
      opts.onPhase?.(prefer === 'auto' ? 'Starting encoder' : `Starting ${prefer}`);
      let started = false;
      let cancelSent = false;
      let onAbort: (() => void) | null = null;
      try {
        const startedRes = await api.exportStart({
          outputPath, format, width, height, fps, frameCount, duration, quality, audioTracks, clips,
          preferEncoder: prefer === 'auto' ? undefined : prefer,
          allowQsv: true,
        });
        started = true;
        opts.onPhase?.(`Encoding with ${startedRes.encoderUsed}`);
        // Abort can arrive while exportFrame is awaiting backpressure: notify main immediately so
        // ffmpeg.exe is killed, pending acks are rejected, and the loop unwinds without stalling.
        onAbort = () => {
          if (cancelSent) return;
          cancelSent = true;
          void api.exportCancel().catch(() => {});
        };
        if (signal?.aborted) onAbort();
        else signal?.addEventListener('abort', onAbort, { once: true });
        const r = renderer!;
        const tAttempt = performance.now();
        let seekMs = 0, renderMs = 0, readbackMs = 0, transportMs = 0, finalizeMs = 0;
        for (let i = 0; i < frameCount; i++) {
          checkAbort();
          const t = i / fps;
          const frame = sampleSimulation(sim, t);
          const prev = sampleSimulation(sim, Math.max(0, t - 1 / fps));
          let ts = performance.now();
          await seekVideoFrame(screenVideo!, frame.sourceTime);
          let webcamSrc: HTMLVideoElement | null = null;
          if (webcamVideo) {
            await seekVideoFrame(webcamVideo, Math.min(t, Math.max(0, (webcamVideo.duration || duration) - 0.001)));
            if (webcamVideo.videoWidth > 0) webcamSrc = webcamVideo;
          }
          seekMs += performance.now() - ts;
          ts = performance.now();
          r.setWebcamFrame(webcamSrc, webcamSrc ? webcamVideo!.videoWidth : 0, webcamSrc ? webcamVideo!.videoHeight : 0);
          r.renderFrame({
            sim, frame, prevCamera: prev.camera, fps,
            source: screenVideo,
            sourceWidth: screenVideo!.videoWidth || project.source.width,
            sourceHeight: screenVideo!.videoHeight || project.source.height,
          });
          renderMs += performance.now() - ts;
          ts = performance.now();
          const pixels = r.readPixelsRGBA();
          readbackMs += performance.now() - ts;
          checkAbort();
          ts = performance.now();
          await api.exportFrame(pixels.buffer as ArrayBuffer);
          transportMs += performance.now() - ts;
          framesRendered = i + 1;
          if (i % 12 === 0) opts.onPhase?.(`Rendering frame ${i + 1} / ${frameCount}`);
        }
        let ts = performance.now();
        const finalOutcome = await api.exportEnd();
        finalizeMs = performance.now() - ts;
        profile = {
          frames: frameCount, seekMs: Math.round(seekMs), renderMs: Math.round(renderMs),
          readbackMs: Math.round(readbackMs), transportMs: Math.round(transportMs),
          finalizeMs: Math.round(finalizeMs), totalMs: Math.round(performance.now() - tAttempt),
        };
        console.log('[export] profile', JSON.stringify(profile));
        return finalOutcome;
      } catch (err) {
        if (signal?.aborted) {
          if (started && !cancelSent) {
            try { await api.exportCancel(); } catch { /* ignore */ }
          }
          throw new ExportCancelledError();
        }
        if (err instanceof ExportCancelledError) throw err;
        if (!started) throw err;
        // Encoder pipe broke (e.g. QSV failure): let main finalize the job and report the real cause.
        try {
          const finalOutcome = await api.exportEnd();
          if (finalOutcome && !finalOutcome.ok) return finalOutcome;
          if (finalOutcome && finalOutcome.ok) return finalOutcome;
        } catch (endErr) {
          return { ok: false, message: `${err instanceof Error ? err.message : String(err)} (${String(endErr)})` };
        }
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
      } finally {
        if (onAbort) signal?.removeEventListener('abort', onAbort);
      }
    };

    let outcome = await attempt(opts.encoder);
    let retriedWithX264 = false;
    // Automatic single fallback: Quick Sync probe passed but the real export failed.
    if (!outcome.ok && outcome.qsvFailed && opts.allowQsvRetry !== false && !signal?.aborted) {
      retriedWithX264 = true;
      opts.onPhase?.('Quick Sync failed — retrying with libx264');
      outcome = await attempt('libx264');
    }
    return { outcome, retriedWithX264, framesRendered, profile };
  } catch (err) {
    if (err instanceof ExportCancelledError || signal?.aborted) {
      return { outcome: { ok: false, message: 'Export cancelled' }, retriedWithX264: false, framesRendered };
    }
    return { outcome: { ok: false, message: err instanceof Error ? err.message : String(err) }, retriedWithX264: false, framesRendered };
  } finally {
    try { screenVideo?.pause(); } catch { /* ignore */ }
    try { webcamVideo?.pause(); } catch { /* ignore */ }
    try { if (screenVideo) { screenVideo.removeAttribute('src'); screenVideo.load(); } } catch { /* ignore */ }
    try { if (webcamVideo) { webcamVideo.removeAttribute('src'); webcamVideo.load(); } } catch { /* ignore */ }
    try { renderer?.dispose(); } catch { /* ignore */ }
    host.remove();
  }
}
