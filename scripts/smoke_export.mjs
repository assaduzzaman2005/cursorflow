#!/usr/bin/env node
// End-to-end export smoke gate:
//  1. Launches Electron in --smoke-export mode (loads built dist/index.html?smoke=export).
//  2. The renderer generates the Sample Demo bundle (real 6 s MediaRecorder capture of a
//     synthetic 1920×1080@60 UI) and runs the full render → WebGL2 → FFmpeg export pipeline.
//  3. This script parses `[smoke] RESULT {json}` from stdout and verifies the output file with ffprobe.
//
// Env overrides: CURSORFLOW_SMOKE_OUT (default ./test_export.mp4), CURSORFLOW_SMOKE_FPS (default 60),
//                CURSORFLOW_SMOKE_TIMEOUT_MS (default 300000)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const electronPath = require('electron');
const isWin = process.platform === 'win32';
const ffprobe = join(root, 'bin', isWin ? 'ffprobe.exe' : 'ffprobe');

const outFile = resolve(process.env.CURSORFLOW_SMOKE_OUT || join(root, 'test_export.mp4'));
const fps = Number(process.env.CURSORFLOW_SMOKE_FPS || '60') >= 55 ? 60 : 30;
const timeoutMs = Number(process.env.CURSORFLOW_SMOKE_TIMEOUT_MS || '300000');
mkdirSync(dirname(outFile), { recursive: true });

function fail(msg, details) {
  console.error(`\n[smoke-export] FAIL: ${msg}`);
  if (details) console.error(typeof details === 'string' ? details : JSON.stringify(details, null, 2));
  process.exit(1);
}

if (!existsSync(join(root, 'dist', 'index.html')) || !existsSync(join(root, 'dist-electron', 'main.cjs'))) {
  fail('Build artifacts missing. Run `npm run build` first.');
}
if (!existsSync(ffprobe)) fail(`ffprobe not found at ${ffprobe}. Run \`npm run ensure:ffmpeg\`.`);

