import {
  app, BrowserWindow, ipcMain, protocol, desktopCapturer, screen, session, dialog, shell,
  globalShortcut, Menu, MessageChannelMain, type MessagePortMain,
} from 'electron';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync, statSync, promises as fsp, copyFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, normalize, relative, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import {
  QSV_PROBE_ARGS, X264_PROBE_ARGS, buildGifInvocations, buildRemuxInvocation, buildStreamEncodeInvocation,
  type ExportAudioTrackSpec, type ExportClipSpec, type ExportEncoder, type ExportFormat, type QualityPreset,
} from '../src/shared/exportSpec';
import {
  makeAssetUrl, type AppInfo, type ConfigureCaptureRequest, type EncoderStatus, type ExportEncoderUsed, type ExportOutcome,
  type ExportProgress, type ExportStartRequest, type ExportStartResult, type PhysicalRect, type PreparedVideoSource,
  type ProjectBundle, type SaveDialogOptions, type SourceInfo, type TelemetryLineEvent, type TelemetryStartRequest,
  type TelemetryStopResult, type WcBeginResult, type WcFinishRequest, type WcProgressRequest, type WcWriteRequest,
} from '../src/shared/ipc';

// ── Windows 11 hardening: force WGC before app ready (and allow software WebGL for headless CI). ──
app.commandLine.appendSwitch('enable-features', 'WebRtcAllowWgcDesktopCapturer');
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
app.commandLine.appendSwitch('force-color-profile', 'srgb');

protocol.registerSchemesAsPrivileged([
  { scheme: 'cflow', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: true } },
]);

const SMOKE_MODE: null | 'export' | 'capture' =
  process.argv.includes('--smoke-export') ? 'export' : process.argv.includes('--capture-test') ? 'capture' : null;
const IS_WIN = process.platform === 'win32';

// Test/CI isolation: allow overriding userData and the Documents/CursorFlow data root.
if (process.env.CURSORFLOW_USER_DATA_DIR) {
  try {
    const dir = resolve(process.env.CURSORFLOW_USER_DATA_DIR);
    mkdirSync(dir, { recursive: true });
    app.setPath('userData', dir);
    app.setPath('sessionData', dir);
  } catch { /* ignore invalid override */ }
}

let mainWindow: BrowserWindow | null = null;
let captureSelection: { sourceId: string; systemAudio: boolean } | null = null;
let telemetryEventsForRenderer: TelemetryLineEvent[] = [];

// ───────────────────────────── Paths ─────────────────────────────
function repoRoot(): string {
  return app.getAppPath();
}
function findBinary(rel: string): string {
  const candidates = [
    join(repoRoot(), rel),
    join(process.resourcesPath || '', rel),
    join(__dirname, '..', rel),
  ];
  return candidates.find((p) => existsSync(p)) || candidates[0];
}
function ffmpegPath(): string { return findBinary(join('bin', IS_WIN ? 'ffmpeg.exe' : 'ffmpeg')); }
function ffprobePath(): string { return findBinary(join('bin', IS_WIN ? 'ffprobe.exe' : 'ffprobe')); }
function telemetryPath(): string { return findBinary(join('native', IS_WIN ? 'CursorTelemetry.exe' : 'CursorTelemetry')); }
function configPath(): string { return join(app.getPath('userData'), 'config.json'); }
function dataRoot(): string {
  return process.env.CURSORFLOW_DATA_DIR ? resolve(process.env.CURSORFLOW_DATA_DIR) : join(app.getPath('documents'), 'CursorFlow');
}
function recordingsRoot(): string { return join(dataRoot(), 'Projects'); }

// ───────────────────────────── Config / encoder cache ─────────────────────────────
interface StoredConfig { encoder?: EncoderStatus; }
function readConfig(): StoredConfig {
  try { return JSON.parse(readFileSync(configPath(), 'utf8')) as StoredConfig; } catch { return {}; }
}
function writeConfig(cfg: StoredConfig): void {
  try { mkdirSync(dirname(configPath()), { recursive: true }); writeFileSync(configPath(), JSON.stringify(cfg, null, 2)); } catch { /* non-fatal */ }
}
function runProbe(exe: string, args: string[], timeout = 30000): { status: number | null; detail: string; ms: number } {
  const started = Date.now();
  const r = spawnSync(exe, args, { encoding: 'utf8', timeout, windowsHide: true });
  const detail = `${r.stderr || ''}\n${r.stdout || ''}`.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' | ');
  return { status: r.status, detail, ms: Date.now() - started };
}
let encoderProbePromise: Promise<EncoderStatus> | null = null;
async function probeEncoder(force = false): Promise<EncoderStatus> {
  if (!force) {
    const cfg = readConfig();
    if (cfg.encoder) return { ...cfg.encoder, cached: true };
    if (encoderProbePromise) return encoderProbePromise;
  }
  const run = async (): Promise<EncoderStatus> => {
    const exe = ffmpegPath();
    let status: EncoderStatus;
    if (!existsSync(exe)) {
      status = { encoder: 'libx264', qsvOk: false, cached: false, probedAt: new Date().toISOString(), probeMs: 0, detail: 'ffmpeg binary missing' };
    } else {
      const qsv = runProbe(exe, QSV_PROBE_ARGS);
      if (qsv.status === 0) {
        status = { encoder: 'h264_qsv', qsvOk: true, cached: false, probedAt: new Date().toISOString(), probeMs: qsv.ms, detail: 'h264_qsv 1s testsrc probe passed' };
      } else {
        const x264 = runProbe(exe, X264_PROBE_ARGS);
        status = {
          encoder: 'libx264', qsvOk: false, cached: false, probedAt: new Date().toISOString(), probeMs: qsv.ms + x264.ms,
          detail: `QSV failed: ${qsv.detail || 'unknown error'} | libx264 probe: ${x264.status === 0 ? 'ok' : (x264.detail || 'failed')}`,
        };
      }
      writeConfig({ ...readConfig(), encoder: status });
      console.log(`[encoder] probe -> ${status.encoder} (${status.probeMs} ms) ${status.detail || ''}`);
    }
    return status;
  };
  encoderProbePromise = run().finally(() => { encoderProbePromise = null; });
  return encoderProbePromise;
}
function invalidateQsv(reason: string): EncoderStatus {
  const status: EncoderStatus = {
    encoder: 'libx264', qsvOk: false, cached: true, probedAt: new Date().toISOString(), probeMs: 0, detail: reason,
  };
  writeConfig({ ...readConfig(), encoder: status });
  console.log(`[encoder] ${reason}`);
  return status;
}

