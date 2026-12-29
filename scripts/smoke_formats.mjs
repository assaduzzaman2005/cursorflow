#!/usr/bin/env node
// Secondary export-format smoke gate: drives the same Electron `--smoke-export` harness with
// format overrides to verify the non-default export paths end-to-end at 1280×720@30:
//   - webm : VP9 (libvpx-vp9) video + Opus (libopus) audio
//   - gif  : 2-pass palettegen → paletteuse (960 px wide, no audio)
//   - x264 : MP4 forced to the libx264 software encoder (-crf 18, +faststart)
// Usage: node scripts/smoke_formats.mjs [webm] [gif] [x264]   (default: all three)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const electronPath = require('electron');
const isWin = process.platform === 'win32';
const ffprobe = join(root, 'bin', isWin ? 'ffprobe.exe' : 'ffprobe');
const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 30;
const EXPECTED_FRAMES = 180; // 6 s demo × 30 fps
const TIMEOUT_MS = Number(process.env.CURSORFLOW_SMOKE_TIMEOUT_MS || '420000');

const CASES = {
  webm: {
    format: 'webm', encoder: 'auto', out: join(root, 'test_export.webm'), quality: 'standard',
    verify(probe, data) {
      const problems = [];
      checkVideo(problems, probe, { codec: 'vp9', width: WIDTH, height: HEIGHT, fps: FPS });
      checkAudio(problems, probe, 'opus');
      if (data.encoderUsed !== 'libvpx-vp9') problems.push(`encoderUsed=${data.encoderUsed}, expected libvpx-vp9`);
      if (data.retriedWithX264) problems.push('WebM export must never retry with x264');
      return problems;
    },
  },
  gif: {
    format: 'gif', encoder: 'auto', out: join(root, 'test_export.gif'), quality: 'standard',
    verify(probe, data) {
      const problems = [];
      // palettegen scales the 1280 px source down to the 960 px GIF cap: 960×540.
      checkVideo(problems, probe, { codec: 'gif', width: 960, height: 540, minBytes: 150_000 });
      if (data.encoderUsed !== 'gif') problems.push(`encoderUsed=${data.encoderUsed}, expected gif`);
      if (data.retriedWithX264) problems.push('GIF export must never retry with x264');
      return problems;
    },
  },
  x264: {
    format: 'mp4', encoder: 'libx264', out: join(root, 'test_export_x264.mp4'), quality: 'standard',
    verify(probe, data) {
      const problems = [];
      checkVideo(problems, probe, { codec: 'h264', width: WIDTH, height: HEIGHT, fps: FPS, pixFmt: 'yuv420p' });
      checkAudio(problems, probe, 'aac');
      if (data.encoderUsed !== 'libx264') problems.push(`encoderUsed=${data.encoderUsed}, expected libx264`);
      if (data.retriedWithX264) problems.push('Explicit libx264 export must not report a QSV retry');
      return problems;
    },
  },
};

function checkVideo(problems, probe, exp) {
  const { video, format } = probe;
  if (!video) { problems.push('no video stream'); return; }
  if (video.codec_name !== exp.codec) problems.push(`video codec ${video.codec_name}, expected ${exp.codec}`);
  if (Number(video.width) !== exp.width || Number(video.height) !== exp.height) {
    problems.push(`dimensions ${video.width}×${video.height}, expected ${exp.width}×${exp.height}`);
  }
  if (exp.pixFmt && video.pix_fmt !== exp.pixFmt) problems.push(`pix_fmt ${video.pix_fmt}, expected ${exp.pixFmt}`);
  if (exp.fps && Math.abs(probe.fps - exp.fps) > 1.0) problems.push(`fps ${probe.fps.toFixed(2)}, expected ${exp.fps}`);
  const frames = Number(video.nb_read_frames);
  if (!(frames >= EXPECTED_FRAMES - 6 && frames <= EXPECTED_FRAMES + 6)) {
    problems.push(`frame count ${frames}, expected ~${EXPECTED_FRAMES}`);
  }
  const duration = Number(format.duration);
  if (!(duration >= 5.85 && duration <= 6.4)) problems.push(`duration ${duration}, expected ~6.0 s`);
  if (exp.minBytes && Number(format.size) < exp.minBytes) problems.push(`file size ${format.size} bytes, expected ≥ ${exp.minBytes}`);
}

function checkAudio(problems, probe, codec) {
  if (!probe.audio) { problems.push(`no audio stream found (expected ${codec})`); return; }
  if (probe.audio.codec_name !== codec) problems.push(`audio codec ${probe.audio.codec_name}, expected ${codec}`);
  if (Number(probe.audio.sample_rate) !== 48000) problems.push(`audio sample rate ${probe.audio.sample_rate}, expected 48000`);
}

