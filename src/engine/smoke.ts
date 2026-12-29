// Verification harnesses driven by Electron main's smoke flags:
//   ?smoke=export&out=<abs path>&fps=60  → Sample Demo generation + full 1080p MP4 export
//   ?captureTest=1&ms=2000&mode=system   → real WGC screen capture + telemetry + .cflow bundle
// Results are reported through window.cursorflow.smokeComplete(); main prints [smoke] RESULT {json}.
import { normalizeProject, type CursorFlowProject } from '../types/project';
import { generateDemoProject } from './demoGenerator';
import { runProjectExport } from './exportPipeline';
import { startCapture, stopCapture, type CaptureStatus } from './capture';

function log(...args: unknown[]): void {
  // Forwarded to the terminal by main's smoke console bridge.
  console.log('[smoke]', ...args);
}

async function loadFonts(): Promise<void> {
  try {
    if (!('fonts' in document)) return;
    await Promise.all([
      document.fonts.load('500 20px Inter'),
      document.fonts.load('600 20px Inter'),
      document.fonts.load('700 20px Inter'),
      document.fonts.load('500 20px "JetBrains Mono"'),
      document.fonts.load('600 20px "JetBrains Mono"'),
    ]);
    await document.fonts.ready;
  } catch { /* fonts are best-effort */ }
}

function withSep(dir: string, name: string): string {
  const sep = dir.includes('\\') ? '\\' : '/';
  return dir.endsWith(sep) ? `${dir}${name}` : `${dir}${sep}${name}`;
}

export async function runSmokeFromQuery(params: URLSearchParams): Promise<void> {
  let reported = false;
  const complete = (result: { ok: boolean; kind: string; data?: unknown; message?: string }) => {
    if (reported) return;
    reported = true;
    log('complete', JSON.stringify(result));
    void window.cursorflow.smokeComplete(result);
  };
  try {
    if (params.get('smoke') === 'export') {
      await runExportSmoke(params, complete);
    } else if (params.get('captureTest')) {
      await runCaptureSmoke(params, complete);
    } else {
      complete({ ok: false, kind: 'smoke', message: 'Unknown smoke mode' });
    }
  } catch (err) {
    console.error('[smoke] exception', err);
    complete({
      ok: false,
      kind: params.get('smoke') === 'export' ? 'export' : 'capture',
      message: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    });
  }
}

type Reporter = (result: { ok: boolean; kind: string; data?: unknown; message?: string }) => void;

function intParam(params: URLSearchParams, key: string, fallback: number, min: number, max: number): number {
  const text = params.get(key);
  if (text === null || text.trim() === '') return fallback;
  const raw = Number(text);
  if (!Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, Math.round(raw)));
}

async function runExportSmoke(params: URLSearchParams, complete: Reporter): Promise<void> {
  const fps = Number(params.get('fps') || '60') >= 55 ? 60 : 30;
  const formatParam = params.get('format');
  const format = formatParam === 'webm' || formatParam === 'gif' ? formatParam : 'mp4';
  const width = intParam(params, 'w', 1920, 64, 3840);
  const height = intParam(params, 'h', 1080, 64, 3840);
  const qualityParam = params.get('quality');
  const quality = qualityParam === 'high' || qualityParam === 'small' ? qualityParam : 'standard';
  const encoderParam = params.get('encoder');
  const encoder = encoderParam === 'h264_qsv' || encoderParam === 'libx264' ? encoderParam : 'auto';
  let out = params.get('out') || '';
  if (!out) {
    try {
      const { dir } = await window.cursorflow.exportDir();
      out = withSep(dir, `test_export.${format}`);
    } catch {
      out = `test_export.${format}`;
    }
  }
  log('export smoke:', { fps, format, width, height, quality, encoder, out });
  await loadFonts();

  const t0 = performance.now();
  const bundle = await generateDemoProject((p) => {
    if (p.phase !== 'recording' || /0\.0/.test(p.detail || '')) log('demo', p.phase, p.detail || '');
  });
  log('demo bundle ready in', ((performance.now() - t0) / 1000).toFixed(2), 's at', bundle.dir);
  const project = normalizeProject(bundle.project);
  log('project', project.name, 'clips', project.clips.length, 'zooms', project.zooms.length, 'telemetry', project.telemetry?.length ?? 0);

  const off = window.cursorflow.onExportProgress((p) => {
    const first = p.frames === 1;
    const last = p.frames === p.totalFrames;
    const stageChange = p.stage !== 'encoding';
    if (first || last || stageChange) {
      log('progress', p.stage, `${p.frames}/${p.totalFrames}`, `${p.fps} fps`, `elapsed ${p.elapsedSec}s`, `eta ${p.etaSec}s`);
    }
  });

  const started = performance.now();
  try {
    const run = await runProjectExport({
      project, assetUrls: bundle.assetUrls, assetPaths: bundle.assetPaths,
      format, width, height, fps, quality, outputPath: out, encoder,
      onPhase: (text) => log('phase:', text),
    });
    const wall = (performance.now() - started) / 1000;
    if (!run.outcome.ok) {
      log('export FAILED', run.outcome.message, run.outcome.logTail || '');
      complete({
        ok: false, kind: 'export', message: run.outcome.message || 'export failed',
        data: { logTail: run.outcome.logTail, retriedWithX264: run.retriedWithX264, framesRendered: run.framesRendered, encoderUsed: run.outcome.encoderUsed },
      });
      return;
    }
    log('export done', JSON.stringify(run.outcome), 'wall', wall.toFixed(2), 's', 'retried', run.retriedWithX264);
    complete({
      ok: true, kind: 'export',
      data: {
        outputPath: run.outcome.outputPath, framesWritten: run.outcome.framesWritten, elapsedSec: run.outcome.elapsedSec,
        encoderUsed: run.outcome.encoderUsed, fileSize: run.outcome.fileSize, fps, width, height, format, quality,
        retriedWithX264: run.retriedWithX264, framesRendered: run.framesRendered, bundleDir: bundle.dir,
        wallSec: Math.round(wall * 100) / 100, profile: run.profile,
      },
    });
  } finally {
    off();
  }
}