// ───────────────────────────── Custom cflow:// protocol ─────────────────────────────
const MIME: Record<string, string> = {
  '.webm': 'video/webm', '.mp4': 'video/mp4', '.wav': 'audio/wav', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.json': 'application/json', '.jsonl': 'application/x-ndjson',
  '.ivf': 'application/octet-stream',
};
function registerCflowProtocol(): void {
  protocol.handle('cflow', async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== 'asset') return new Response('Not found', { status: 404 });
      const b64 = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
      const filePath = Buffer.from(b64, 'base64url').toString('utf8');
      if (!filePath || !existsSync(filePath)) return new Response('Not found', { status: 404 });
      const st = statSync(filePath);
      const type = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream';
      const range = request.headers.get('range') || request.headers.get('Range');
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        if (m) {
          const start = m[1] ? Number(m[1]) : 0;
          const end = m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
          if (start <= end && start < st.size) {
            const stream = createReadStream(filePath, { start, end });
            return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
              status: 206,
              headers: {
                'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1),
                'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Cache-Control': 'no-store',
              },
            });
          }
          return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
        }
      }
      if (request.method === 'HEAD') {
        return new Response(null, { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(st.size), 'Accept-Ranges': 'bytes' } });
      }
      const stream = createReadStream(filePath);
      return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
        status: 200,
        headers: { 'Content-Type': type, 'Content-Length': String(st.size), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' },
      });
    } catch (err) {
      return new Response(`Protocol error: ${String(err)}`, { status: 500 });
    }
  });
}

// ───────────────────────────── Capture helpers ─────────────────────────────
function parseHwndFromSourceId(sourceId: string): number | undefined {
  const m = /^window:(\d+)/.exec(sourceId);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}
function displayBoundsFor(sourceId: string, displayId?: string): PhysicalRect | undefined {
  try {
    const displays = screen.getAllDisplays();
    let display = displays.find((d) => String(d.id) === String(displayId));
    if (!display && sourceId.startsWith('screen:')) {
      const idx = Number(sourceId.split(':')[1]);
      if (Number.isFinite(idx) && displays[idx]) display = displays[idx];
    }
    if (!display) display = screen.getPrimaryDisplay();
    try {
      const r = screen.dipToScreenRect(null as unknown as BrowserWindow, display.bounds);
      return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
    } catch {
      const sf = display.scaleFactor || 1;
      return { x: Math.round(display.bounds.x * sf), y: Math.round(display.bounds.y * sf), width: Math.round(display.bounds.width * sf), height: Math.round(display.bounds.height * sf) };
    }
  } catch { return undefined; }
}
function installDisplayMediaHandler(): void {
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sel = captureSelection;
      const wanted = sel?.sourceId;
      let source = null;
      if (wanted) {
        const list = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 1, height: 1 } });
        source = list.find((s) => s.id === wanted) || null;
      }
      if (!source) {
        const screens = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } });
        source = screens[0] || null;
      }
      if (!source) { callback({}); return; }
      if (sel?.systemAudio && IS_WIN) callback({ video: source, audio: 'loopback' } as Electron.Streams);
      else callback({ video: source } as Electron.Streams);
    } catch (err) {
      console.error('[capture] display media handler failed:', err);
      callback({});
    }
  }, { useSystemPicker: false });
}

// ───────────────────────────── Telemetry supervisor ─────────────────────────────
interface TelemetrySession {
  proc: ChildProcessWithoutNullStreams | null;
  helper: boolean;
  startedAt: number;
  startedAtEpoch: number;
  partial: string;
  pending: TelemetryLineEvent[];
  offsetMs: number | null;
  outputPath: string;
  stream: ReturnType<typeof createWriteStream> | null;
  eventCount: number;
  batch: TelemetryLineEvent[];
  batchTimer: NodeJS.Timeout | null;
  stopped: boolean;
}
let telemetrySession: TelemetrySession | null = null;

function flushTelemetryBatch(force = false): void {
  const s = telemetrySession;
  if (!s) return;
  if (s.batch.length && (force || s.batch.length >= 24)) {
    const batch = s.batch;
    s.batch = [];
    if (s.batchTimer) { clearTimeout(s.batchTimer); s.batchTimer = null; }
    mainWindow?.webContents.send('telemetry:event', batch);
  } else if (s.batch.length && !s.batchTimer) {
    s.batchTimer = setTimeout(() => { if (telemetrySession) telemetrySession.batchTimer = null; flushTelemetryBatch(true); }, 45);
  }
}
function emitAlignedTelemetry(raw: TelemetryLineEvent): void {
  const s = telemetrySession;
  if (!s || s.offsetMs === null) return;
  // Events emitted during helper startup / pre-roll are clamped to t=0 so the initial cursor
  // position and any early presses are still anchored at the first recorded frame.
  const t = Math.max(0, raw.t - s.offsetMs);
  const ev: TelemetryLineEvent = { ...raw, t: Math.round(t * 10) / 10 };
  if (typeof ev.x === 'number') ev.x = Math.min(1, Math.max(0, ev.x));
  if (typeof ev.y === 'number') ev.y = Math.min(1, Math.max(0, ev.y));
  s.eventCount += 1;
  try { s.stream?.write(JSON.stringify(ev) + '\n'); } catch { /* ignore write race */ }
  s.batch.push(ev);
  flushTelemetryBatch(false);
}
function handleTelemetryLine(line: string): void {
  const s = telemetrySession;
  if (!s) return;
  const trimmed = line.trim();
  if (!trimmed) return;
  let ev: TelemetryLineEvent;
  try { ev = JSON.parse(trimmed) as TelemetryLineEvent; } catch { return; }
  if (typeof ev.t !== 'number' || typeof ev.e !== 'string') return;
  if (s.offsetMs === null) s.pending.push(ev); else emitAlignedTelemetry(ev);
}
function processTelemetryChunk(chunk: string): void {
  const s = telemetrySession;
  if (!s) return;
  s.partial += chunk;
  let nl: number;
  while ((nl = s.partial.indexOf('\n')) >= 0) {
    const line = s.partial.slice(0, nl);
    s.partial = s.partial.slice(nl + 1);
    handleTelemetryLine(line);
  }
}
async function telemetryStart(req: TelemetryStartRequest): Promise<{ started: boolean; helper: boolean; startedAt: number; path?: string; error?: string }> {
  if (telemetrySession) { try { telemetrySession.proc?.kill(); } catch { /* ignore */ } telemetrySession = null; }
  const exe = telemetryPath();
  const hasHelper = IS_WIN && existsSync(exe);
  const outPath = req.outputPath || join(tmpdir(), `cursorflow-telemetry-${Date.now()}.jsonl`);
  const startedAt = Date.now();
  const s: TelemetrySession = {
    proc: null, helper: hasHelper, startedAt, startedAtEpoch: startedAt, partial: '', pending: [], offsetMs: null,
    outputPath: outPath, stream: null, eventCount: 0, batch: [], batchTimer: null, stopped: false,
  };
  try {
    mkdirSync(dirname(outPath), { recursive: true });
    s.stream = createWriteStream(outPath, { flags: 'w' });
  } catch { s.stream = null; }
  telemetrySession = s;
  if (!hasHelper) {
    // Fallback: the renderer records its own pointer events; still create an empty JSONL.
    return { started: false, helper: false, startedAt, path: outPath, error: 'CursorTelemetry helper unavailable on this platform/build' };
  }
  const args: string[] = ['--poll-hz', String(req.pollHz || 120)];
  if (req.hwnd) args.push('--hwnd', String(req.hwnd));
  if (req.bounds) args.push('--bounds', `${req.bounds.x},${req.bounds.y},${req.bounds.width},${req.bounds.height}`);
  try {
    const proc = spawn(exe, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    s.proc = proc;
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => processTelemetryChunk(chunk));
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (d: string) => { if (d.trim()) console.warn('[telemetry]', d.trim()); });
    proc.on('error', (err) => console.warn('[telemetry] helper error:', err.message));
    return { started: true, helper: true, startedAt, path: outPath };
  } catch (err) {
    return { started: false, helper: false, startedAt, path: outPath, error: String(err) };
  }
}
function markTelemetryMediaStart(): number {
  const s = telemetrySession;
  if (!s) return 0;
  if (s.offsetMs === null) {
    s.offsetMs = Date.now() - s.startedAtEpoch;
    const pending = s.pending;
    s.pending = [];
    for (const ev of pending) emitAlignedTelemetry(ev);
  }
  return s.offsetMs;
}
async function stopTelemetry(): Promise<TelemetryStopResult> {
  const s = telemetrySession;
  if (!s) return { eventCount: 0, path: '', helper: false };
  s.stopped = true;
  if (s.partial.trim()) { handleTelemetryLine(s.partial); s.partial = ''; }
  if (s.proc) {
    const proc = s.proc;
    const exited = new Promise<void>((res) => {
      if (proc.exitCode !== null || proc.killed) { res(); return; }
      proc.once('close', () => res());
      setTimeout(res, 700);
    });
    try { proc.kill(); } catch { /* ignore */ }
    await exited;
    try { proc.stdout.removeAllListeners(); } catch { /* ignore */ }
  }
  if (s.offsetMs === null) s.offsetMs = 0;
  // Flush whatever is left in pending.
  for (const ev of s.pending) emitAlignedTelemetry(ev);
  s.pending = [];
  flushTelemetryBatch(true);
  if (s.batchTimer) { clearTimeout(s.batchTimer); s.batchTimer = null; }
  if (s.stream) {
    const stream = s.stream;
    await new Promise<void>((res) => { stream.end(() => res()); setTimeout(res, 500); });
  }
  telemetrySession = null;
  return { eventCount: s.eventCount, path: s.outputPath, helper: s.helper };
}

