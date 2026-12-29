// Real screen recording controller: Electron desktop capture (WGC on Windows) + optional
// loopback system audio + microphone + webcam. Telemetry comes from CursorTelemetry.exe via
// the main process. Produces a .cflow bundle and returns the loaded ProjectBundle.
import {
  defaultProject, type CursorFlowProject, type TelemetryEvent,
} from '../types/project';
import type { ProjectBundle } from '../shared/ipc';
import { encodeWav } from './wav';

export interface CaptureStartOptions {
  sourceId: string;
  displayId?: string;
  name: string;
  fps: number;
  systemAudio: boolean;
  mic: boolean;
  webcam: boolean;
}

export interface CaptureStatus {
  status: 'idle' | 'starting' | 'recording' | 'stopping';
  elapsed: number;
  error?: string;
  system: boolean;
  mic: boolean;
  webcam: boolean;
  telemetryHelper: boolean;
  telemetryEvents: number;
  lastEvent?: TelemetryEvent;
}

export interface CaptureCallbacks {
  onStatus?: (status: CaptureStatus) => void;
  onDone?: (bundle: ProjectBundle) => void;
  onError?: (message: string) => void;
}

const SAMPLE_RATE = 48000;

function pickMime(candidates: string[]): string {
  if (typeof MediaRecorder === 'undefined') return '';
  for (const m of candidates) {
    try { if (MediaRecorder.isTypeSupported(m)) return m; } catch { /* ignore */ }
  }
  return '';
}

function hwndFromSourceId(sourceId: string): number | undefined {
  const m = /^window:(\d+)/.exec(sourceId);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Measures real WebM duration/width/height (MediaRecorder WebM initially reports Infinity). */
export function measureWebmBlob(blob: Blob): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    let resolved = false;
    const finish = (duration: number) => {
      if (resolved) return;
      resolved = true;
      const out = {
        duration: Number.isFinite(duration) && duration > 0.05 ? duration : 0,
        width: v.videoWidth || 0, height: v.videoHeight || 0,
      };
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
      resolve(out);
    };
    const timer = setTimeout(() => finish(v.duration), 4000);
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration) && v.duration > 0) {
        clearTimeout(timer); finish(v.duration); return;
      }
      // Force Chromium to compute the real duration by seeking far past the end.
      try { v.currentTime = 1e7; } catch { clearTimeout(timer); finish(0); }
    };
    v.ondurationchange = () => {
      if (Number.isFinite(v.duration) && v.duration > 0) { clearTimeout(timer); finish(v.duration); }
    };
    v.onerror = () => { clearTimeout(timer); finish(0); };
    v.src = url;
  });
}

class PcmTap {
  private chunks: Float32Array[] = [];
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private sink: GainNode | null = null;
  private stream: MediaStream;

  constructor(ctx: AudioContext, stream: MediaStream) {
    this.stream = stream;
    try {
      this.source = ctx.createMediaStreamSource(stream);
      this.processor = ctx.createScriptProcessor(4096, 2, 1);
      this.sink = ctx.createGain();
      this.sink.gain.value = 0;
      this.processor.onaudioprocess = (ev) => {
        try {
          const ch0 = ev.inputBuffer.getChannelData(0);
          const copy = new Float32Array(ch0.length);
          copy.set(ch0);
          this.chunks.push(copy);
        } catch { /* ignore */ }
      };
      this.source.connect(this.processor);
      this.processor.connect(this.sink);
      this.sink.connect(ctx.destination);
    } catch (err) {
      console.warn('[capture] audio tap unavailable:', err);
    }
  }

  samples(): Float32Array {
    const total = this.chunks.reduce((a, c) => a + c.length, 0);
    const out = new Float32Array(total);
    let off = 0;
    for (const c of this.chunks) { out.set(c, off); off += c.length; }
    return out;
  }