function probeOutput(file) {
  const res = spawnSync(ffprobe, [
    '-v', 'error', '-count_frames',
    '-show_entries', 'stream=index,codec_type,codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,nb_read_frames,sample_rate,channels:format=duration,size,format_name,bit_rate',
    '-of', 'json', file,
  ], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  if (res.status !== 0) throw new Error(`ffprobe failed: ${res.stderr || res.stdout}`);
  const info = JSON.parse(res.stdout);
  const streams = info.streams || [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');
  const parseRate = (s) => { const [a, b] = String(s || '0/1').split('/').map(Number); return b ? a / b : 0; };
  return {
    video, audio, format: info.format || {},
    fps: parseRate(video?.avg_frame_rate) || parseRate(video?.r_frame_rate),
  };
}

function runElectron(kase) {
  return new Promise((resolvePromise) => {
    const env = {
      ...process.env,
      CURSORFLOW_SMOKE_OUT: kase.out,
      CURSORFLOW_SMOKE_FPS: String(FPS),
      CURSORFLOW_SMOKE_FORMAT: kase.format,
      CURSORFLOW_SMOKE_WIDTH: String(WIDTH),
      CURSORFLOW_SMOKE_HEIGHT: String(HEIGHT),
      CURSORFLOW_SMOKE_QUALITY: kase.quality,
      CURSORFLOW_SMOKE_ENCODER: kase.encoder,
      ELECTRON_ENABLE_LOGGING: '0',
    };
    const child = spawn(electronPath, ['.', '--smoke-export'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let result = null;
    const startedAt = Date.now();
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      resolvePromise({ result, elapsedSec: (Date.now() - startedAt) / 1000, error: `timed out after ${Math.round(TIMEOUT_MS / 1000)} s` });
    }, TIMEOUT_MS);
    const handleLine = (line) => {
      const m = /\[smoke\] RESULT (\{.*\})\s*$/.exec(line);
      if (m) { try { result = JSON.parse(m[1]); } catch { /* ignore */ } }
      if (/^\[export\] (start|done|FAILED)|\[smoke\] export (done|FAILED)/.test(line)) console.log(`    ${line}`);
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      let idx;
      while ((idx = stdout.indexOf('\n')) >= 0) { handleLine(stdout.slice(0, idx).trimEnd()); stdout = stdout.slice(idx + 1); }
    });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
    child.on('error', (err) => { clearTimeout(timer); resolvePromise({ result, elapsedSec: 0, error: err.message }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (stdout.trim()) handleLine(stdout.trimEnd());
      resolvePromise({ result, elapsedSec: (Date.now() - startedAt) / 1000, code, stderr, error: code === 0 ? null : `Electron exited with code ${code}` });
    });
  });
}

async function main() {
  if (!existsSync(join(root, 'dist', 'index.html')) || !existsSync(join(root, 'dist-electron', 'main.cjs'))) {
    console.error('[smoke-formats] Build artifacts missing. Run `npm run build` first.');
    process.exit(1);
  }
  if (!existsSync(ffprobe)) {
    console.error(`[smoke-formats] ffprobe not found at ${ffprobe}. Run \`npm run ensure:ffmpeg\`.`);
    process.exit(1);
  }
  const requested = process.argv.slice(2).filter((a) => a in CASES);
  const names = requested.length ? requested : Object.keys(CASES);
  const summary = [];
  let failed = false;

  for (const name of names) {
    const kase = CASES[name];
    mkdirSync(dirname(kase.out), { recursive: true });
    try { if (existsSync(kase.out)) unlinkSync(kase.out); } catch { /* ignore */ }
    console.log(`\n[smoke-formats] ▶ ${name}: ${kase.format} ${WIDTH}×${HEIGHT}@${FPS} encoder=${kase.encoder} → ${kase.out}`);
    const run = await runElectron(kase);
    if (!run.result) {
      console.error(`[smoke-formats] ✖ ${name}: no [smoke] RESULT line (${run.error || 'unknown error'})`);
      if (run.stderr) console.error(run.stderr.split(/\r?\n/).slice(-12).join('\n'));
      summary.push({ name, ok: false, reason: run.error || 'no result' });
      failed = true;
      continue;
    }
    if (!run.result.ok) {
      console.error(`[smoke-formats] ✖ ${name}: renderer reported failure: ${run.result.message || 'unknown error'}`);
      if (run.result.data && run.result.data.logTail) console.error(run.result.data.logTail);
      summary.push({ name, ok: false, reason: run.result.message || 'renderer failure' });
      failed = true;
      continue;
    }
    if (!existsSync(kase.out)) {
      console.error(`[smoke-formats] ✖ ${name}: export reported success but ${kase.out} is missing`);
      summary.push({ name, ok: false, reason: 'missing file' });
      failed = true;
      continue;
    }
    const data = run.result.data || {};
    let probe;
    try { probe = probeOutput(kase.out); } catch (err) {
      console.error(`[smoke-formats] ✖ ${name}: ${err.message}`);
      summary.push({ name, ok: false, reason: err.message });
      failed = true;
      continue;
    }
    const problems = kase.verify(probe, data);
    const bytes = statSync(kase.out).size;
    const row = {
      name, format: kase.format, ok: problems.length === 0, file: kase.out, bytes,
      video: probe.video ? { codec: probe.video.codec_name, width: probe.video.width, height: probe.video.height, pix_fmt: probe.video.pix_fmt, fps: Number(probe.fps.toFixed(2)), frames: Number(probe.video.nb_read_frames) } : null,
      audio: probe.audio ? { codec: probe.audio.codec_name, sample_rate: probe.audio.sample_rate, channels: probe.audio.channels } : null,
      duration: Number(probe.format.duration), encoderUsed: data.encoderUsed, framesWritten: data.framesWritten,
      wallSec: Number(run.elapsedSec.toFixed(1)), problems,
    };
    summary.push(row);
    if (problems.length) {
      console.error(`[smoke-formats] ✖ ${name} verification failed:\n  - ${problems.join('\n  - ')}`);
      failed = true;
    } else {
      console.log(`[smoke-formats] ✔ ${name}: ${JSON.stringify(row)}`);
    }
  }

  console.log('\n[smoke-formats] SUMMARY ' + JSON.stringify(summary, null, 2));
  if (failed) {
    console.error('[smoke-formats] FAIL');
    process.exit(1);
  }
  console.log(`[smoke-formats] PASS — ${names.length}/${names.length} export formats verified`);
  process.exit(0);
}

main().catch((err) => { console.error('[smoke-formats] fatal:', err); process.exit(1); });
