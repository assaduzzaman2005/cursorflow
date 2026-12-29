#!/usr/bin/env node
// Packaged-artifact smoke gate. Launches the electron-builder output from release/ (win-unpacked or
// linux-unpacked) through Playwright, verifies bundled tools resolve from resources/, loads the
// Sample Demo, exports an MP4 through the real UI with the bundled FFmpeg remux, and validates the
// result with the bundled ffprobe. Fails on any missing-module/asar/preload error.
//
// Usage: npm run dist:win (or dist:linux) && node scripts/smoke_packaged.mjs [path-to-executable]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const exePath = resolve(process.argv[2] || (isWin
  ? join(ROOT, 'release', 'win-unpacked', 'CursorFlow.exe')
  : join(ROOT, 'release', 'linux-unpacked', 'cursorflow')));

function fail(message) {
  console.error(`\n[packaged] FAIL — ${message}`);
  process.exit(1);
}
function assert(cond, message) { if (!cond) throw new Error(message); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!existsSync(exePath)) fail(`packaged executable not found at ${exePath}. Run \`npm run dist:win\` (or dist:linux) first.`);

const resourcesDir = isWin ? join(dirname(exePath), 'resources') : join(dirname(exePath), 'resources');
const layout = isWin
  ? {
      asar: join(resourcesDir, 'app.asar'),
      ffmpeg: join(resourcesDir, 'bin', 'ffmpeg.exe'),
      ffprobe: join(resourcesDir, 'bin', 'ffprobe.exe'),
      telemetry: join(resourcesDir, 'native', 'CursorTelemetry.exe'),
    }
  : {
      asar: join(resourcesDir, 'app.asar'),
      ffmpeg: join(resourcesDir, 'bin', 'ffmpeg'),
      ffprobe: join(resourcesDir, 'bin', 'ffprobe'),
      telemetry: null,
    };

const missing = Object.entries(layout).filter(([, p]) => p && !existsSync(p)).map(([k, p]) => `${k}: ${p}`);
assert(missing.length === 0, `packaged layout incomplete:\n  ${missing.join('\n  ')}`);
console.log('[packaged] executable:', exePath);
console.log('[packaged] resources :', Object.entries(layout).map(([k, p]) => `${k}=${p ? statSync(p).size : 'n/a'}B`).join('  '));

// ── app.asar must contain only the bundled app (no node_modules; Vite/esbuild bundle everything) ──
{
  const buf = readFileSync(layout.asar);
  const headerPickleSize = buf.readUInt32LE(4);
  const headerPickle = buf.subarray(8, 8 + headerPickleSize);
  const jsonLength = headerPickle.readUInt32LE(4);
  const header = JSON.parse(headerPickle.subarray(8, 8 + jsonLength).toString('utf8'));
  const top = Object.keys(header.files || {});
  assert(!top.includes('node_modules'), `app.asar unexpectedly bundles node_modules (${top.join(', ')})`);
  assert(top.includes('dist') && top.includes('dist-electron') && top.includes('package.json'), `app.asar is missing app files (${top.join(', ')})`);
  assert(statSync(layout.asar).size < 8 * 1024 * 1024, `app.asar is unexpectedly large (${statSync(layout.asar).size} B)`);
  console.log(`[packaged] app.asar entries: ${top.sort().join(', ')} (${statSync(layout.asar).size} B)`);
}