// ───────────────────────────── Project bundle I/O ─────────────────────────────
interface RawProject {
  name?: string;
  assets?: Record<string, string | undefined>;
  schemaVersion?: number;
  [k: string]: unknown;
}
function sanitizeRelativeName(name: string): string {
  const norm = normalize(name).replace(/^([/\\])+/, '');
  if (norm.split(/[\\/]/).includes('..')) throw new Error('Invalid asset path');
  return norm;
}
function safeBundlePath(dir: string, rel: string): string {
  const root = resolve(dir);
  const target = resolve(root, sanitizeRelativeName(rel));
  if (target !== root && !target.startsWith(root + sep)) throw new Error('Asset escapes bundle');
  return target;
}
async function loadBundle(dir: string): Promise<ProjectBundle> {
  const absDir = resolve(dir);
  const projectFile = join(absDir, 'project.json');
  if (!existsSync(projectFile)) throw new Error(`Not a CursorFlow project (missing project.json): ${absDir}`);
  const project = JSON.parse(await fsp.readFile(projectFile, 'utf8')) as RawProject;
  if (!project || typeof project !== 'object') throw new Error('Invalid project.json');
  const assets = project.assets || {};
  const defaults: Record<string, string | undefined> = {
    screen: 'screen.webm', webcam: assets.webcam, mic: assets.mic, system: assets.system, backgroundImage: assets.backgroundImage,
  };
  const names: Record<string, string | undefined> = {
    screen: assets.screen || defaults.screen, webcam: assets.webcam, mic: assets.mic, system: assets.system, backgroundImage: assets.backgroundImage,
  };
  const assetPaths: Record<string, string | undefined> = {};
  const assetUrls: Record<string, string | undefined> = {};
  const missing: string[] = [];
  for (const [key, name] of Object.entries(names)) {
    if (!name) continue;
    const p = safeBundlePath(absDir, name);
    if (existsSync(p)) { assetPaths[key] = p; assetUrls[key] = makeAssetUrl(p); }
    else missing.push(name);
  }
  return { dir: absDir, project, assetPaths, assetUrls, missing };
}
function uniqueDirName(parent: string, base: string): string {
  let name = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || 'Untitled';
  let candidate = join(parent, `${name}.cflow`);
  let i = 2;
  while (existsSync(candidate)) candidate = join(parent, `${name} ${i++}.cflow`);
  return candidate;
}

// ───────────────────────────── Export supervisor ─────────────────────────────
type FfmpegJobEncoder = Exclude<ExportEncoderUsed, 'h264_webcodecs'>;

interface ExportJob {
  id: string;
  req: ExportStartRequest;
  format: ExportFormat;
  encoderUsed: FfmpegJobEncoder;
  outputPath: string;
  sender: Electron.WebContents;
  port: MessagePortMain;
  child: ChildProcessWithoutNullStreams | null;
  rawStream: ReturnType<typeof createWriteStream> | null;
  exit: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  stderr: string;
  startedAt: number;
  framesReceived: number;
  totalFrames: number;
  lastLogAt: number;
  lastProgressAt: number;
  rawPath: string;
  palettePath: string;
  cancelled: boolean;
  finished: boolean;
  pendingSeq: number | null;
  pipeBroken: boolean;
}
let currentJob: ExportJob | null = null;

/** Shared progress shape for streaming (FFmpeg) and WebCodecs export jobs. */
interface ProgressJob {
  id: string;
  sender: Electron.WebContents;
  startedAt: number;
  framesReceived: number;
  totalFrames: number;
  lastLogAt: number;
  lastProgressAt: number;
  encoderUsed: ExportEncoderUsed;
  outputPath: string;
}

function failPortPending(job: ExportJob, message: string): void {
  job.pipeBroken = true;
  if (job.pendingSeq !== null) {
    const seq = job.pendingSeq;
    job.pendingSeq = null;
    try { job.port.postMessage({ type: 'error', seq, message }); } catch { /* port closed */ }
  }
}

