// Fast MP4 export path: sequential WebCodecs VideoDecoder for the screen/webcam recording,
// the same WebGL2 compositor as the live preview, hardware-accelerated WebCodecs H.264
// VideoEncoder, mp4-muxer for the video track, and an FFmpeg stream-copy remux that applies the
// project audio graph (AAC 48 kHz) and +faststart. The FFmpeg raw-frame pipeline remains the
// fallback for GIF/WebM, explicit libx264, non-VP8/VP9 sources, or platforms without WebCodecs.
import { Muxer, StreamTarget } from 'mp4-muxer';
import type { CursorFlowRenderer } from './webglRenderer';
import { SequentialVideoSource, type HwAccel } from './webcodecsSource';
import { sampleSimulation, type Simulation } from './simulation';
import type { CursorFlowProject } from '../types/project';
import {
  chooseH264CodecStrings, parseIvf, sourceWebCodecsCodec, webcodecsBitrate, webcodecsKeyframeInterval,
} from './webcodecsPure';
import type { ExportAudioTrackSpec, ExportClipSpec, QualityPreset } from '../shared/exportSpec';
import type { ExportOutcome } from '../shared/ipc';
import type { ExportProfile } from './exportPipeline';

export interface FastExportArgs {
  renderer: CursorFlowRenderer;
  sim: Simulation;
  project: CursorFlowProject;
  screenPath?: string;
  webcamPath?: string;
  screenVideo: HTMLVideoElement | null;
  webcamVideo: HTMLVideoElement | null;
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  duration: number;
  quality: QualityPreset;
  outputPath: string;
  audioTracks: ExportAudioTrackSpec[];
  clips: ExportClipSpec[];
  prefer: 'auto' | 'h264_qsv';
  signal?: AbortSignal;
  onPhase?: (phase: string) => void;
  onFrames: (frames: number) => void;
  seekVideo: (video: HTMLVideoElement, time: number, timeoutMs?: number) => Promise<void>;
}

export interface FastExportResult {
  outcome: ExportOutcome;
  profile: ExportProfile;
  framesRendered: number;
}

function webCodecsAvailable(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined'
    && typeof VideoFrame !== 'undefined' && typeof EncodedVideoChunk !== 'undefined';
}

async function pickEncoderConfig(width: number, height: number, fps: number, bitrate: number): Promise<VideoEncoderConfig | null> {
  const { candidates } = chooseH264CodecStrings(width, height, fps);
  const prefs: HwAccel[] = ['prefer-hardware', 'prefer-software'];
  for (const hw of prefs) {
    for (const codec of candidates) {
      const config: VideoEncoderConfig = {
        codec, width, height, bitrate, framerate: fps, hardwareAcceleration: hw, latencyMode: 'quality',
        bitrateMode: 'variable', avc: { format: 'avc' },
      };
      try {
        const sup = await VideoEncoder.isConfigSupported(config);
        if (sup.supported) return config;
      } catch { /* try the next candidate */ }
    }
  }
  return null;
}

/**
 * Attempts the WebCodecs H.264 fast path. Returns null when the fast path is not applicable
 * (caller falls back to the FFmpeg raw-frame pipeline). Throws an Error('Export cancelled')
 * when aborted. Encoder failures after the job starts are returned as a `qsvFailed` outcome so
 * the caller can perform its automatic single libx264 retry.
 */
