#!/usr/bin/env node
// CursorFlow Phase 3 — fault-injection & resilience gate (`npm run test:faults`).
//
// Covers four production failure modes against the real Electron app:
//   1. QSV hardware failure → automatic single retry with libx264 → ffprobe-valid MP4.
//      (CURSORFLOW_QSV_FAULT=1 makes the WebCodecs/QSV path fail after the encoder probe.)
//   2. Cancel mid-export at ~30% on both the x264/FFmpeg path and the WebCodecs fast path:
//      the ffmpeg.exe child is killed, no CursorTelemetry.exe/ffmpeg.exe orphans survive
//      (tasklist on Windows), and no partial output or cursorflow-* temp files remain.
//   3. Corrupt & edge-case projects: corrupt project.json, folder without project.json,
//      missing/empty telemetry (0 clicks), missing audio tracks, missing screen media.
//   4. React ErrorBoundary: a renderer crash is caught with a recoverable fallback UI.
//
// All Electron sessions use isolated userData/data directories and clean up after themselves.
import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { _electron as electron, expect as baseExpect } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const electronPath = require('electron');
const isWin = process.platform === 'win32';
const ffprobe = join(ROOT, 'bin', isWin ? 'ffprobe.exe' : 'ffprobe');
const expect = baseExpect.configure({ timeout: 15_000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

if (!existsSync(join(ROOT, 'dist', 'index.html')) || !existsSync(join(ROOT, 'dist-electron', 'main.cjs'))) {
  console.error('[faults] Build artifacts missing. Run `npm run build` first.');
  process.exit(1);
}
if (!existsSync(ffprobe)) {
  console.error(`[faults] ffprobe not found at ${ffprobe}. Run \`npm run ensure:ffmpeg\`.`);
  process.exit(1);
}

const workRoot = mkdtempSync(join(tmpdir(), 'cf-faults-'));
const results = [];
const startedAll = Date.now();

// ───────────────────────────── generic helpers ─────────────────────────────

async function waitFor(fn, { timeout = 15_000, interval = 100, label = 'condition' } = {}) {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastErr = err;
    }
    await sleep(interval);
  }
  throw new Error(`Timed out after ${timeout} ms waiting for ${label}${lastErr ? ` (last error: ${lastErr.message})` : ''}`);
}

async function runStep(name, fn) {
  const started = Date.now();
  console.log(`\n[faults] ── ${name}`);
  try {
    const detail = await fn();
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    results.push({ name, ok: true, detail });
    console.log(`[faults] PASS (${secs} s)${detail ? ` — ${detail}` : ''}`);
    return true;
  } catch (err) {
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    results.push({ name, ok: false, error: err, detail: '' });
    console.error(`[faults] FAIL (${secs} s): ${err?.stack || err}`);
    return false;
  }
}

// ───────────────────────────── process inspection ─────────────────────────────

/** Returns the PIDs currently running for an image name (e.g. "ffmpeg.exe" / "CursorTelemetry.exe"). */
function listPids(image) {
  const wanted = image.replace(/\.exe$/i, '').toLowerCase();
  const pids = new Set();
  if (isWin) {
    const r = spawnSync('tasklist', ['/FI', `IMAGENAME eq ${image}`, '/FO', 'CSV', '/NH'], {
      encoding: 'utf8', windowsHide: true, timeout: 10_000,
    });
    for (const line of String(r.stdout || '').split(/\r?\n/)) {
      const m = /^"([^"]+)","(\d+)"/.exec(line.trim());
      if (m && m[1].replace(/\.exe$/i, '').toLowerCase() === wanted) pids.add(Number(m[2]));
    }
    return pids;
  }
  const r = spawnSync('ps', ['-eo', 'pid=,comm='], { encoding: 'utf8', timeout: 10_000 });
  for (const line of String(r.stdout || '').split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\S+)\s*$/.exec(line);
    if (m && m[2].replace(/\.exe$/i, '').toLowerCase() === wanted) pids.add(Number(m[1]));
  }
  return pids;
}
function snapshotProcs() {
  return { ffmpeg: listPids('ffmpeg.exe'), telemetry: listPids('CursorTelemetry.exe') };
}
function newPids(image, baseline) {
  return [...listPids(image)].filter((pid) => !baseline.has(pid));
}

const CF_TEMP_RE = /^cursorflow-(wc|src|gif|telemetry)-/;
function listCursorflowTemp() {
  try {
    return readdirSync(tmpdir()).filter((name) => CF_TEMP_RE.test(name));
  } catch {
    return [];
  }
}
function diffTemp(baselineSet) {
  return listCursorflowTemp().filter((name) => !baselineSet.has(name));
}

// ───────────────────────────── ffprobe validation ─────────────────────────────