function exportProgress(job: ProgressJob, stage: ExportProgress['stage'], force = false): void {
  const now = Date.now();
  if (!force && now - job.lastProgressAt < 110) return;
  job.lastProgressAt = now;
  const elapsedSec = Math.max(0.001, (now - job.startedAt) / 1000);
  const fps = job.framesReceived / elapsedSec;
  const etaSec = fps > 0 ? Math.max(0, (job.totalFrames - job.framesReceived) / fps) : 0;
  const p: ExportProgress = {
    jobId: job.id, stage, frames: job.framesReceived, totalFrames: job.totalFrames,
    fps: Math.round(fps * 10) / 10, elapsedSec: Math.round(elapsedSec * 100) / 100, etaSec: Math.round(etaSec * 10) / 10,
    outputPath: job.outputPath,
  };
  try { job.sender.send('export:progress', p); } catch { /* window closed */ }
  if (force || now - job.lastLogAt >= 1000) {
    job.lastLogAt = now;
    console.log(`[export] frames ${p.frames}/${p.totalFrames} | ${p.fps.toFixed(1)} fps | elapsed ${p.elapsedSec.toFixed(1)}s | ETA ${p.etaSec.toFixed(1)}s | ${job.encoderUsed} | ${p.outputPath}`);
  }
}
function cleanupJobFiles(job: ExportJob): void {
  try { if (existsSync(job.rawPath)) fsp.unlink(job.rawPath).catch(() => {}); } catch { /* ignore */ }
  try { if (existsSync(job.palettePath)) fsp.unlink(job.palettePath).catch(() => {}); } catch { /* ignore */ }
}
function killJob(job: ExportJob): void {
  job.cancelled = true;
  try { job.child?.kill(); } catch { /* ignore */ }
  if (job.child && IS_WIN && job.child.pid) {
    try { spawn('taskkill', ['/PID', String(job.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* ignore */ }
  }
  try { job.rawStream?.destroy(); } catch { /* ignore */ }
  cleanupJobFiles(job);
  // A cancelled export must not leave a truncated output file behind.
  try { if (job.outputPath && existsSync(job.outputPath)) fsp.unlink(job.outputPath).catch(() => {}); } catch { /* ignore */ }
}
function runFileFfmpeg(args: string[], onSpawn?: (child: ChildProcessWithoutNullStreams) => void): Promise<{ code: number | null; stderr: string }> {
  return new Promise((res) => {
    const exe = ffmpegPath();
    let stderr = '';
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }) as unknown as ChildProcessWithoutNullStreams;
    } catch (err) { res({ code: -1, stderr: String(err) }); return; }
    try { onSpawn?.(child); } catch { /* ignore */ }
    child.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-6000); });
    child.on('error', (e) => { stderr += `\n${e.message}`; });
    child.on('close', (code) => res({ code, stderr }));
  });
}

async function startExport(req: ExportStartRequest, sender: Electron.WebContents): Promise<ExportStartResult> {
  if (currentJob) { killJob(currentJob); currentJob.port.close(); currentJob = null; }
  if (currentWcJob) await abortWcJob(currentWcJob.id);
  const format = req.format;
  let encoder: FfmpegJobEncoder;
  if (format === 'mp4') {
    let chosen: ExportEncoder = req.preferEncoder || (await probeEncoder(false)).encoder;
    if (!req.preferEncoder && !readConfig().encoder) chosen = (await probeEncoder(true)).encoder;
    if (req.preferEncoder === 'h264_qsv' && readConfig().encoder && !readConfig().encoder!.qsvOk && !req.allowQsv) chosen = 'libx264';
    encoder = chosen;
  } else if (format === 'webm') encoder = 'libvpx-vp9';
  else encoder = 'gif';

  const id = randomUUID().slice(0, 8);
  const plan = {
    format, width: req.width, height: req.height, fps: req.fps, frameCount: req.frameCount, duration: req.duration,
    outputPath: req.outputPath, encoder: encoder === 'gif' ? undefined : encoder, quality: req.quality,
    audioTracks: (req.audioTracks || []).filter((t) => t.path && existsSync(t.path)),
    clips: req.clips || [],
  };
  mkdirSync(dirname(req.outputPath), { recursive: true });
  const rawPath = join(tmpdir(), `cursorflow-gif-${id}.rgba`);
  const palettePath = join(tmpdir(), `cursorflow-gif-${id}-palette.png`);

  const { port1, port2 } = new MessageChannelMain();
  const job: ExportJob = {
    id, req, format, encoderUsed: encoder, outputPath: req.outputPath, sender, port: port1, child: null, rawStream: null,
    exit: Promise.resolve({ code: 0, signal: null }), stderr: '', startedAt: Date.now(), framesReceived: 0,
    totalFrames: req.frameCount, lastLogAt: 0, lastProgressAt: 0, rawPath, palettePath, cancelled: false, finished: false,
    pendingSeq: null, pipeBroken: false,
  };
  currentJob = job;

  if (format === 'gif') {
    job.rawStream = createWriteStream(rawPath);
    job.rawStream.on('error', (e) => { job.stderr += `raw stream error: ${e.message}\n`; });
  } else {
    const invocation = buildStreamEncodeInvocation(plan);
    // Fault-injection hook (used by `npm run test:faults`): makes the QSV encoder invocation fail
    // after the probe succeeded, exercising the automatic single retry with libx264.
    if (encoder === 'h264_qsv' && process.env.CURSORFLOW_QSV_FAULT === '1') {
      const insertAt = Math.max(0, invocation.args.length - 3);
      invocation.args.splice(insertAt, 0, '-qsv_fault_inject', '1');
      console.log('[export] FAULT INJECTION: forcing h264_qsv failure for job', id);
    }
    console.log(`[export] start job=${id} encoder=${encoder} ${plan.width}x${plan.height}@${plan.fps} frames=${req.frameCount} args=${invocation.args.join(' ')}`);
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(ffmpegPath(), invocation.args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] }) as unknown as ChildProcessWithoutNullStreams;
    } catch (err) {
      job.stderr += String(err);
      job.exit = Promise.resolve({ code: -1, signal: null });
      throw err;
    }
    job.child = child;
    job.exit = new Promise((res) => {
      let done = false;
      const finish = (code: number | null, signal: NodeJS.Signals | null) => { if (!done) { done = true; res({ code, signal }); } };
      child.on('close', (code, signal) => {
        if (code !== 0 && !job.cancelled && !job.finished) failPortPending(job, 'Encoder exited unexpectedly');
        finish(code, signal);
      });
      child.on('error', (err) => { job.stderr = (job.stderr + '\n' + err.message).slice(-8000); failPortPending(job, err.message); finish(-1, null); });
    });
    child.stderr.on('data', (d) => { job.stderr = (job.stderr + d.toString()).slice(-8000); });
    child.stdin.on('error', (err) => {
      job.stderr = (job.stderr + '\nstdin: ' + err.message).slice(-8000);
      if (!job.cancelled && !job.finished) failPortPending(job, 'Encoder closed its input pipe');
    });
  }

  port1.on('message', (e) => {
    const raw: unknown = e && typeof e === 'object' && 'data' in (e as object) ? (e as { data: unknown }).data : e;
    const msg = raw as { type?: string; seq?: number; data?: ArrayBuffer } | null | undefined;
    if (msg?.type !== 'frame' || typeof msg.seq !== 'number') return;
    const seq = msg.seq;
    if (job.cancelled || job.finished) { try { port1.postMessage({ type: 'error', seq, message: 'Export cancelled' }); } catch { /* ignore */ } return; }
    if (job.pipeBroken) { try { port1.postMessage({ type: 'error', seq, message: 'Encoder pipe is closed' }); } catch { /* ignore */ } return; }
    const buf = Buffer.from(msg.data instanceof ArrayBuffer ? msg.data : new ArrayBuffer(0));
    const target: NodeJS.WritableStream | null = format === 'gif' ? job.rawStream : job.child?.stdin || null;
    if (!target) { try { port1.postMessage({ type: 'error', seq, message: 'Export stream unavailable' }); } catch { /* ignore */ } return; }
    job.framesReceived += 1;
    exportProgress(job, 'encoding', job.framesReceived === 1 || job.framesReceived === job.totalFrames);
    job.pendingSeq = seq;
    const ack = () => {
      if (job.pendingSeq === seq) job.pendingSeq = null;
      if (!job.cancelled && !job.pipeBroken) { try { port1.postMessage({ type: 'ack', seq }); } catch { /* ignore */ } }
    };
    try {
      const ok = (target as NodeJS.WritableStream).write(buf);
      if (ok) ack(); else target.once('drain', ack);
    } catch (err) {
      if (job.pendingSeq === seq) job.pendingSeq = null;
      try { port1.postMessage({ type: 'error', seq, message: String(err) }); } catch { /* ignore */ }
    }
  });
  port1.start();

  try {
    sender.postMessage('export:port', { jobId: id }, [port2]);
  } catch (err) { console.error('[export] port transfer failed', err); }
  return { jobId: id, encoderUsed: encoder, ffmpegPath: ffmpegPath() };
}