async function runCaptureSmoke(params: URLSearchParams, complete: Reporter): Promise<void> {
  const ms = Math.max(800, Math.min(15000, Number(params.get('ms') || '2000')));
  const mode = params.get('mode') || 'system';
  const info = await window.cursorflow.appInfo();
  const isWin = info.platform === 'win32';
  const sources = await window.cursorflow.listSources(['screen']);
  if (!sources.length) {
    complete({ ok: false, kind: 'capture', message: 'No screen sources available for capture' });
    return;
  }
  const source = sources[0];
  const systemAudio = isWin && (mode === 'system' || mode === 'full');
  const mic = mode === 'full';
  const webcam = mode === 'full';
  log('capture smoke:', { mode, ms, sourceId: source.id, name: source.name, systemAudio, mic, webcam, platform: info.platform });
  await loadFonts();

  const statusRef: { current: CaptureStatus | null } = { current: null };
  let seenRecording = false;
  const started = await startCapture(
    { sourceId: source.id, displayId: source.displayId, name: 'Capture Smoke', fps: 30, systemAudio, mic, webcam },
    {
      onStatus: (status) => {
        statusRef.current = status;
        if (status.status === 'recording') {
          if (!seenRecording) log('capture recording; tracks:', { system: status.system, mic: status.mic, webcam: status.webcam, helper: status.telemetryHelper });
          seenRecording = true;
        }
      },
      onError: (message) => { log('capture error callback:', message); },
    },
  );
  if (!started) {
    const st = statusRef.current;
    complete({ ok: false, kind: 'capture', message: st?.error || 'startCapture returned false', data: { lastStatus: st } });
    return;
  }

  await new Promise<void>((resolve) => setTimeout(resolve, ms));
  const liveTelemetryEvents = statusRef.current?.telemetryEvents ?? 0;
  const bundle = await stopCapture();
  const finalStatus: CaptureStatus | null = statusRef.current;
  if (!bundle) {
    complete({ ok: false, kind: 'capture', message: finalStatus?.error || 'stopCapture produced no bundle', data: { lastStatus: finalStatus } });
    return;
  }
  const project: CursorFlowProject = normalizeProject(bundle.project);
  const data = {
    bundleDir: bundle.dir,
    projectFile: withSep(bundle.dir, 'project.json'),
    screenPath: bundle.assetPaths.screen || null,
    systemPath: bundle.assetPaths.system || null,
    micPath: bundle.assetPaths.mic || null,
    webcamPath: bundle.assetPaths.webcam || null,
    missing: bundle.missing,
    telemetryCount: project.telemetry?.length ?? 0,
    liveTelemetryEvents,
    telemetryHelper: Boolean(finalStatus?.telemetryHelper),
    system: Boolean(finalStatus?.system),
    mic: Boolean(finalStatus?.mic),
    webcam: Boolean(finalStatus?.webcam),
    width: project.source.width,
    height: project.source.height,
    duration: project.source.duration,
    fps: project.source.fps,
    requestedMs: ms,
    requestedMode: mode,
    platform: info.platform,
  };
  log('capture smoke bundle:', JSON.stringify(data));
  const ok = Boolean(data.screenPath) && data.missing.length === 0 && (data.telemetryCount > 0 || !isWin) && data.telemetryHelper === isWin;
  complete({
    ok, kind: 'capture',
    message: ok ? undefined : `Capture verification failed (screen=${Boolean(data.screenPath)}, missing=${data.missing.join(',') || 'none'}, telemetry=${data.telemetryCount})`,
    data,
  });
}