function ffprobeInfo(file) {
  const r = spawnSync(ffprobe, [
    '-v', 'error', '-count_frames',
    '-show_entries', 'stream=index,codec_type,codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,nb_read_frames,sample_rate,channels:format=duration,size,format_name',
    '-of', 'json', file,
  ], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  assert(r.status === 0, `ffprobe failed for ${file}: ${(r.stderr || r.stdout || '').slice(0, 400)}`);
  return JSON.parse(r.stdout);
}

function validateMp4(file, { width, height, fps, duration = 6 }) {
  assert(existsSync(file), `missing export file ${file}`);
  const size = statSync(file).size;
  assert(size > 30_000, `export is suspiciously small (${size} bytes)`);
  const info = ffprobeInfo(file);
  const streams = info.streams || [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');
  const format = info.format || {};
  const problems = [];
  if (!video) problems.push('no video stream');
  else {
    if (video.codec_name !== 'h264') problems.push(`video codec ${video.codec_name}, expected h264`);
    if (Number(video.width) !== width || Number(video.height) !== height) problems.push(`dimensions ${video.width}×${video.height}, expected ${width}×${height}`);
    if (video.pix_fmt !== 'yuv420p') problems.push(`pix_fmt ${video.pix_fmt}, expected yuv420p`);
    const expectedFrames = Math.round(duration * fps);
    const frames = Number(video.nb_read_frames);
    if (!(frames >= expectedFrames - 4 && frames <= expectedFrames + 4)) problems.push(`frame count ${frames}, expected ~${expectedFrames}`);
  }
  const dur = Number(format.duration);
  if (!(dur >= duration - 0.2 && dur <= duration + 0.3)) problems.push(`duration ${dur}, expected ~${duration} s`);
  if (!audio) problems.push('no audio stream');
  else {
    if (audio.codec_name !== 'aac') problems.push(`audio codec ${audio.codec_name}, expected aac`);
    if (Number(audio.sample_rate) !== 48000) problems.push(`audio sample rate ${audio.sample_rate}, expected 48000`);
  }
  assert(problems.length === 0, `ffprobe validation failed: ${problems.join('; ')}`);
  return {
    size,
    duration: dur,
    video: { codec: video.codec_name, width: Number(video.width), height: Number(video.height), pix_fmt: video.pix_fmt, frames: Number(video.nb_read_frames) },
    audio: audio ? { codec: audio.codec_name, sample_rate: Number(audio.sample_rate) } : null,
  };
}

// ───────────────────────────── Step 1: QSV fault → x264 retry ─────────────────────────────

function runQsvRetrySmoke() {
  return new Promise((resolvePromise, rejectPromise) => {
    const stepDir = join(workRoot, 'qsv');
    mkdirSync(stepDir, { recursive: true });
    const outFile = join(stepDir, 'qsv-fault-retry.mp4');
    const userData = join(stepDir, 'userData');
    const env = {
      ...process.env,
      VITE_DEV_SERVER_URL: '',
      ELECTRON_ENABLE_LOGGING: '0',
      CURSORFLOW_USER_DATA_DIR: userData,
      CURSORFLOW_DATA_DIR: join(stepDir, 'data'),
      CURSORFLOW_QSV_FAULT: '1',
      CURSORFLOW_SMOKE_OUT: outFile,
      CURSORFLOW_SMOKE_FPS: '30',
      CURSORFLOW_SMOKE_WIDTH: '1280',
      CURSORFLOW_SMOKE_HEIGHT: '720',
      CURSORFLOW_SMOKE_ENCODER: 'auto',
    };
    console.log('[faults] QSV smoke: launching Electron --smoke-export with CURSORFLOW_QSV_FAULT=1 (1280×720 @ 30 fps)');
    const child = spawn(electronPath, ['.', '--smoke-export'], {
      cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    const logs = [];
    let result = null;
    let buf = '';
    let stderr = '';
    let settled = false;
    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (/^\[(smoke|export|encoder|renderer:error)\]|retry|fault|libx264|QSV/i.test(trimmed)) {
        logs.push(trimmed);
        console.log(`  ${trimmed.slice(0, 260)}`);
      } else if (/\b(error|failed)\b/i.test(trimmed)) {
        logs.push(trimmed);
      }
      const m = /\[smoke\] RESULT (\{.*\})\s*$/.exec(trimmed);
      if (m) {
        try { result = JSON.parse(m[1]); } catch (err) { console.error('[faults] could not parse smoke RESULT', err); }
      }
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        handleLine(buf.slice(0, idx));
        buf = buf.slice(idx + 1);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-8000); });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch { /* ignore */ }
      rejectPromise(new Error(`QSV retry smoke timed out after 240 s\n${stderr.slice(-1500)}`));
    }, 240_000);
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (buf.trim()) handleLine(buf);
      resolvePromise({ code, result, logs, outFile, userData, stderr });
    });
  });
}

// ───────────────────────────── Electron UI session helpers ─────────────────────────────