async function finishExport(): Promise<ExportOutcome> {
  const job = currentJob;
  if (!job) return { ok: false, message: 'No active export job' };
  if (job.cancelled) {
    job.port.close(); currentJob = null;
    return { ok: false, message: 'Export cancelled', encoderUsed: job.encoderUsed };
  }
  let failureMessage = '';
  let code: number | null = 0;
  if (job.format === 'gif') {
    // Close raw precache stream, then run palettegen + paletteuse passes.
    await new Promise<void>((res) => {
      if (!job.rawStream) { res(); return; }
      job.rawStream.once('close', () => res());
      job.rawStream.end();
      setTimeout(res, 400);
    });
    job.framesReceived = job.totalFrames;
    exportProgress(job, 'palettegen', true);
    const pass1 = await runFileFfmpeg([
      '-y', '-nostdin', '-hide_banner', '-loglevel', 'error',
      '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${job.req.width}x${job.req.height}`, '-r', String(job.req.fps), '-i', job.rawPath,
      '-vf', `vflip,scale=${Math.min(job.req.width, 960)}:-2:flags=lanczos,palettegen=max_colors=256:stats_mode=diff:reserve_transparent=0`,
      job.palettePath,
    ]);
    if (pass1.code !== 0) failureMessage = `GIF palettegen failed: ${pass1.stderr}`;
    if (!failureMessage) {
      exportProgress(job, 'paletteuse', true);
      const pass2 = await runFileFfmpeg([
        '-y', '-nostdin', '-hide_banner', '-loglevel', 'error',
        '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${job.req.width}x${job.req.height}`, '-r', String(job.req.fps), '-i', job.rawPath,
        '-i', job.palettePath,
        '-lavfi', `[0:v]vflip,scale=${Math.min(job.req.width, 960)}:-2:flags=lanczos[x];[x][1:v]paletteuse=dither=sierra2_4a:diff_mode=rectangle`,
        '-loop', '0', job.req.outputPath,
      ]);
      if (pass2.code !== 0) failureMessage = `GIF paletteuse failed: ${pass2.stderr}`;
    }
  } else if (job.format === 'webm' || job.format === 'mp4') {
    try { job.child?.stdin.end(); } catch { /* ignore */ }
    const r = await job.exit;
    code = r.code;
    if (code !== 0 && !job.cancelled) failureMessage = (job.stderr.trim().split(/\r?\n/).slice(-6).join('\n') || `ffmpeg exited with code ${code}`);
  }
  const elapsedSec = Math.round(((Date.now() - job.startedAt) / 1000) * 100) / 100;
  cleanupJobFiles(job);
  job.finished = true;
  try { job.port.close(); } catch { /* ignore */ }
  if (currentJob === job) currentJob = null;

  if (failureMessage) {
    const qsvFailed = job.encoderUsed === 'h264_qsv';
    if (qsvFailed) invalidateQsv(`QSV export failed; falling back to libx264. ${failureMessage.split('\n').pop() || ''}`.slice(0, 240));
    console.error(`[export] FAILED job=${job.id} encoder=${job.encoderUsed}: ${failureMessage}`);
    return { ok: false, message: failureMessage, encoderUsed: job.encoderUsed, qsvFailed, logTail: job.stderr.slice(-1200) };
  }
  let fileSize = 0;
  try { fileSize = statSync(job.req.outputPath).size; } catch { /* ignore */ }
  exportProgress(job, 'finalizing', true);
  console.log(`[export] done frames=${job.framesReceived}/${job.totalFrames} elapsed=${elapsedSec}s size=${(fileSize / 1048576).toFixed(2)}MB encoder=${job.encoderUsed} -> ${job.req.outputPath}`);
  return { ok: true, outputPath: job.req.outputPath, framesWritten: job.framesReceived, elapsedSec, encoderUsed: job.encoderUsed, fileSize };
}

// ───────────────────────────── WebCodecs fast-path supervisor ─────────────────────────────
// The renderer decodes the recording sequentially with WebCodecs VideoDecoder, composites with
// WebGL2, encodes H.264 with WebCodecs VideoEncoder and muxes video-only MP4 with mp4-muxer
// (StreamTarget → positional writes into a temp file via export:wcWrite). Finishing runs an
// FFmpeg stream-copy remux that adds the audio graph as AAC and +faststart.
type FileHandle = Awaited<ReturnType<typeof fsp.open>>;

interface WcJob extends ProgressJob {
  videoPath: string;
  handle: FileHandle | null;
  writeChain: Promise<void>;
  writeError: string | null;
  child: ChildProcessWithoutNullStreams | null;
  cancelled: boolean;
  finished: boolean;
}
let currentWcJob: WcJob | null = null;

async function beginWcJob(sender: Electron.WebContents, outputPath: string): Promise<WcBeginResult> {
  // Fault-injection hook (used by `npm run test:faults`): emulate a hardware encoder failure so
  // the automatic single libx264 retry is exercised.
  if (process.env.CURSORFLOW_QSV_FAULT === '1') {
    invalidateQsv('QSV hardware encode failed (CURSORFLOW_QSV_FAULT=1 fault injection)');
    throw new Error('QSV_FAULT: hardware H.264 encoder failed (fault injection)');
  }
  if (currentJob) {
    const old = currentJob;
    killJob(old);
    try { old.port.close(); } catch { /* ignore */ }
    currentJob = null;
  }
  if (currentWcJob) await abortWcJob(currentWcJob.id);
  const id = randomUUID().slice(0, 8);
  const videoPath = join(tmpdir(), `cursorflow-wc-${id}.mp4`);
  const handle = await fsp.open(videoPath, 'w+');
  const job: WcJob = {
    id, sender, outputPath, videoPath, handle, writeChain: Promise.resolve(), writeError: null, child: null,
    startedAt: Date.now(), framesReceived: 0, totalFrames: 0, lastLogAt: 0, lastProgressAt: 0,
    encoderUsed: 'h264_webcodecs', cancelled: false, finished: false,
  };
  currentWcJob = job;
  console.log(`[export] wc begin job=${id} video=${videoPath}`);
  return { jobId: id, videoPath };
}

function killWcChild(job: WcJob): void {
  const child = job.child;
  if (!child) return;
  try { child.kill(); } catch { /* ignore */ }
  if (IS_WIN && child.pid) {
    try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* ignore */ }
  }
}

function cleanupWcVideo(job: WcJob): void {
  try { if (job.videoPath && existsSync(job.videoPath)) fsp.unlink(job.videoPath).catch(() => {}); } catch { /* ignore */ }
}