  dispose(): void {
    try { this.processor?.disconnect(); } catch { /* ignore */ }
    try { this.source?.disconnect(); } catch { /* ignore */ }
    try { this.sink?.disconnect(); } catch { /* ignore */ }
    if (this.processor) this.processor.onaudioprocess = null;
    for (const t of this.stream.getTracks()) { try { t.stop(); } catch { /* ignore */ } }
  }
}

function fitSamples(samples: Float32Array, targetLen: number): Float32Array {
  if (targetLen <= 0) return samples;
  if (samples.length === targetLen) return samples;
  const out = new Float32Array(targetLen);
  out.set(samples.subarray(0, Math.min(samples.length, targetLen)));
  return out;
}

function parseJsonl(text: string): TelemetryEvent[] {
  const events: TelemetryEvent[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const ev = JSON.parse(trimmed) as TelemetryEvent;
      if (ev && typeof ev.t === 'number' && typeof ev.e === 'string') events.push(ev);
    } catch { /* skip malformed line */ }
  }
  return events;
}

interface ActiveCapture {
  displayStream: MediaStream;
  screenRecorder: MediaRecorder;
  screenChunks: Blob[];
  screenStopped: Promise<void>;
  webcamRecorder: MediaRecorder | null;
  webcamStream: MediaStream | null;
  webcamChunks: Blob[];
  webcamStopped: Promise<void> | null;
  audioCtx: AudioContext | null;
  systemTap: PcmTap | null;
  micTap: PcmTap | null;
  unsubscribeTelemetry: (() => void) | null;
  liveTelemetry: TelemetryEvent[];
  mediaStartPerf: number;
  timer: ReturnType<typeof setInterval> | null;
  telemetryHelper: boolean;
}

let active: ActiveCapture | null = null;
let status: CaptureStatus = {
  status: 'idle', elapsed: 0, system: false, mic: false, webcam: false, telemetryHelper: false, telemetryEvents: 0,
};
let callbacks: CaptureCallbacks = {};
let stoppingPromise: Promise<ProjectBundle | null> | null = null;

function emit(patch: Partial<CaptureStatus>): void {
  status = { ...status, ...patch };
  try { callbacks.onStatus?.({ ...status }); } catch { /* ignore */ }
}

export function getCaptureStatus(): CaptureStatus { return { ...status }; }
export function isCapturing(): boolean { return status.status === 'recording' || status.status === 'starting' || status.status === 'stopping'; }