async function launchEditor(ctx) {
  ctx.tmpRoot = mkdtempSync(join(workRoot, 'ui-'));
  ctx.dataDir = join(ctx.tmpRoot, 'data');
  ctx.userData = join(ctx.tmpRoot, 'userData');
  mkdirSync(ctx.dataDir, { recursive: true });
  ctx.consoleErrors = [];
  ctx.pageErrors = [];
  ctx.stderr = '';
  ctx.app = await electron.launch({
    args: ['.'],
    cwd: ROOT,
    timeout: 60_000,
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: '',
      ELECTRON_ENABLE_LOGGING: '0',
      CURSORFLOW_USER_DATA_DIR: ctx.userData,
      CURSORFLOW_DATA_DIR: ctx.dataDir,
      CURSORFLOW_QSV_FAULT: '',
    },
  });
  ctx.app.process().stderr?.on('data', (chunk) => { ctx.stderr = (ctx.stderr + String(chunk)).slice(-12_000); });
  const page = await ctx.app.firstWindow();
  ctx.page = page;
  page.on('pageerror', (err) => ctx.pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') ctx.consoleErrors.push(msg.text());
  });
  await page.waitForLoadState('domcontentloaded');
  await expect(page.getByRole('button', { name: 'Load Sample Project' })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect.poll(() => page.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual([1280, 720]);
}

async function loadSampleAndSave(ctx) {
  const page = ctx.page;
  await page.getByRole('button', { name: 'Load Sample Project' }).click();
  await expect(page.getByTestId('busy-pill')).toBeVisible();
  await expect(page.getByTestId('busy-pill')).toHaveCount(0, { timeout: 120_000 });
  await expect(page.getByTestId('preview-canvas')).toBeVisible();
  await expect(page.getByLabel('Project name')).toHaveValue('Sample Demo');
  await expect.poll(async () => page.getByTestId('preview-canvas').evaluate((c) => [c.width, c.height])).toEqual([1280, 720]);
  ctx.sampleDir = join(ctx.dataDir, 'Projects', 'Sample Demo.cflow');
  await expect.poll(() => existsSync(join(ctx.sampleDir, 'project.json'))).toBe(true);
  // Persist once through the Project menu so the saved project.json is the fixture source.
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Project menu' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem').filter({ hasText: /Save/ }).first().click();
  await expect(page.getByRole('status').filter({ hasText: 'Project saved' })).toBeVisible();
  await expect.poll(() => existsSync(join(ctx.sampleDir, 'screen.webm'))).toBe(true);
  await page.waitForTimeout(300);
}