async function abortWcJob(jobId?: string): Promise<void> {
  const job = currentWcJob;
  if (!job || (jobId && job.id !== jobId)) return;
  job.cancelled = true;
  killWcChild(job);
  try { await job.writeChain; } catch { /* ignore */ }
  try { await job.handle?.close(); } catch { /* ignore */ }
  job.handle = null;
  try { if (job.outputPath && existsSync(job.outputPath)) await fsp.unlink(job.outputPath); } catch { /* ignore */ }
  cleanupWcVideo(job);
  if (currentWcJob === job) currentWcJob = null;
  console.log(`[export] wc cancelled job=${job.id}`);
}

async function finishWcJob(req: WcFinishRequest): Promise<ExportOutcome> {
  const job = currentWcJob;
  if (!job || job.id !== req.jobId) return { ok: false, message: 'No active WebCodecs export job', encoderUsed: 'h264_webcodecs' };
  try { await job.writeChain; } catch { /* recorded in writeError */ }
  try { await job.handle?.close(); } catch { /* ignore */ }
  job.handle = null;
  if (job.cancelled) {
    cleanupWcVideo(job);
    if (currentWcJob === job) currentWcJob = null;
    return { ok: false, message: 'Export cancelled', encoderUsed: 'h264_webcodecs' };
  }
  if (job.writeError) {
    cleanupWcVideo(job);
    try { if (existsSync(job.outputPath)) await fsp.unlink(job.outputPath); } catch { /* ignore */ }
    if (currentWcJob === job) currentWcJob = null;
    return { ok: false, message: `Could not write encoded video: ${job.writeError}`, encoderUsed: 'h264_webcodecs' };
  }
  job.framesReceived = Math.max(job.framesReceived, Math.min(req.frames, job.totalFrames || req.frames));
  if (!job.totalFrames) job.totalFrames = req.frames;
  exportProgress(job, 'finalizing', true);
  const audioTracks = (req.audioTracks || []).filter((t) => t.path && existsSync(t.path));
  const invocation = buildRemuxInvocation({
    videoPath: job.videoPath, outputPath: job.outputPath, duration: req.duration, audioTracks, clips: req.clips || [],
  });
  mkdirSync(dirname(job.outputPath), { recursive: true });
  const res = await runFileFfmpeg(invocation.args, (child) => { job.child = child; });
  job.child = null;
  cleanupWcVideo(job);
  job.finished = true;
  if (currentWcJob === job) currentWcJob = null;
  if (job.cancelled) {
    try { if (existsSync(job.outputPath)) await fsp.unlink(job.outputPath); } catch { /* ignore */ }
    return { ok: false, message: 'Export cancelled', encoderUsed: 'h264_webcodecs' };
  }
  if (res.code !== 0) {
    const failure = res.stderr.trim().split(/\r?\n/).slice(-6).join('\n') || `ffmpeg exited with code ${res.code}`;
    try { if (existsSync(job.outputPath)) await fsp.unlink(job.outputPath); } catch { /* ignore */ }
    console.error(`[export] FAILED wc job=${job.id}: ${failure}`);
    return { ok: false, message: `Audio mux failed: ${failure}`, encoderUsed: 'h264_webcodecs', logTail: res.stderr.slice(-1200) };
  }
  let fileSize = 0;
  try { fileSize = statSync(job.outputPath).size; } catch { /* ignore */ }
  const elapsedSec = Math.round(((Date.now() - job.startedAt) / 1000) * 100) / 100;
  console.log(`[export] done frames=${job.framesReceived}/${job.totalFrames} elapsed=${elapsedSec}s size=${(fileSize / 1048576).toFixed(2)}MB encoder=h264_webcodecs -> ${job.outputPath}`);
  return { ok: true, outputPath: job.outputPath, framesWritten: job.framesReceived, elapsedSec, encoderUsed: 'h264_webcodecs', fileSize };
}