console.log(`[smoke-export] launching Electron smoke export → ${outFile} (${fps} fps)`);
const child = spawn(electronPath, ['.', '--smoke-export'], {
  cwd: root,
  env: {
    ...process.env,
    CURSORFLOW_SMOKE_OUT: outFile,
    CURSORFLOW_SMOKE_FPS: String(fps),
    ELECTRON_ENABLE_LOGGING: '0',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let stdout = '';
let stderr = '';
let result = null;
let settled = false;
const startedAt = Date.now();

function handleLine(line) {
  const trimmed = line.trimEnd();
  if (!trimmed) return;
  // Keep the console readable but show all smoke/export/encoder lines and errors.
  if (/^\[(smoke|export|encoder|renderer:error|capture|telemetry)\]/.test(trimmed) || /\b(smoke|error|Error)\b/.test(trimmed)) {
    console.log(trimmed);
  }
  const m = /\[smoke\] RESULT (\{.*\})\s*$/.exec(trimmed);
  if (m) {
    try { result = JSON.parse(m[1]); } catch (err) { console.error('[smoke-export] could not parse RESULT JSON:', err); }
  }
}

child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  stdout += chunk;
  let idx;
  while ((idx = stdout.indexOf('\n')) >= 0) {
    handleLine(stdout.slice(0, idx));
    stdout = stdout.slice(idx + 1);
  }
});
child.stderr.setEncoding('utf8');
child.stderr.on('data', (chunk) => {
  stderr += chunk;
  const lines = chunk.split(/\r?\n/).filter((l) => l.trim());
  for (const l of lines) if (/error|cannot|failed|exception/i.test(l)) console.error(`[stderr] ${l}`);
});

const timer = setTimeout(() => {
  if (settled) return;
  settled = true;
  try { child.kill(); } catch { /* ignore */ }
  console.error(stderr.split(/\r?\n/).slice(-30).join('\n'));
  fail(`Timed out after ${Math.round(timeoutMs / 1000)} s waiting for the smoke export`);
}, timeoutMs);

child.on('error', (err) => {
  if (settled) return;
  settled = true;
  clearTimeout(timer);
  fail(`Failed to spawn Electron: ${err.message}`);
});

child.on('close', (code) => {
  if (settled) return;
  settled = true;
  clearTimeout(timer);
  if (stdout.trim()) handleLine(stdout);
  console.log(`[smoke-export] Electron exited with code ${code} after ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
  if (!result) {
    console.error(stderr.split(/\r?\n/).slice(-40).join('\n'));
    fail('No `[smoke] RESULT` line was emitted by Electron');
  }
  if (!result.ok) fail(`Smoke renderer reported failure: ${result.message || 'unknown error'}`, result.data);
  if (result.kind !== 'export') fail(`Unexpected smoke kind: ${result.kind}`);
  const data = result.data || {};
  if (!existsSync(outFile)) fail(`Export reported success but file is missing: ${outFile}`);
  const size = statSync(outFile).size;
  if (size < 50_000) fail(`Export file is suspiciously small (${size} bytes)`);

  // ── ffprobe verification ──
  const probe = spawnSync(ffprobe, [
    '-v', 'error', '-count_frames',
    '-show_entries', 'stream=index,codec_type,codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,nb_read_frames,sample_rate,channels:format=duration,size,format_name,bit_rate',
    '-of', 'json', outFile,
  ], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  if (probe.status !== 0) fail(`ffprobe failed: ${probe.stderr || probe.stdout}`);
  let info;
  try { info = JSON.parse(probe.stdout); } catch (err) { fail(`Could not parse ffprobe JSON: ${err}`, probe.stdout); }
  const streams = info.streams || [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');
  const format = info.format || {};
  const duration = Number(format.duration);
  const frameCount = Number(video?.nb_read_frames);
  const expectedFrames = Math.round(6 * fps);
  const parseRate = (s) => { const [a, b] = String(s || '0/1').split('/').map(Number); return b ? a / b : 0; };
  const streamFps = parseRate(video?.avg_frame_rate) || parseRate(video?.r_frame_rate);

  console.log('[smoke-export] ffprobe summary:', JSON.stringify({
    file: outFile, bytes: size, format: format.format_name, duration,
    video: video ? { codec: video.codec_name, width: video.width, height: video.height, pix_fmt: video.pix_fmt, fps: Number(streamFps.toFixed(3)), frames: frameCount } : null,
    audio: audio ? { codec: audio.codec_name, sample_rate: audio.sample_rate, channels: audio.channels } : null,
    renderer: { encoderUsed: data.encoderUsed, retriedWithX264: data.retriedWithX264, elapsedSec: data.elapsedSec, framesRendered: data.framesRendered, framesWritten: data.framesWritten },
  }, null, 2));

  const problems = [];
  if (!video) problems.push('no video stream');
  else {
    if (video.codec_name !== 'h264') problems.push(`video codec is ${video.codec_name}, expected h264`);
    if (Number(video.width) !== 1920 || Number(video.height) !== 1080) problems.push(`dimensions ${video.width}×${video.height}, expected 1920×1080`);
    if (video.pix_fmt !== 'yuv420p') problems.push(`pix_fmt ${video.pix_fmt}, expected yuv420p`);
    if (Math.abs(streamFps - fps) > 1.0) problems.push(`fps ${streamFps.toFixed(2)}, expected ${fps}`);
    if (!(frameCount >= expectedFrames - 4 && frameCount <= expectedFrames + 4)) problems.push(`frame count ${frameCount}, expected ~${expectedFrames}`);
  }
  if (!(duration >= 5.85 && duration <= 6.25)) problems.push(`duration ${duration}, expected ~6.0 s`);
  if (!audio) problems.push('no audio stream found (system + mic mix should be embedded)');
  else {
    if (audio.codec_name !== 'aac') problems.push(`audio codec ${audio.codec_name}, expected aac`);
    if (Number(audio.sample_rate) !== 48000) problems.push(`audio sample rate ${audio.sample_rate}, expected 48000`);
  }
  if (data.framesWritten !== expectedFrames) problems.push(`renderer reported framesWritten=${data.framesWritten}, expected ${expectedFrames}`);
  if (problems.length) fail(`ffprobe verification failed:\n  - ${problems.join('\n  - ')}`, { data, probe: { video, audio, format } });

  console.log(`[smoke-export] PASS — ${outFile} is H.264 ${video.width}×${video.height} @ ${streamFps.toFixed(0)} fps, ${frameCount} frames, ${duration.toFixed(2)} s, ${(size / 1048576).toFixed(2)} MB, encoder=${data.encoderUsed}${data.retriedWithX264 ? ' (QSV fell back to libx264)' : ''}, audio=${audio.codec_name} ${audio.sample_rate} Hz`);
  process.exit(0);
});