async function openExportDialog(page) {
  await page.getByTestId('topbar').getByRole('button', { name: 'Export', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export project' });
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('export-output-path')).toContainText(/\.mp4$/);
  return dialog;
}

async function waitForProgress(dialog, minPct, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let seen = 0;
  while (Date.now() < deadline) {
    const text = await dialog.innerText().catch(() => '');
    if (/Your video is ready/.test(text)) throw new Error('export finished before it could be cancelled');
    const m = /(\d{1,3})%/.exec(text);
    if (m) {
      seen = Number(m[1]);
      if (seen >= minPct && seen < 100) return seen;
    }
    await sleep(60);
  }
  throw new Error(`timed out after ${timeoutMs} ms waiting for export progress ≥ ${minPct}% (last seen ${seen}%)`);
}

async function closeExportDialog(page) {
  const dialog = page.getByRole('dialog', { name: 'Export project' });
  if ((await dialog.count()) === 0) return;
  await page.keyboard.press('Escape');
  await sleep(200);
  if ((await dialog.count()) > 0) {
    const footerCancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
    if (await footerCancel.count()) await footerCancel.click().catch(() => {});
  }
  await expect(dialog).toHaveCount(0, { timeout: 5000 });
}

async function cancelMidExport(ctx, { encoderLabel, minPct, timeoutMs, expectFfmpeg }) {
  const page = ctx.page;
  const dialog = await openExportDialog(page);
  if (encoderLabel) {
    const radio = dialog.getByRole('radiogroup', { name: 'Video encoder' }).getByRole('radio', { name: encoderLabel, exact: true });
    await radio.click();
    await expect(radio).toHaveAttribute('aria-checked', 'true');
  }
  const outputPath = (await page.getByTestId('export-output-path').innerText()).trim();
  assert(outputPath.toLowerCase().endsWith('.mp4'), `unexpected output path: ${outputPath}`);
  assert(outputPath.startsWith(ctx.dataDir), `output path must live under the isolated data dir: ${outputPath}`);
  const baseline = snapshotProcs();
  const baseTemp = new Set(listCursorflowTemp());

  let pct = 0;
  let ffmpegPids = [];
  let cleanupOk = false;
  try {
    await dialog.getByRole('button', { name: 'Export MP4', exact: true }).click();
    await expect(dialog.getByText(/Exporting MP4 · 1920×1080 @ 60 fps/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Cancel export/ })).toBeVisible();

    pct = await waitForProgress(dialog, minPct, timeoutMs);
    if (expectFfmpeg) {
      ffmpegPids = await waitFor(() => {
        const p = newPids('ffmpeg.exe', baseline.ffmpeg);
        return p.length ? p : null;
      }, { timeout: 5000, label: 'ffmpeg.exe encoder child to be running' });
      console.log(`[faults] cancelling at ${pct}% while ffmpeg.exe pid ${ffmpegPids.join(',')} is active`);
    } else {
      ffmpegPids = newPids('ffmpeg.exe', baseline.ffmpeg);
      console.log(`[faults] cancelling at ${pct}% (no ffmpeg child expected mid-encode; found ${ffmpegPids.length})`);
    }
    assert(pct >= minPct && pct < 100, `cancel target ${pct}% not reached cleanly`);

    await dialog.getByRole('button', { name: 'Cancel export' }).click();
    await expect(dialog.getByText('Export did not complete')).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByText('Export cancelled. No output file was kept.')).toBeVisible();

    // Async cleanup (taskkill /T /F, unlink of partial output and temp files) must settle quickly.
    const pending = { processes: [], temp: [], output: true };
    await waitFor(() => {
      pending.processes = [...newPids('ffmpeg.exe', baseline.ffmpeg), ...newPids('CursorTelemetry.exe', baseline.telemetry)];
      pending.temp = diffTemp(baseTemp);
      pending.output = existsSync(outputPath);
      return pending.processes.length === 0 && pending.temp.length === 0 && !pending.output;
    }, { timeout: 12_000, interval: 150, label: 'cancel cleanup' }).catch(() => { cleanupOk = false; });
    cleanupOk = pending.processes.length === 0 && pending.temp.length === 0 && !pending.output;
    assert(pending.processes.length === 0, `orphan processes after cancel: ${pending.processes.join(', ')}`);
    assert(pending.temp.length === 0, `leftover cursorflow temp files after cancel: ${pending.temp.join(', ')}`);
    assert(!existsSync(outputPath), `partial output file was left behind: ${outputPath}`);
    const exportsLeft = existsSync(dirname(outputPath)) ? readdirSync(dirname(outputPath)).filter((f) => f.endsWith('.mp4')) : [];
    assert(exportsLeft.length === 0, `cancelled export left files in Exports: ${exportsLeft.join(', ')}`);
    // Re-check with a short grace period: nothing may respawn after the UI settled.
    await sleep(600);
    assert(newPids('ffmpeg.exe', baseline.ffmpeg).length === 0, 'ffmpeg.exe respawned after cancel');
    assert(newPids('CursorTelemetry.exe', baseline.telemetry).length === 0, 'CursorTelemetry.exe orphan detected after cancel');
    return `cancelled at ${pct}%${ffmpegPids.length ? ` (killed ffmpeg.exe pid ${ffmpegPids.join(',')})` : ''}; 0 new ffmpeg/CursorTelemetry processes; 0 temp files; no partial output`;
  } finally {
    if (!cleanupOk && existsSync(outputPath)) {
      try { rmSync(outputPath, { force: true }); } catch { /* ignore */ }
    }
    await closeExportDialog(page).catch(() => {});
  }
}

// ───────────────────────────── Canvas sampling for edge-case projects ─────────────────────────────

async function sampleCanvas(page) {
  return await page.evaluate(async () => {
    const canvas = document.querySelector('[data-testid="preview-canvas"]');
    if (!canvas) throw new Error('preview canvas missing');
    // Sample inside a rAF callback queued after the app's render tick (preserveDrawingBuffer is false).
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    return await new Promise((resolvePromise, rejectPromise) => {
      requestAnimationFrame(() => {
        try {
          const off = document.createElement('canvas');
          off.width = 96; off.height = 54;
          const g = off.getContext('2d', { willReadFrequently: true });
          if (!g) throw new Error('2d context unavailable');
          g.drawImage(canvas, 0, 0, 96, 54);
          const d = g.getImageData(0, 0, 96, 54).data;
          let sum = 0; let sumSq = 0; let hash = 2166136261 >>> 0; let maxLum = 0;
          const n = 96 * 54;
          for (let i = 0; i < n; i++) {
            const r = d[i * 4]; const gg = d[i * 4 + 1]; const b = d[i * 4 + 2];
            const lum = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
            sum += lum; sumSq += lum * lum; if (lum > maxLum) maxLum = lum;
            hash ^= r; hash = Math.imul(hash, 16777619);
            hash ^= gg; hash = Math.imul(hash, 16777619);
            hash ^= b; hash = Math.imul(hash, 16777619);
          }
          const mean = sum / n;
          resolvePromise({ canvasW: canvas.width, canvasH: canvas.height, mean, variance: sumSq / n - mean * mean, maxLum, hash: hash >>> 0 });
        } catch (err) { rejectPromise(err); }
      });
    });
  });
}