/** Demuxes the first video stream of `path` into an IVF file (bitstream copy) for WebCodecs decode. */
async function prepareVideoSource(path: string): Promise<PreparedVideoSource> {
  try {
    if (!path || !existsSync(path)) return { ok: false, error: 'Video file not found' };
    const id = randomUUID().slice(0, 8);
    const ivfPath = join(tmpdir(), `cursorflow-src-${id}.ivf`);
    const res = await runFileFfmpeg([
      '-y', '-nostdin', '-hide_banner', '-loglevel', 'error', '-i', path,
      '-map', '0:v:0', '-c:v', 'copy', '-an', '-f', 'ivf', ivfPath,
    ]);
    if (res.code !== 0 || !existsSync(ivfPath)) {
      try { if (existsSync(ivfPath)) await fsp.unlink(ivfPath); } catch { /* ignore */ }
      return { ok: false, error: res.stderr.trim().split(/\r?\n/).slice(-3).join(' | ') || `ffmpeg exited with code ${res.code}` };
    }
    const head = Buffer.alloc(32);
    const fh = await fsp.open(ivfPath, 'r');
    let bytesRead = 0;
    try { ({ bytesRead } = await fh.read(head, 0, 32, 0)); } finally { await fh.close(); }
    if (bytesRead < 32 || head.toString('ascii', 0, 4) !== 'DKIF') {
      await fsp.unlink(ivfPath).catch(() => {});
      return { ok: false, error: 'FFmpeg produced an invalid IVF header' };
    }
    const fourcc = head.toString('ascii', 8, 12);
    const codec = fourcc === 'VP90' ? 'vp9' : fourcc === 'VP80' ? 'vp8' : undefined;
    if (!codec) {
      await fsp.unlink(ivfPath).catch(() => {});
      return { ok: false, error: `Unsupported video codec for WebCodecs fast path: ${fourcc}` };
    }
    return {
      ok: true, codec, width: head.readUInt16LE(12), height: head.readUInt16LE(14), frames: head.readUInt32LE(24),
      ivfPath, url: makeAssetUrl(ivfPath),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ───────────────────────────── IPC registration ─────────────────────────────
function registerIpc(): void {
  ipcMain.handle('app:info', async (): Promise<AppInfo> => {
    let encoder = await probeEncoder(false);
    if (!readConfig().encoder) encoder = await probeEncoder(true);
    let gpu: AppInfo['gpu'] = {};
    try {
      const info = await app.getGPUInfo('basic') as { gpuDevice?: Array<{ vendorId?: number; deviceId?: number; vendorString?: string; deviceString?: string }> };
      const dev = info.gpuDevice?.[0];
      if (dev) gpu = { vendor: String(dev.vendorId ?? dev.vendorString ?? ''), renderer: dev.deviceString || '' };
    } catch { /* optional */ }
    const ff = ffmpegPath();
    const tel = telemetryPath();
    return {
      version: app.getVersion(), platform: process.platform, electron: process.versions.electron, chrome: process.versions.chrome,
      node: process.versions.node, ffmpegPath: ff, ffprobePath: ffprobePath(), telemetryPath: tel,
      telemetryAvailable: IS_WIN && existsSync(tel), ffmpegAvailable: existsSync(ff), encoder, configPath: configPath(),
      appPath: repoRoot(), userData: app.getPath('userData'), gpu,
    };
  });

  ipcMain.handle('encoder:probe', async (_e, force?: boolean) => probeEncoder(Boolean(force)));

  ipcMain.handle('capture:listSources', async (_e, types?: Array<'screen' | 'window'>): Promise<SourceInfo[]> => {
    const wanted = types && types.length ? types : (['screen', 'window'] as Array<'screen' | 'window'>);
    const sources = await desktopCapturer.getSources({ types: wanted, thumbnailSize: { width: 420, height: 236 }, fetchWindowIcons: true });
    return sources.map((s) => ({
      id: s.id, name: s.name, kind: s.id.startsWith('screen:') ? 'screen' : 'window', displayId: s.display_id,
      thumbnailDataUrl: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(),
      appIconDataUrl: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
    }));
  });

  ipcMain.handle('capture:configure', async (_e, req: ConfigureCaptureRequest) => {
    captureSelection = { sourceId: req.sourceId, systemAudio: Boolean(req.systemAudio) };
    const isWindow = req.sourceId.startsWith('window:') || Boolean(req.hwnd);
    let hwnd = req.hwnd;
    if (isWindow && !hwnd) hwnd = parseHwndFromSourceId(req.sourceId);
    const bounds = req.bounds || (isWindow ? undefined : displayBoundsFor(req.sourceId, req.displayId));
    // If a window source is older than 1.5s or vanished, desktopCapturer may fail; we return bounds for telemetry either way.
    return { sourceId: req.sourceId, bounds, hwnd, systemAudio: Boolean(req.systemAudio) };
  });

  ipcMain.handle('telemetry:start', async (_e, req: TelemetryStartRequest) => telemetryStart(req));
  ipcMain.handle('telemetry:markMediaStart', async () => ({ offsetMs: markTelemetryMediaStart() }));
  ipcMain.handle('telemetry:stop', async () => stopTelemetry());

  ipcMain.handle('project:create', async (_e, opts: { name: string; parentDir?: string }) => {
    const parent = opts.parentDir || recordingsRoot();
    mkdirSync(parent, { recursive: true });
    const cleanName = (opts.name || 'Recording').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || 'Recording';
    const dir = uniqueDirName(parent, cleanName);
    mkdirSync(dir, { recursive: true });
    return { dir, name: basename(dir) };
  });
  ipcMain.handle('project:load', async (_e, dir: string) => loadBundle(dir));
  ipcMain.handle('project:openDialog', async (): Promise<ProjectBundle | null> => {
    const r = await dialog.showOpenDialog(mainWindow!, {
      title: 'Open CursorFlow Project (.cflow folder)', properties: ['openDirectory'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    let dir = r.filePaths[0];
    if (!existsSync(join(dir, 'project.json'))) {
      // Convenience: allow selecting a parent folder containing exactly one .cflow folder.
      const subs = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
      const cflow = subs.filter((d) => d.isDirectory() && d.name.endsWith('.cflow'));
      if (cflow.length === 1) dir = join(dir, cflow[0].name);
    }
    return loadBundle(dir);
  });
  ipcMain.handle('project:save', async (_e, req: { dir: string; project: unknown }) => {
    const dir = resolve(req.dir);
    mkdirSync(dir, { recursive: true });
    const savedAt = new Date().toISOString();
    const payload = { ...(req.project as Record<string, unknown>), updatedAt: savedAt };
    const tmp = join(dir, 'project.json.tmp');
    await fsp.writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8');
    await fsp.rename(tmp, join(dir, 'project.json'));
    return { dir, savedAt };
  });
  ipcMain.handle('project:saveAs', async (_e, opts: { project: unknown; suggestedName?: string; sourceDir?: string }): Promise<ProjectBundle | null> => {
    const suggested = `${(opts.suggestedName || 'Untitled').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || 'Untitled'}.cflow`;
    const r = await dialog.showSaveDialog(mainWindow!, { title: 'Save CursorFlow Project As', defaultPath: join(recordingsRoot(), suggested), filters: [{ name: 'CursorFlow Project', extensions: ['cflow'] }] });
    if (r.canceled || !r.filePath) return null;
    const dir = resolve(r.filePath);
    mkdirSync(dir, { recursive: true });
    if (opts.sourceDir && resolve(opts.sourceDir) !== dir) {
      const entries = await fsp.readdir(opts.sourceDir, { withFileTypes: true });
      for (const ent of entries) {
        const src = join(opts.sourceDir, ent.name);
        const dst = join(dir, ent.name);
        if (ent.isDirectory()) await fsp.cp(src, dst, { recursive: true });
        else if (ent.name !== 'project.json') await fsp.copyFile(src, dst);
      }
    }
    const savedAt = new Date().toISOString();
    await fsp.writeFile(join(dir, 'project.json'), JSON.stringify({ ...(opts.project as Record<string, unknown>), updatedAt: savedAt }, null, 2), 'utf8');
    return loadBundle(dir);
  });
  ipcMain.handle('project:writeAsset', async (_e, req: { dir: string; name: string; data: Uint8Array | ArrayBuffer }) => {
    const target = safeBundlePath(req.dir, req.name);
    mkdirSync(dirname(target), { recursive: true });
    const buf = req.data instanceof Uint8Array ? Buffer.from(req.data.buffer, req.data.byteOffset, req.data.byteLength) : Buffer.from(req.data);
    const tmp = `${target}.tmp-${Date.now()}`;
    await fsp.writeFile(tmp, buf);
    await fsp.rename(tmp, target);
    return { path: target, url: makeAssetUrl(target), name: sanitizeRelativeName(req.name) };
  });
  ipcMain.handle('project:readAsset', async (_e, req: { path: string }) => {
    const buf = await fsp.readFile(req.path);
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  });
  ipcMain.handle('project:importFile', async (_e, opts: { dir: string; filters?: Array<{ name: string; extensions: string[] }> }) => {
    const r = await dialog.showOpenDialog(mainWindow!, { title: 'Import asset', properties: ['openFile'], filters: opts.filters || [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const src = r.filePaths[0];
    const ext = extname(src).toLowerCase();
    const safeBase = basename(src, ext).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40) || 'asset';
    const rel = `assets/${safeBase}-${Date.now().toString(36)}${ext}`;
    const target = safeBundlePath(opts.dir, rel);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(src, target);
    return { path: target, url: makeAssetUrl(target), name: rel };
  });
  ipcMain.handle('demo:dir', async () => {
    const dir = join(recordingsRoot(), 'Sample Demo.cflow');
    mkdirSync(dirname(dir), { recursive: true });
    return { dir };
  });
  ipcMain.handle('export:dir', async () => {
    const dir = join(dataRoot(), 'Exports');
    mkdirSync(dir, { recursive: true });
    return { dir };
  });

  ipcMain.handle('dialog:saveFile', async (_e, opts: SaveDialogOptions) => {
    const r = await dialog.showSaveDialog(mainWindow!, { title: opts.title, defaultPath: opts.defaultPath, filters: opts.filters });
    return r.canceled || !r.filePath ? null : r.filePath;
  });

  ipcMain.handle('export:start', async (event, req: ExportStartRequest) => startExport(req, event.sender));
  ipcMain.handle('export:end', async () => finishExport());
  ipcMain.handle('export:cancel', async () => {
    if (currentJob) {
      const job = currentJob;
      killJob(job);
      try { job.port.postMessage({ type: 'error', seq: -1, message: 'Export cancelled' }); } catch { /* ignore */ }
      currentJob = null;
      try { job.port.close(); } catch { /* ignore */ }
    }
    if (currentWcJob) await abortWcJob(currentWcJob.id);
  });
  ipcMain.handle('export:prepareSource', async (_e, path: string) => prepareVideoSource(path));
  ipcMain.handle('export:releaseTemp', async (_e, filePath: string) => {
    try {
      if (!filePath) return;
      const resolved = resolve(filePath);
      if (dirname(resolved) !== resolve(tmpdir())) return;
      if (!basename(resolved).startsWith('cursorflow-')) return;
      if (existsSync(resolved)) await fsp.unlink(resolved);
    } catch { /* ignore */ }
  });
  ipcMain.handle('export:wcBegin', async (event, outputPath: string) => beginWcJob(event.sender, String(outputPath || '')));
  ipcMain.handle('export:wcWrite', async (_e, req: WcWriteRequest) => {
    const job = currentWcJob;
    if (!job || job.id !== req.jobId || job.cancelled || job.finished) throw new Error('Export cancelled');
    if (!job.handle) throw new Error('WebCodecs output is closed');
    const position = Math.max(0, Math.floor(Number(req.position) || 0));
    const src = req.data instanceof Uint8Array ? req.data : new Uint8Array(req.data as unknown as ArrayBufferLike);
    const copy = Buffer.from(src.buffer, src.byteOffset, src.byteLength);
    job.writeChain = job.writeChain.then(async () => {
      if (job.cancelled || job.writeError || !job.handle) return;
      try { await job.handle.write(copy, 0, copy.length, position); }
      catch (err) { job.writeError = err instanceof Error ? err.message : String(err); throw err; }
    });
    await job.writeChain;
    if (job.writeError) throw new Error(`Writing encoded video failed: ${job.writeError}`);
  });
  ipcMain.on('export:wcProgress', (_e, req: WcProgressRequest) => {
    const job = currentWcJob;
    if (!job || job.id !== req.jobId || job.cancelled || job.finished) return;
    const frames = Math.max(0, Math.floor(Number(req.frames) || 0));
    job.totalFrames = Math.max(1, Math.floor(Number(req.totalFrames) || job.totalFrames || frames));
    job.framesReceived = Math.max(job.framesReceived, frames);
    exportProgress(job, 'encoding', job.framesReceived === 1 || job.framesReceived === job.totalFrames);
  });
  ipcMain.handle('export:wcFinish', async (_e, req: WcFinishRequest) => finishWcJob(req));
  ipcMain.handle('export:wcAbort', async (_e, jobId: string) => { await abortWcJob(jobId); });

  ipcMain.handle('shell:reveal', async (_e, p: string) => { shell.showItemInFolder(p); });
  ipcMain.handle('shell:open', async (_e, p: string) => { await shell.openPath(p); });

  ipcMain.handle('smoke:complete', async (_e, result: { ok: boolean; kind: string; data?: unknown; message?: string }) => {
    console.log(`[smoke] RESULT ${JSON.stringify(result)}`);
    setTimeout(() => { app.exit(result.ok ? 0 : 1); }, 300);
  });
}

// ───────────────────────────── Window lifecycle ─────────────────────────────
function createWindow(): BrowserWindow {
  const overlay = IS_WIN ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#0B0C0F', symbolColor: '#9AA1AE', height: 44 } } : {};
  const win = new BrowserWindow({
    width: 1480, height: 940, minWidth: 1120, minHeight: 700, backgroundColor: '#0B0C0F',
    show: false, title: 'CursorFlow', autoHideMenuBar: true,
    ...overlay,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: false,
      webSecurity: true, backgroundThrottling: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (SMOKE_MODE) {
    // Forward renderer diagnostics to stdout so headless smoke runs are debuggable from the terminal.
    win.webContents.on('console-message', (details, _level, message) => {
      const text = details?.message ?? message;
      const lvl = details?.level ?? 'info';
      const line = `[renderer:${lvl}] ${text}`;
      if (lvl === 'error') console.error(line); else console.log(line);
    });
    win.webContents.on('did-fail-load', (_e, code, desc, url) => console.error(`[smoke] did-fail-load ${code} ${desc} ${url}`));
    win.webContents.on('render-process-gone', (_e, d) => console.error(`[smoke] render-process-gone ${JSON.stringify(d)}`));
  }
  win.once('ready-to-show', () => { if (!SMOKE_MODE) win.show(); });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const query: Record<string, string> = {};
  if (SMOKE_MODE === 'export') query.smoke = 'export';
  if (SMOKE_MODE === 'capture') query.captureTest = '1';
  if (SMOKE_MODE === 'export' && process.env.CURSORFLOW_SMOKE_OUT) query.out = process.env.CURSORFLOW_SMOKE_OUT;
  if (SMOKE_MODE === 'export' && process.env.CURSORFLOW_SMOKE_FPS) query.fps = process.env.CURSORFLOW_SMOKE_FPS;
  if (SMOKE_MODE === 'export' && process.env.CURSORFLOW_SMOKE_FORMAT) query.format = process.env.CURSORFLOW_SMOKE_FORMAT;
  if (SMOKE_MODE === 'export' && process.env.CURSORFLOW_SMOKE_WIDTH) query.w = process.env.CURSORFLOW_SMOKE_WIDTH;
  if (SMOKE_MODE === 'export' && process.env.CURSORFLOW_SMOKE_HEIGHT) query.h = process.env.CURSORFLOW_SMOKE_HEIGHT;
  if (SMOKE_MODE === 'export' && process.env.CURSORFLOW_SMOKE_QUALITY) query.quality = process.env.CURSORFLOW_SMOKE_QUALITY;
  if (SMOKE_MODE === 'export' && process.env.CURSORFLOW_SMOKE_ENCODER) query.encoder = process.env.CURSORFLOW_SMOKE_ENCODER;
  if (SMOKE_MODE === 'capture' && process.env.CURSORFLOW_CAPTURE_MS) query.ms = process.env.CURSORFLOW_CAPTURE_MS;
  if (SMOKE_MODE === 'capture' && process.env.CURSORFLOW_CAPTURE_MODE) query.mode = process.env.CURSORFLOW_CAPTURE_MODE;
  if (devUrl) {
    const u = new URL(devUrl);
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    void win.loadURL(u.toString());
  } else {
    void win.loadFile(join(repoRoot(), 'dist', 'index.html'), { query });
  }
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
  return win;
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
  });
  app.whenReady().then(async () => {
    if (IS_WIN) { try { app.setAppUserModelId('dev.cursorflow.app'); } catch { /* ignore */ } }
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
    registerCflowProtocol();
    installDisplayMediaHandler();
    registerIpc();
    // Kick off cached QSV probe in the background so app:info/export are fast.
    void probeEncoder(false);

    mainWindow = createWindow();
    if (!SMOKE_MODE) {
      try {
        globalShortcut.register('CommandOrControl+Shift+R', () => { mainWindow?.webContents.send('recorder:toggle'); });
      } catch { /* shortcut unavailable */ }
    }
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    if (telemetrySession) { try { telemetrySession.proc?.kill(); } catch { /* ignore */ } }
    if (currentJob) { killJob(currentJob); try { currentJob.port.close(); } catch { /* ignore */ } }
  });
}