async function startCaptureInner(opts: CaptureStartOptions, cbs: CaptureCallbacks): Promise<boolean> {
  if (active || status.status === 'starting' || status.status === 'recording') return false;
  callbacks = cbs;
  emit({ status: 'starting', elapsed: 0, error: undefined, system: false, mic: false, webcam: false, telemetryEvents: 0, lastEvent: undefined });
  const api = window.cursorflow;
  let displayStream: MediaStream | null = null;
  let webcamStream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let unsubscribeTelemetry: (() => void) | null = null;

  try {
    const cfg = await api.configureCapture({
      sourceId: opts.sourceId, displayId: opts.displayId, hwnd: hwndFromSourceId(opts.sourceId),
      systemAudio: opts.systemAudio, fps: opts.fps,
    });

    // 1. Screen capture through the main-process display-media handler (WGC, cursor hidden).
    const displayConstraints = {
      video: { frameRate: { ideal: opts.fps, max: opts.fps }, cursor: 'never' },
      audio: opts.systemAudio
        ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        : false,
      systemAudio: opts.systemAudio ? 'include' : 'exclude',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'exclude',
      monitorTypeSurfaces: 'include',
    } as unknown as DisplayMediaStreamOptions;
    displayStream = await navigator.mediaDevices.getDisplayMedia(displayConstraints);
    const videoTrack = displayStream.getVideoTracks()[0];
    if (!videoTrack) throw new Error('Screen capture returned no video track');
    try {
      await videoTrack.applyConstraints({ frameRate: { ideal: opts.fps, max: opts.fps } } as MediaTrackConstraints);
    } catch { /* ideal constraints are best-effort */ }

    // 2. Optional webcam.
    if (opts.webcam) {
      try {
        webcamStream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }, audio: false,
        });
      } catch (err) {
        console.warn('[capture] webcam unavailable:', err);
        webcamStream = null;
      }
    }

    // 3. Separate audio taps: system loopback + microphone.
    const systemTracks = opts.systemAudio ? displayStream.getAudioTracks() : [];
    const micStream = opts.mic
      ? await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false,
      }).catch((err) => { console.warn('[capture] microphone unavailable:', err); return null; })
      : null;
    const hasSystem = systemTracks.length > 0;
    const hasMic = Boolean(micStream && micStream.getAudioTracks().length > 0);
    let systemTap: PcmTap | null = null;
    let micTap: PcmTap | null = null;
    if (hasSystem || hasMic) {
      try {
        audioCtx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' });
        if (hasSystem) systemTap = new PcmTap(audioCtx, new MediaStream(systemTracks));
        if (hasMic && micStream) micTap = new PcmTap(audioCtx, micStream);
        if (audioCtx.state === 'suspended') { try { await audioCtx.resume(); } catch { /* ignore */ } }
      } catch (err) {
        console.warn('[capture] WebAudio unavailable:', err);
      }
    }

    // 4. Telemetry helper (starts before media; aligned at media start).
    let telemetryHelper = false;
    const liveTelemetry: TelemetryEvent[] = [];
    try {
      const telStart = await api.telemetryStart({ bounds: cfg.bounds, hwnd: cfg.hwnd, pollHz: 120 });
      telemetryHelper = telStart.helper;
      unsubscribeTelemetry = api.onTelemetryEvents((events) => {
        for (const ev of events) {
          liveTelemetry.push(ev);
          if (active) { active.liveTelemetry.push(ev); status.lastEvent = ev; status.telemetryEvents = liveTelemetry.length; }
        }
      });
    } catch (err) {
      console.warn('[capture] telemetry start failed:', err);
    }

    // 5. MediaRecorders (video-only WebM; audio is captured as PCM WAV separately).
    const screenTrack = videoTrack.clone();
    const screenStream = new MediaStream([screenTrack]);
    const screenMime = pickMime(['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']);
    const screenRecorder = screenMime
      ? new MediaRecorder(screenStream, { mimeType: screenMime, videoBitsPerSecond: opts.fps >= 60 ? 16_000_000 : 10_000_000 })
      : new MediaRecorder(screenStream);
    const screenChunks: Blob[] = [];
    screenRecorder.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) screenChunks.push(ev.data); };
    const screenStopped = new Promise<void>((resolve) => { screenRecorder.onstop = () => resolve(); });

    let webcamRecorder: MediaRecorder | null = null;
    const webcamChunks: Blob[] = [];
    let webcamStopped: Promise<void> | null = null;
    if (webcamStream) {
      const wMime = pickMime(['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm']);
      try {
        webcamRecorder = wMime
          ? new MediaRecorder(webcamStream, { mimeType: wMime, videoBitsPerSecond: 3_500_000 })
          : new MediaRecorder(webcamStream);
        webcamRecorder.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) webcamChunks.push(ev.data); };
        webcamStopped = new Promise<void>((resolve) => { webcamRecorder!.onstop = () => resolve(); });
      } catch (err) {
        console.warn('[capture] webcam recorder unavailable:', err);
        webcamRecorder = null; webcamStream = null; webcamStopped = null;
      }
    }

    const startedPerf = performance.now();
    const capture: ActiveCapture = {
      displayStream, screenRecorder, screenChunks, screenStopped,
      webcamRecorder, webcamStream, webcamChunks, webcamStopped,
      audioCtx, systemTap, micTap, unsubscribeTelemetry, liveTelemetry,
      mediaStartPerf: startedPerf, timer: null, telemetryHelper,
    };
    active = capture;

    // 6. Start media then immediately anchor the telemetry clock.
    screenRecorder.start(250);
    try { webcamRecorder?.start(250); } catch { /* ignore */ }
    try { await api.telemetryMarkMediaStart(); } catch { /* ignore */ }

    status.telemetryEvents = 0;
    emit({ status: 'recording', elapsed: 0, system: hasSystem, mic: hasMic, webcam: Boolean(webcamStream), telemetryHelper });
    capture.timer = setInterval(() => {
      if (!active) return;
      const elapsed = (performance.now() - active.mediaStartPerf) / 1000;
      status.elapsed = elapsed;
      try { callbacks.onStatus?.({ ...status }); } catch { /* ignore */ }
    }, 100);
    return true;
  } catch (err) {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    console.error('[capture] start failed:', err);
    try { unsubscribeTelemetry?.(); } catch { /* ignore */ }
    try { for (const t of displayStream?.getTracks() || []) t.stop(); } catch { /* ignore */ }
    try { for (const t of webcamStream?.getTracks() || []) t.stop(); } catch { /* ignore */ }
    try { await audioCtx?.close(); } catch { /* ignore */ }
    try { await api.telemetryStop(); } catch { /* ignore */ }
    active = null;
    emit({ status: 'idle', error: message });
    try { callbacks.onError?.(message); } catch { /* ignore */ }
    return false;
  }
}