async function expectRenderingCanvas(page, label) {
  await expect.poll(async () => page.getByTestId('preview-canvas').evaluate((c) => [c.width, c.height]), { timeout: 10_000 }).toEqual([1280, 720]);
  await sleep(350);
  let stats = null;
  await waitFor(async () => {
    stats = await sampleCanvas(page);
    return stats.mean > 2 && stats.variance > 15;
  }, { timeout: 10_000, interval: 150, label: `${label}: non-blank preview canvas` }).catch(() => {});
  assert(stats && stats.mean > 2 && stats.variance > 15, `${label}: preview canvas looks blank (mean=${stats?.mean?.toFixed(1)}, variance=${stats?.variance?.toFixed(1)})`);
  return stats;
}

async function openTab(page, name) {
  const tab = page.getByTestId('inspector').getByRole('button', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-pressed', 'true');
}

async function openRecent(page, dir) {
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Project menu' });
  await expect(menu).toBeVisible();
  await menu.getByTitle(`Open ${dir}`, { exact: true }).click();
  await expect(menu).toHaveCount(0);
}

async function clockSeconds(page) {
  const text = (await page.getByTestId('timeline-current-time').innerText()).trim();
  const m = /^(\d+):(\d+)\.(\d+)$/.exec(text);
  if (!m) throw new Error(`unexpected clock text "${text}"`);
  return Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 100;
}

// ───────────────────────────── Fixture builders ─────────────────────────────

function buildEdgeCaseFixtures(ctx) {
  const sampleDir = ctx.sampleDir;
  const projectsDir = join(ctx.dataDir, 'Projects');
  const base = JSON.parse(readFileSync(join(sampleDir, 'project.json'), 'utf8'));
  const fixtures = {};

  const writeFixture = (key, name, mutate, copyAssets, rawProject) => {
    const dir = join(projectsDir, `${name}.cflow`);
    mkdirSync(dir, { recursive: true });
    for (const asset of copyAssets) copyFileSync(join(sampleDir, asset), join(dir, asset));
    if (rawProject !== undefined) {
      writeFileSync(join(dir, 'project.json'), rawProject, 'utf8');
    } else {
      const project = structuredClone(base);
      project.name = name;
      mutate(project);
      writeFileSync(join(dir, 'project.json'), JSON.stringify(project, null, 2), 'utf8');
    }
    fixtures[key] = dir;
    return dir;
  };

  // A: telemetry key missing entirely, no clicks, no zooms, no audio assets.
  writeFixture('missingTelemetry', 'Edge Missing Telemetry', (p) => {
    delete p.telemetry;
    p.zooms = [];
    p.assets = { screen: 'screen.webm' };
  }, ['screen.webm']);

  // B: empty telemetry array, system audio present, mic track referenced but missing on disk.
  writeFixture('emptyTelemetry', 'Edge Empty Telemetry', (p) => {
    p.telemetry = [];
    p.zooms = [];
    p.assets = { screen: 'screen.webm', system: 'system.wav', mic: 'mic.wav' };
  }, ['screen.webm', 'system.wav']);

  // C: screen media referenced but missing; everything else valid.
  writeFixture('missingScreen', 'Edge Missing Screen', (p) => {
    delete p.telemetry;
    p.zooms = [];
    p.assets = { screen: 'missing.webm' };
  }, []);

  // D: corrupt project.json (truncated JSON).
  writeFixture('corrupt', 'Broken JSON', () => {}, [], '{ "name": "Broken JSON", "clips": [ ');

  // E: folder without project.json.
  const emptyDir = join(projectsDir, 'Not A Project.cflow');
  mkdirSync(emptyDir, { recursive: true });
  fixtures.emptyFolder = emptyDir;

  fixtures.sample = sampleDir;
  ctx.fixtures = fixtures;
  return fixtures;
}

// ───────────────────────────── main ─────────────────────────────

async function main() {
  console.log('[faults] CursorFlow fault-injection gate starting');
  const globalBaseline = snapshotProcs();

  // 1. QSV failure → automatic x264 retry.
  await runStep('QSV encoder failure → automatic libx264 retry produces ffprobe-valid MP4', async () => {
    const resume = await runQsvRetrySmoke();
    assert(resume.result, `no [smoke] RESULT emitted (exit ${resume.code})\n${resume.stderr.slice(-1200)}`);
    assert(resume.code === 0, `Electron exited with code ${resume.code}`);
    assert(resume.result.ok === true, `smoke reported failure: ${resume.result.message}`);
    const data = resume.result.data || {};
    assert(data.retriedWithX264 === true, `retriedWithX264 should be true, got ${JSON.stringify(data.retriedWithX264)}`);
    assert(data.encoderUsed === 'libx264', `encoderUsed should be libx264 after retry, got ${JSON.stringify(data.encoderUsed)}`);
    assert(data.framesWritten === 180, `framesWritten should be 180, got ${data.framesWritten}`);
    const retryLog = resume.logs.find((l) => /retrying with libx264/i.test(l));
    assert(retryLog, `export log should mention the automatic retry; got:\n${resume.logs.slice(-12).join('\n')}`);
    const faultLog = resume.logs.find((l) => /CURSORFLOW_QSV_FAULT|fault injection/i.test(l));
    assert(faultLog, 'main log should record the injected QSV fault');
    const probe = validateMp4(resume.outFile, { width: 1280, height: 720, fps: 30, duration: 6 });
    // The encoder cache must now prefer libx264 so the next export skips the broken hardware path.
    const cfgFile = join(resume.userData, 'config.json');
    assert(existsSync(cfgFile), 'config.json should be written after QSV invalidation');
    const cfg = JSON.parse(readFileSync(cfgFile, 'utf8'));
    assert(cfg.encoder && cfg.encoder.qsvOk === false && cfg.encoder.encoder === 'libx264', `encoder cache not invalidated: ${JSON.stringify(cfg.encoder)}`);
    assert(/fault injection/i.test(cfg.encoder.detail || ''), 'encoder cache should carry the fault-injection reason');
    return `retried auto→libx264, 180 frames ${probe.video.width}×${probe.video.height} ${probe.video.pix_fmt}, AAC ${probe.audio?.sample_rate} Hz, ${(probe.size / 1024).toFixed(0)} KB, cache invalidated`;
  });

  // 2–6. UI session: cancel, edge-case projects, error boundary.
  const ctx = {};
  let editorReady = false;
  try {
    await launchEditor(ctx);
    editorReady = true;
  } catch (err) {
    results.push({ name: 'Launch Electron editor', ok: false, error: err, detail: '' });
    console.error(`[faults] FAIL: could not launch Electron editor: ${err?.stack || err}`);
  }

  if (editorReady) {
    let sampleReady = false;
    await runStep('Load Sample Demo and persist the bundle', async () => {
      await loadSampleAndSave(ctx);
      sampleReady = true;
      return ctx.sampleDir;
    });

    if (sampleReady) {
      await runStep('Cancel mid-export (x264/FFmpeg) at ~30%: kills ffmpeg.exe, removes partial output', async () => {
        return await cancelMidExport(ctx, { encoderLabel: 'x264', minPct: 28, timeoutMs: 90_000, expectFfmpeg: true });
      });

      await runStep('Cancel mid-export (WebCodecs fast path) at ~30%: removes temp video + partial output', async () => {
        // Let the clock click over so the default filename differs from the previous attempt.
        await sleep(1100);
        return await cancelMidExport(ctx, { encoderLabel: null, minPct: 27, timeoutMs: 45_000, expectFfmpeg: false });
      });

      await runStep('Prepare corrupt & edge-case project fixtures and seed recent folders', async () => {
        const fixtures = buildEdgeCaseFixtures(ctx);
        const recents = [
          fixtures.missingTelemetry, fixtures.emptyTelemetry, fixtures.missingScreen,
          fixtures.corrupt, fixtures.emptyFolder, fixtures.sample,
        ];
        await ctx.page.evaluate((dirs) => localStorage.setItem('cursorflow.recentProjects', JSON.stringify(dirs)), recents);
        await ctx.page.reload();
        await expect(ctx.page.getByRole('button', { name: 'Load Sample Project' })).toBeVisible();
        ctx.pageErrors.length = 0;
        ctx.consoleErrors.length = 0;
        // Sanity: all six recent folders are listed in the Project menu.
        await ctx.page.getByRole('button', { name: 'Project', exact: true }).click();
        const menu = ctx.page.getByRole('menu', { name: 'Project menu' });
        await expect(menu).toBeVisible();
        // 4 actions + 5 recents: the currently open Sample Demo folder is hidden from the list.
        await expect(menu.getByRole('menuitem')).toHaveCount(5 + 4);
        for (const key of ['missingTelemetry', 'emptyTelemetry', 'missingScreen', 'corrupt', 'emptyFolder']) {
          await expect(menu.getByTitle(`Open ${fixtures[key]}`, { exact: true })).toBeVisible();
        }
        await ctx.page.keyboard.press('Escape');
        await expect(menu).toHaveCount(0);
        return `${Object.keys(fixtures).length} fixtures ready`;
      });

      await runStep('Edge project: missing telemetry, 0 clicks, missing audio → renders & plays without crashing', async () => {
        const { page } = ctx;
        const dir = ctx.fixtures.missingTelemetry;
        await openRecent(page, dir);
        await expect(page.getByLabel('Project name')).toHaveValue('Edge Missing Telemetry', { timeout: 20_000 });
        await expect(page.getByTestId('busy-pill')).toHaveCount(0);
        await expect(page.getByTestId('zoom-block')).toHaveCount(0);
        await expect(page.getByTestId('clip-block')).toHaveCount(1);
        await expect(page.getByRole('region', { name: 'Timeline', exact: true })).toContainText('00:06.00');
        const stats = await expectRenderingCanvas(page, 'missing telemetry');

        // Auto-zoom with zero clicks must stay a no-op.
        await page.getByTestId('topbar').getByRole('button', { name: 'Auto-zoom', exact: true }).click();
        await expect(page.getByTestId('zoom-block')).toHaveCount(0);

        // Keystrokes + Audio inspectors reflect empty telemetry / missing assets.
        await openTab(page, 'Keystrokes');
        const inspector = page.getByTestId('inspector');
        await expect(inspector.getByText('Key combos in telemetry', { exact: true }).locator('..')).toContainText('0');
        await expect(inspector.getByText('No key events yet', { exact: false })).toBeVisible();
        await openTab(page, 'Audio');
        await expect(inspector.getByText('No system audio in this project')).toBeVisible();
        await expect(inspector.getByText('No microphone audio in this project')).toBeVisible();

        // Playback transport still advances the clock and pauses.
        await expect(page.getByTestId('timeline-current-time')).toHaveText('00:00.00');
        await page.getByRole('button', { name: 'Play', exact: true }).click();
        await expect.poll(() => clockSeconds(page), { timeout: 5000 }).toBeGreaterThan(0.2);
        await page.getByRole('button', { name: 'Pause', exact: true }).click();
        const paused = await clockSeconds(page);
        await sleep(250);
        assert(Math.abs((await clockSeconds(page)) - paused) <= 0.03, 'playhead kept moving after pause');
        return `canvas mean ${stats.mean.toFixed(1)}, variance ${stats.variance.toFixed(1)}; 0 zooms, 0 key events, both audio tracks absent`;
      });

      await runStep('Edge project: empty telemetry + missing mic file → warns, keeps system audio, no crash', async () => {
        const { page } = ctx;
        const dir = ctx.fixtures.emptyTelemetry;
        await openRecent(page, dir);
        await expect(page.getByLabel('Project name')).toHaveValue('Edge Empty Telemetry', { timeout: 20_000 });
        await expect(page.getByTestId('busy-pill')).toHaveCount(0);
        await expect(page.getByRole('status').filter({ hasText: 'Opened with 1 missing asset(s): mic.wav' })).toBeVisible();
        await expect(page.getByTestId('zoom-block')).toHaveCount(0);
        await expect(page.getByTestId('clip-block')).toHaveCount(1);
        const stats = await expectRenderingCanvas(page, 'empty telemetry');

        await openTab(page, 'Audio');
        const inspector = page.getByTestId('inspector');
        await expect(inspector.getByText('system.wav', { exact: true })).toBeVisible();
        await expect(inspector.getByText('No microphone audio in this project')).toBeVisible();
        await openTab(page, 'Keystrokes');
        await expect(inspector.getByText('Key combos in telemetry', { exact: true }).locator('..')).toContainText('0');
        await page.getByTestId('topbar').getByRole('button', { name: 'Auto-zoom', exact: true }).click();
        await expect(page.getByTestId('zoom-block')).toHaveCount(0);
        return `missing-asset toast shown; system.wav kept, mic skipped; canvas mean ${stats.mean.toFixed(1)}`;
      });

      await runStep('Edge project: missing screen video → warns and renders background/placeholder', async () => {
        const { page } = ctx;
        const dir = ctx.fixtures.missingScreen;
        await openRecent(page, dir);
        await expect(page.getByLabel('Project name')).toHaveValue('Edge Missing Screen', { timeout: 20_000 });
        await expect(page.getByTestId('busy-pill')).toHaveCount(0);
        await expect(page.getByRole('status').filter({ hasText: 'Opened with 1 missing asset(s): missing.webm' })).toBeVisible();
        await expect(page.getByTestId('clip-block')).toHaveCount(1);
        await expect(page.getByTestId('zoom-block')).toHaveCount(0);
        const stats = await expectRenderingCanvas(page, 'missing screen media');
        return `preview still renders with placeholder (mean ${stats.mean.toFixed(1)}, variance ${stats.variance.toFixed(1)})`;
      });

      await runStep('Corrupt project.json and non-project folder → error toasts, open project stays intact', async () => {
        const { page } = ctx;
        await openRecent(page, ctx.fixtures.corrupt);
        await expect(page.getByRole('status').filter({ hasText: 'Could not open project' })).toBeVisible();
        await expect(page.getByTestId('busy-pill')).toHaveCount(0);
        // The previously opened project must remain loaded and interactive.
        await expect(page.getByLabel('Project name')).toHaveValue('Edge Missing Screen');
        await expect(page.getByTestId('clip-block')).toHaveCount(1);
        await expectRenderingCanvas(page, 'after corrupt project open');

        await openRecent(page, ctx.fixtures.emptyFolder);
        await expect(page.getByRole('status').filter({ hasText: 'Could not open project' })).toBeVisible();
        await expect(page.getByRole('status').filter({ hasText: 'missing project.json' })).toBeVisible();
        await expect(page.getByLabel('Project name')).toHaveValue('Edge Missing Screen');
        await expect(page.getByTestId('busy-pill')).toHaveCount(0);
        // Editor remains usable: undo/redo controls exist and the app does not crash.
        await expect(page.getByTestId('topbar').getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
        return 'corrupt JSON + missing project.json rejected with toasts; previous project untouched';
      });

      await runStep('React ErrorBoundary catches a renderer crash and Try again restores the editor', async () => {
        const { page } = ctx;
        await page.evaluate(() => {
          sessionStorage.setItem('cursorflow.test.crashOnce', '1');
          window.dispatchEvent(new Event('cursorflow:test-crash'));
        });
        const boundary = page.getByTestId('error-boundary');
        await expect(boundary).toBeVisible();
        await expect(boundary.getByRole('heading', { name: 'The editor hit an unexpected error' })).toBeVisible();
        await expect(boundary).toContainText('Injected renderer fault (fault-injection test)');
        await expect(boundary.getByRole('button', { name: 'Reload editor' })).toBeVisible();
        const tryAgain = boundary.getByRole('button', { name: 'Try again' });
        await tryAgain.click();
        await expect(boundary).toHaveCount(0);
        // Store state survived the crash: the open project is back with a live preview.
        await expect(page.getByLabel('Project name')).toHaveValue('Edge Missing Screen');
        await expect(page.getByTestId('preview-canvas')).toBeVisible();
        await expectRenderingCanvas(page, 'after ErrorBoundary recovery');
        // App is interactive again after recovery.
        await openTab(page, 'Background');
        await expect(page.getByTestId('inspector').getByRole('button', { name: 'Paper mesh background' })).toBeVisible();
        // The crash flag must be consumed so reloading does not loop.
        assert((await page.evaluate(() => sessionStorage.getItem('cursorflow.test.crashOnce'))) === null, 'crashOnce flag should be cleared');
        return 'fallback shown with error message, Try again remounted the editor with state + WebGL preview intact';
      });
    }

    // Final process check after closing the app.
    await runStep('No orphan ffmpeg.exe / CursorTelemetry.exe processes after app shutdown', async () => {
      try {
        await ctx.app.close();
      } catch { /* ignore */ }
      ctx.app = null;
      await sleep(500);
      const pending = [...newPids('ffmpeg.exe', globalBaseline.ffmpeg), ...newPids('CursorTelemetry.exe', globalBaseline.telemetry)];
      if (pending.length) {
        await waitFor(() => newPids('ffmpeg.exe', globalBaseline.ffmpeg).length === 0 && newPids('CursorTelemetry.exe', globalBaseline.telemetry).length === 0, { timeout: 5000, label: 'process tree exit' }).catch(() => {});
      }
      const left = [...newPids('ffmpeg.exe', globalBaseline.ffmpeg), ...newPids('CursorTelemetry.exe', globalBaseline.telemetry)];
      assert(left.length === 0, `orphan processes remain after shutdown: ${left.join(', ')}`);
      return 'zero new ffmpeg.exe / CursorTelemetry.exe processes';
    });

    // Renderer error hygiene (expected boundary crash logs are allowed).
    await runStep('No unexpected renderer pageerror or console.error during the session', async () => {
      const expected = /Injected renderer fault|error-boundary|The above error occurred in the <CrashProbe>|Consider adding an error boundary/i;
      assert(ctx.pageErrors.length === 0, `pageerror(s) emitted:\n${ctx.pageErrors.join('\n')}`);
      const unexpected = ctx.consoleErrors.filter((msg) => !expected.test(msg));
      assert(unexpected.length === 0, `unexpected console.error(s):\n${unexpected.join('\n')}`);
      const expectedCount = ctx.consoleErrors.length - unexpected.length;
      return `${expectedCount} expected ErrorBoundary console.error message(s) from the injected crash; 0 pageerrors; 0 unexpected console errors`;
    });
  }

  if (ctx.app) {
    try { await ctx.app.close(); } catch { /* ignore */ }
  }
  // Cleanup isolated work directories.
  try { rmSync(workRoot, { recursive: true, force: true }); } catch { /* ignore */ }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  const totalSecs = ((Date.now() - startedAll) / 1000).toFixed(1);
  console.log('\n[faults] ═══════════════════════════════════════════════════════════════');
  for (const r of results) {
    console.log(`[faults] ${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok && r.detail ? `\n           ${r.detail}` : ''}`);
    if (!r.ok) console.log(`           ${String(r.error?.message || r.error).split('\n')[0]}`);
  }
  console.log(`[faults] ${passed}/${results.length} checks passed in ${totalSecs} s`);
  if (failed.length) {
    if (ctx.stderr) console.error(`[faults] main stderr tail:\n${ctx.stderr.split(/\r?\n/).filter(Boolean).slice(-15).join('\n')}`);
    process.exit(1);
  }
  console.log('[faults] PASS — all fault-injection and resilience checks passed');
  process.exit(0);
}

main().catch((err) => {
  console.error('[faults] Unexpected fatal error:', err);
  try { rmSync(workRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(1);
});