export async function runWebCodecsMp4Export(args: FastExportArgs): Promise<FastExportResult | null> {
  const api = window.cursorflow;
  const { renderer, sim, project, width, height, fps, frameCount, duration, quality, outputPath, audioTracks, clips, signal } = args;
  if (!webCodecsAvailable() || !args.screenPath) return null;

  const t0 = performance.now();
  const makeProfile = (p: Omit<ExportProfile, 'frames' | 'totalMs'>): ExportProfile => ({
    frames: frameCount, ...p, totalMs: Math.round(performance.now() - t0),
  });

  args.onPhase?.('Preparing fast video decode');
  const prep = await api.prepareVideoSource(args.screenPath);
  if (!prep.ok || !prep.url) {
    console.log('[export] WebCodecs source unavailable, using FFmpeg pipeline:', prep.error || 'no url');
    return null;
  }
  let screenSource: SequentialVideoSource | null = null;
  let webcamSource: SequentialVideoSource | null = null;
  const tempFiles: string[] = prep.ivfPath ? [prep.ivfPath] : [];
  try {
    let ivfBuf: ArrayBuffer;
    try {
      ivfBuf = await fetch(prep.url).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.arrayBuffer();
      });
    } catch (err) {
      console.warn('[export] Could not fetch IVF bitstream; using FFmpeg pipeline:', err);
      return null;
    }
    const parsed = parseIvf(ivfBuf);
    if (!sourceWebCodecsCodec(parsed)) {
      console.log('[export] No WebCodecs codec string for', parsed.fourcc, '— using FFmpeg pipeline');
      return null;
    }
    screenSource = await SequentialVideoSource.create(parsed);
    if (!screenSource) {
      console.log('[export] VideoDecoder rejected', parsed.fourcc, '— using FFmpeg pipeline');
      return null;
    }

    // Optional webcam fast source; falls back to per-frame <video> seek when unavailable.
    if (args.webcamVideo && args.webcamPath) {
      try {
        const wp = await api.prepareVideoSource(args.webcamPath);
        if (wp.ok && wp.url) {
          if (wp.ivfPath) tempFiles.push(wp.ivfPath);
          const wbuf = await fetch(wp.url).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); });
          webcamSource = await SequentialVideoSource.create(parseIvf(wbuf));
        }
      } catch (err) {
        console.warn('[export] WebCodecs webcam decode unavailable; using <video> seek:', err);
        webcamSource = null;
      }
    }

    const bitrate = webcodecsBitrate(width, height, fps, quality);
    const encConfig = await pickEncoderConfig(width, height, fps, bitrate);
    if (!encConfig) {
      console.log('[export] No supported WebCodecs H.264 encoder configuration; using FFmpeg pipeline');
      return null;
    }

    if (signal?.aborted) throw new Error('Export cancelled');
    args.onPhase?.(args.prefer === 'h264_qsv' ? 'Starting Quick Sync (WebCodecs)' : 'Starting WebCodecs H.264');
    let jobId = '';
    try {
      const begin = await api.exportWcBegin(outputPath);
      jobId = begin.jobId;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('QSV_FAULT')) {
        return {
          outcome: { ok: false, message: 'Quick Sync hardware encoder failed (fault injection)', encoderUsed: 'h264_webcodecs', qsvFailed: true },
          profile: makeProfile({ seekMs: 0, renderMs: 0, readbackMs: 0, transportMs: 0, finalizeMs: 0 }),
          framesRendered: 0,
        };
      }
      console.warn('[export] WebCodecs export job could not start; using FFmpeg pipeline:', msg);
      return null;
    }

    // From here on all failures must release the main-side job before returning/throwing.
    let encoder: VideoEncoder | null = null;
    let muxer: Muxer<StreamTarget> | null = null;
    let writeChain: Promise<void> = Promise.resolve();
    let writeError: string | null = null;
    let encoderError: string | null = null;
    let framesRendered = 0;
    let seekMs = 0;
    let renderMs = 0;
    let transportMs = 0;
    let finalizeMs = 0;
    let localAborted = false;
    const onAbort = () => { localAborted = true; void api.exportWcAbort(jobId).catch(() => { /* ignore */ }); };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const target = new StreamTarget({
        chunked: true, chunkSize: 8 * 1024 * 1024,
        onData: (data, position) => {
          const copy = data.slice();
          writeChain = writeChain
            .then(() => api.exportWcWrite({ jobId, position, data: copy }))
            .catch((err) => { writeError = err instanceof Error ? err.message : String(err); });
        },
      });
      muxer = new Muxer({
        target, video: { codec: 'avc', width, height, frameRate: fps }, fastStart: false, firstTimestampBehavior: 'offset',
      });
      encoder = new VideoEncoder({
        output: (chunk, meta) => {
          try { muxer!.addVideoChunk(chunk, meta); }
          catch (err) { encoderError = err instanceof Error ? err.message : String(err); }
        },
        error: (e) => { encoderError = e.message || String(e); },
      });
      encoder.configure(encConfig);
      args.onPhase?.('Encoding with h264_webcodecs');

      const keyInterval = webcodecsKeyframeInterval(fps);
      const screenW = screenSource.width || project.source.width;
      const screenH = screenSource.height || project.source.height;
      const webcamDuration = Math.max(0, (args.webcamVideo?.duration || duration) - 0.001);

      for (let i = 0; i < frameCount; i++) {
        if (signal?.aborted || localAborted) throw new Error('Export cancelled');
        if (encoderError) throw new Error(`Encoder error: ${encoderError}`);
        const t = i / fps;
        const frame = sampleSimulation(sim, t);
        const prev = sampleSimulation(sim, Math.max(0, t - 1 / fps));

        let ts = performance.now();
        const screenFrame = await screenSource.frameAt(frame.sourceTime);
        if (!screenFrame) throw new Error('Source video produced no decodable frames');
        let webcamFrame: VideoFrame | null = null;
        let webcamVideoEl: HTMLVideoElement | null = null;
        if (webcamSource) {
          webcamFrame = await webcamSource.frameAt(Math.min(t, webcamDuration));
        } else if (args.webcamVideo) {
          try {
            await args.seekVideo(args.webcamVideo, Math.min(t, webcamDuration));
            if (args.webcamVideo.videoWidth > 0) webcamVideoEl = args.webcamVideo;
          } catch { webcamVideoEl = null; }
        }
        seekMs += performance.now() - ts;

        ts = performance.now();
        if (webcamFrame) renderer.setWebcamFrame(webcamFrame, webcamFrame.displayWidth || webcamFrame.codedWidth, webcamFrame.displayHeight || webcamFrame.codedHeight);
        else renderer.setWebcamFrame(webcamVideoEl, webcamVideoEl ? webcamVideoEl.videoWidth : 0, webcamVideoEl ? webcamVideoEl.videoHeight : 0);
        renderer.renderFrame({
          sim, frame, prevCamera: prev.camera, fps, source: screenFrame, sourceWidth: screenW, sourceHeight: screenH,
        });
        renderMs += performance.now() - ts;

        ts = performance.now();
        const outFrame = new VideoFrame(renderer.canvas, {
          timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps),
        });
        try {
          encoder.encode(outFrame, { keyFrame: i % keyInterval === 0 });
        } finally {
          outFrame.close();
        }
        // Bound encoder queue memory; wake on the encoder's `dequeue` event (with a short fallback timer).
        while (encoder.encodeQueueSize > 8 && !encoderError && !signal?.aborted && !localAborted) {
          await new Promise<void>((resolve) => {
            let done = false;
            let timer: ReturnType<typeof setTimeout> | undefined;
            const finish = () => {
              if (done) return;
              done = true;
              if (timer !== undefined) clearTimeout(timer);
              encoder!.removeEventListener('dequeue', finish);
              resolve();
            };
            timer = setTimeout(finish, 4);
            encoder!.addEventListener('dequeue', finish);
          });
        }
        transportMs += performance.now() - ts;
        framesRendered = i + 1;
        args.onFrames(framesRendered);
        api.exportWcReportProgress({ jobId, frames: framesRendered, totalFrames: frameCount });
        if (i % 24 === 0) args.onPhase?.(`Rendering frame ${i + 1} / ${frameCount}`);
      }
      if (signal?.aborted || localAborted || encoderError) throw new Error(encoderError ? `Encoder error: ${encoderError}` : 'Export cancelled');
      const flushStart = performance.now();
      await encoder.flush();
      if (encoderError) throw new Error(`Encoder error: ${encoderError}`);
      muxer.finalize();
      await writeChain;
      if (writeError) throw new Error(`Writing encoded video failed: ${writeError}`);
      if (signal?.aborted || localAborted) throw new Error('Export cancelled');
      const outcome = await api.exportWcFinish({ jobId, outputPath, duration, frames: frameCount, audioTracks, clips });
      finalizeMs = performance.now() - flushStart;
      const profile = makeProfile({
        seekMs: Math.round(seekMs), renderMs: Math.round(renderMs), readbackMs: 0,
        transportMs: Math.round(transportMs), finalizeMs: Math.round(finalizeMs),
      });
      return { outcome, profile, framesRendered };
    } catch (err) {
      const aborted = signal?.aborted || localAborted || (err instanceof Error && /cancel/i.test(err.message));
      try { if (encoder && encoder.state !== 'closed') encoder.close(); } catch { /* ignore */ }
      try { await api.exportWcAbort(jobId); } catch { /* ignore */ }
      if (aborted) throw new Error('Export cancelled');
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[export] WebCodecs export failed:', msg);
      const profile = makeProfile({
        seekMs: Math.round(seekMs), renderMs: Math.round(renderMs), readbackMs: 0,
        transportMs: Math.round(transportMs), finalizeMs: Math.round(finalizeMs),
      });
      return {
        outcome: { ok: false, message: msg, encoderUsed: 'h264_webcodecs', qsvFailed: true },
        profile, framesRendered,
      };
    } finally {
      signal?.removeEventListener('abort', onAbort);
      try { if (encoder && encoder.state !== 'closed') encoder.close(); } catch { /* ignore */ }
    }
  } finally {
    screenSource?.dispose();
    webcamSource?.dispose();
    for (const p of tempFiles) { try { void api.releaseTempFile(p); } catch { /* ignore */ } }
  }
}