// ── Bundled telemetry helper self-test (Windows) ─────────────────────────────
if (layout.telemetry) {
  const r = spawnSync(layout.telemetry, ['--self-test'], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert(r.status === 0, `bundled CursorTelemetry.exe --self-test failed (exit ${r.status}): ${(r.stderr || '').slice(0, 300)}`);
  const lines = String(r.stdout || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => JSON.parse(l));
  assert(lines.length >= 5 && lines.every((e) => typeof e.t === 'number' && typeof e.e === 'string'), 'bundled telemetry self-test emitted invalid JSONL');
  console.log(`[packaged] bundled CursorTelemetry.exe --self-test: ${lines.length} valid JSONL events`);
}

// ── Launch the packaged app in an isolated data root ─────────────────────────
const workRoot = mkdtempSync(join(tmpdir(), 'cf-packaged-'));
const dataDir = join(workRoot, 'data');
const userData = join(workRoot, 'userData');
mkdirSync(dataDir, { recursive: true });
const logs = [];
const errors = [];
let app = null;

try {
  app = await electron.launch({
    executablePath: exePath,
    args: [],
    cwd: dirname(exePath),
    timeout: 90_000,
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: '',
      ELECTRON_ENABLE_LOGGING: '0',
      CURSORFLOW_USER_DATA_DIR: userData,
      CURSORFLOW_DATA_DIR: dataDir,
      CURSORFLOW_QSV_FAULT: '',
    },
  });
  const proc = app.process();
  proc.stdout?.on('data', (c) => logs.push(String(c)));
  proc.stderr?.on('data', (c) => logs.push(String(c)));

  const page = await app.firstWindow();
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  await page.waitForLoadState('domcontentloaded');
  await page.getByRole('button', { name: 'Load Sample Project' }).waitFor({ state: 'visible', timeout: 30_000 });
  await page.setViewportSize({ width: 1280, height: 720 });
  console.log('[packaged] launched — landing screen rendered (no missing-module or preload errors so far)');

  // Bundled binary resolution reported by main.
  const info = await page.evaluate(() => window.cursorflow.appInfo());
  assert(info.appPath.toLowerCase().includes('app.asar'), `app should run from app.asar, got ${info.appPath}`);
  assert(info.ffmpegAvailable === true, `ffmpeg not available at ${info.ffmpegPath}`);
  const samePath = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase();
  assert(samePath(info.ffmpegPath, layout.ffmpeg), `ffmpegPath should resolve to bundled resources copy; got ${info.ffmpegPath}`);
  assert(samePath(info.ffprobePath, layout.ffprobe), `ffprobePath should resolve to bundled resources copy; got ${info.ffprobePath}`);
  if (layout.telemetry) {
    assert(info.telemetryAvailable === true, `telemetry helper not available at ${info.telemetryPath}`);
    assert(samePath(info.telemetryPath, layout.telemetry), `telemetryPath should resolve to bundled resources copy; got ${info.telemetryPath}`);
  }
  console.log(`[packaged] appInfo: version ${info.version}, electron ${info.electron}, ffmpeg ${info.ffmpegPath}, encoder ${info.encoder.encoder}`);

  // Load the sample project and confirm the WebGL canvas is actually rendering.
  await page.getByRole('button', { name: 'Load Sample Project' }).click();
  await page.getByTestId('preview-canvas').waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForFunction(() => !document.querySelector('[data-testid="busy-pill"]'), null, { timeout: 120_000 });
  await page.getByLabel('Project name').waitFor({ state: 'visible', timeout: 10_000 });
  assert((await page.getByLabel('Project name').inputValue()) === 'Sample Demo', 'sample project did not open');
  const stats = await page.evaluate(async () => {
    const canvas = document.querySelector('[data-testid="preview-canvas"]');
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    return await new Promise((res, rej) => requestAnimationFrame(() => {
      try {
        const off = document.createElement('canvas');
        off.width = 96; off.height = 54;
        const g = off.getContext('2d', { willReadFrequently: true });
        g.drawImage(canvas, 0, 0, 96, 54);
        const d = g.getImageData(0, 0, 96, 54).data;
        let sum = 0; let sumSq = 0; const n = 96 * 54;
        for (let i = 0; i < n; i++) {
          const lum = 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2];
          sum += lum; sumSq += lum * lum;
        }
        const mean = sum / n;
        res({ mean, variance: sumSq / n - mean * mean, width: canvas.width, height: canvas.height });
      } catch (e) { rej(e); }
    }));
  });
  assert(stats.width === 1280 && stats.height === 720, `unexpected preview canvas size ${stats.width}×${stats.height}`);
  assert(stats.mean > 2 && stats.variance > 15, `preview looks blank (mean ${stats.mean.toFixed(1)}, variance ${stats.variance.toFixed(1)})`);
  console.log(`[packaged] Sample Demo preview: canvas ${stats.width}×${stats.height}, mean ${stats.mean.toFixed(1)}, variance ${stats.variance.toFixed(1)}`);

  // Real export through the UI using the bundled FFmpeg for the audio remux.
  await page.getByTestId('topbar').getByRole('button', { name: 'Export', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export project' });
  await dialog.waitFor({ state: 'visible' });
  await dialog.locator('button[aria-pressed]').filter({ hasText: /^720p/ }).click();
  await dialog.getByRole('radiogroup', { name: 'Export frame rate' }).getByRole('radio', { name: '30 fps', exact: true }).click();
  await dialog.getByRole('button', { name: 'Export MP4', exact: true }).click();
  await dialog.getByText('Your video is ready').waitFor({ state: 'visible', timeout: 180_000 });
  const savedPath = (await page.getByTestId('export-saved-path').innerText()).trim();
  const encoderText = await dialog.locator('div.grid-cols-4 > div').filter({ hasText: 'Encoder' }).innerText();
  assert(savedPath.toLowerCase().endsWith('.mp4') && existsSync(savedPath), `exported file missing: ${savedPath}`);
  assert(savedPath.startsWith(dataDir), `export was written outside the isolated data root: ${savedPath}`);
  assert(statSync(savedPath).size > 50_000, 'exported file is suspiciously small');
  assert(/h264_webcodecs|libx264/.test(encoderText), `unexpected encoder reported: ${encoderText}`);
  console.log(`[packaged] UI MP4 export: ${savedPath} (${(statSync(savedPath).size / 1024).toFixed(0)} KB, ${encoderText.replace(/\s+/g, ' ').trim()})`);

  // Validate the exported MP4 with the bundled ffprobe.
  const probe = spawnSync(layout.ffprobe, [
    '-v', 'error', '-count_frames',
    '-show_entries', 'stream=codec_type,codec_name,width,height,pix_fmt,nb_read_frames,sample_rate:format=duration',
    '-of', 'json', savedPath,
  ], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  assert(probe.status === 0, `bundled ffprobe failed: ${(probe.stderr || '').slice(0, 300)}`);
  const parsed = JSON.parse(probe.stdout);
  const video = parsed.streams.find((s) => s.codec_type === 'video');
  const audio = parsed.streams.find((s) => s.codec_type === 'audio');
  const duration = Number(parsed.format.duration);
  assert(video && video.codec_name === 'h264' && Number(video.width) === 1280 && Number(video.height) === 720, `unexpected video stream ${JSON.stringify(video)}`);
  assert(video.pix_fmt === 'yuv420p' && Number(video.nb_read_frames) >= 175, `unexpected video frames/pix_fmt ${JSON.stringify(video)}`);
  assert(audio && audio.codec_name === 'aac' && Number(audio.sample_rate) === 48000, `unexpected audio stream ${JSON.stringify(audio)}`);
  assert(duration >= 5.8 && duration <= 6.3, `unexpected duration ${duration}`);
  console.log(`[packaged] bundled ffprobe: h264 ${video.width}×${video.height} ${video.pix_fmt} ${video.nb_read_frames} frames, aac ${audio.sample_rate} Hz, ${duration.toFixed(3)} s`);

  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  await sleep(300);

  // Surface any main-process module/asar errors captured from stdout/stderr.
  const combinedLogs = logs.join('');
  const fatalPattern = /Cannot find module|ERR_MODULE_NOT_FOUND|Unable to load preload script|Error: Cannot find|Failed to load app\.asar|ENOENT[^\n]*app\.asar/i;
  const logHit = fatalPattern.exec(combinedLogs);
  assert(!logHit, `main process logged a module/asar error: ${logHit?.[0]}\n${combinedLogs.slice(-1200)}`);
  assert(errors.length === 0, `renderer errors:\n${errors.join('\n')}`);

  console.log('[packaged] PASS — packaged app launched from release/, resolved bundled binaries, rendered preview, exported valid MP4, zero module/asar/preload errors');
} catch (err) {
  console.error(`\n[packaged] FAIL — ${err?.stack || err}`);
  if (errors.length) console.error(`[packaged] renderer errors:\n${errors.join('\n')}`);
  if (logs.length) console.error(`[packaged] process log tail:\n${logs.join('').slice(-2500)}`);
  process.exitCode = 1;
} finally {
  try { await app?.close(); } catch { /* ignore */ }
  await sleep(300);
  try { rmSync(workRoot, { recursive: true, force: true }); } catch { /* ignore */ }
}