/**
 * Stops the active capture, writes the .cflow bundle and resolves with the loaded bundle
 * (or null when nothing was recording / on failure).
 */
export function stopCapture(): Promise<ProjectBundle | null> {
  if (stoppingPromise) return stoppingPromise;
  stoppingPromise = (async (): Promise<ProjectBundle | null> => {
    const capture = active;
    if (!capture) { emit({ status: 'idle' }); return null; }
    const api = window.cursorflow;
    emit({ status: 'stopping' });
    if (capture.timer) { clearInterval(capture.timer); capture.timer = null; }
    const wallDuration = (performance.now() - capture.mediaStartPerf) / 1000;
    try {
      // Stop recorders first so their final dataavailable events flush.
      if (capture.screenRecorder.state !== 'inactive') capture.screenRecorder.stop();
      if (capture.webcamRecorder && capture.webcamRecorder.state !== 'inactive') capture.webcamRecorder.stop();
      await capture.screenStopped;
      if (capture.webcamStopped) await capture.webcamStopped;
    } catch (err) { console.warn('[capture] recorder stop issue:', err); }

    // Stop PCM taps and close audio.
    const systemSamples = capture.systemTap ? capture.systemTap.samples() : null;
    const micSamples = capture.micTap ? capture.micTap.samples() : null;
    try { capture.systemTap?.dispose(); } catch { /* ignore */ }
    try { capture.micTap?.dispose(); } catch { /* ignore */ }
    try { await capture.audioCtx?.close(); } catch { /* ignore */ }
    for (const t of capture.displayStream.getTracks()) { try { t.stop(); } catch { /* ignore */ } }
    for (const t of capture.webcamStream?.getTracks() || []) { try { t.stop(); } catch { /* ignore */ } }

    // Flush telemetry.
    let telemetryPath = '';
    let telemetryJsonl = '';
    let telemetryEvents: TelemetryEvent[] = [];
    try {
      const stop = await api.telemetryStop();
      telemetryPath = stop.path || '';
      if (telemetryPath) {
        try {
          const bytes = await api.projectReadAsset({ path: telemetryPath });
          telemetryJsonl = new TextDecoder().decode(bytes);
        } catch { /* fall back to live events */ }
      }
    } catch (err) { console.warn('[capture] telemetry stop failed:', err); }
    // Allow any trailing batched IPC events to arrive before falling back.
    await new Promise<void>((res) => setTimeout(res, 60));
    try { capture.unsubscribeTelemetry?.(); } catch { /* ignore */ }
    // The native helper reports `t` in milliseconds; project/bundle telemetry is stored in
    // source seconds (the same clock as clips, zooms and audio), so normalize once here.
    const rawEvents = telemetryJsonl.trim() ? parseJsonl(telemetryJsonl) : capture.liveTelemetry.slice();
    telemetryEvents = rawEvents.map((e) => ({ ...e, t: Math.max(0, (Number.isFinite(e.t) ? e.t : 0) / 1000) }));
    telemetryJsonl = telemetryEvents.map((e) => JSON.stringify(e)).join('\n') + (telemetryEvents.length ? '\n' : '');

    active = null;
    try {
      const screenBlob = new Blob(capture.screenChunks, { type: 'video/webm' });
      if (screenBlob.size < 256) throw new Error('Screen recording was empty (no frames were captured)');
      const info = await measureWebmBlob(screenBlob);
      const duration = Math.max(0.2, Math.round((info.duration > 0 ? info.duration : wallDuration) * 1000) / 1000);
      const width = info.width || 1920;
      const height = info.height || 1080;

      const systemBytes = systemSamples && systemSamples.length > 0
        ? encodeWav(fitSamples(systemSamples, Math.max(1, Math.round(duration * SAMPLE_RATE))), SAMPLE_RATE) : null;
      const micBytes = micSamples && micSamples.length > 0
        ? encodeWav(fitSamples(micSamples, Math.max(1, Math.round(duration * SAMPLE_RATE))), SAMPLE_RATE) : null;

      const created = await api.projectCreate({ name: optsName() });
      const dir = created.dir;
      const screenBytes = new Uint8Array(await screenBlob.arrayBuffer());
      await api.projectWriteAsset({ dir, name: 'screen.webm', data: screenBytes });
      const assets: CursorFlowProject['assets'] = { screen: 'screen.webm' };
      if (capture.webcamChunks.length) {
        const wb = new Blob(capture.webcamChunks, { type: 'video/webm' });
        if (wb.size > 256) {
          await api.projectWriteAsset({ dir, name: 'webcam.webm', data: new Uint8Array(await wb.arrayBuffer()) });
          assets.webcam = 'webcam.webm';
        }
      }
      if (micBytes) { await api.projectWriteAsset({ dir, name: 'mic.wav', data: micBytes }); assets.mic = 'mic.wav'; }
      if (systemBytes) { await api.projectWriteAsset({ dir, name: 'system.wav', data: systemBytes }); assets.system = 'system.wav'; }
      if (telemetryJsonl) {
        await api.projectWriteAsset({ dir, name: 'telemetry.jsonl', data: new TextEncoder().encode(telemetryJsonl) });
      }

      const project = defaultProject(`${created.name}`, { width, height, fps: lastOpts.fps, duration });
      project.assets = assets;
      project.clips = [{ ...project.clips[0], sourceIn: 0, sourceOut: duration, speed: 1 }];
      project.telemetry = telemetryEvents.filter((e) => e.t <= duration + 0.12).map((e) => ({ ...e, t: Math.max(0, e.t) }));
      project.webcam = { ...project.webcam, enabled: Boolean(assets.webcam) };
      await api.projectSave({ dir, project });
      const bundle = await api.projectLoad(dir);
      emit({ status: 'idle', elapsed: duration, error: undefined });
      try { callbacks.onDone?.(bundle); } catch { /* ignore */ }
      return bundle;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[capture] finalize failed:', err);
      emit({ status: 'idle', error: message });
      try { callbacks.onError?.(message); } catch { /* ignore */ }
      return null;
    } finally {
      stoppingPromise = null;
    }
  })();
  return stoppingPromise;
}

// Options remembered for naming the project when the recording finalizes.
let lastOpts: CaptureStartOptions = {
  sourceId: '', name: 'Recording', fps: 60, systemAudio: false, mic: false, webcam: false,
};
function optsName(): string { return lastOpts.name || 'Recording'; }

/** Starts a capture session, remembering naming/fps options for bundle finalization. */
export async function startCapture(opts: CaptureStartOptions, cbs: CaptureCallbacks): Promise<boolean> {
  lastOpts = { ...opts };
  return startCaptureInner(opts, cbs);
}

export function resetCapture(): void {
  active = null;
  stoppingPromise = null;
  status = { status: 'idle', elapsed: 0, system: false, mic: false, webcam: false, telemetryHelper: false, telemetryEvents: 0 };
}
