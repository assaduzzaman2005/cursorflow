#!/usr/bin/env node
// Sprint 2 gate — proves real capture works end-to-end:
//   Electron --capture-test → WGC screen capture (cursor-free) + CursorTelemetry.exe + loopback audio
//   → .cflow bundle (project.json, screen.webm, telemetry.jsonl, optional system.wav / mic.wav / webcam.webm).
// Verifies the WebM with ffprobe and audits every telemetry coordinate for [0,1] normalization.
//
// Env overrides: CURSORFLOW_CAPTURE_MS (default 2000), CURSORFLOW_CAPTURE_MODE (system | video | full),
//                CURSORFLOW_CAPTURE_TIMEOUT_MS (default 120000)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const electronPath = require('electron');
const isWin = process.platform === 'win32';
const ffprobe = join(root, 'bin', isWin ? 'ffprobe.exe' : 'ffprobe');

const captureMs = Number(process.env.CURSORFLOW_CAPTURE_MS || '2000');
const mode = process.env.CURSORFLOW_CAPTURE_MODE || 'system';
const timeoutMs = Number(process.env.CURSORFLOW_CAPTURE_TIMEOUT_MS || '120000');

function fail(msg, details) {
  console.error(`\n[gate:sprint2] FAIL: ${msg}`);
  if (details) console.error(typeof details === 'string' ? details : JSON.stringify(details, null, 2));
  process.exit(1);
}

function probe(file, extra = []) {
  const r = spawnSync(ffprobe, [
    '-v', 'error', ...extra,
    '-show_entries', 'stream=index,codec_type,codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,nb_read_frames,sample_rate,channels,bit_rate:format=duration,size,format_name',
    '-of', 'json', file,
  ], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  if (r.status !== 0) return { error: (r.stderr || r.stdout || `ffprobe exit ${r.status}`).trim(), streams: [] };
  try { return JSON.parse(r.stdout); } catch (err) { return { error: `bad ffprobe JSON: ${err}`, streams: [] }; }
}

if (!existsSync(join(root, 'dist', 'index.html')) || !existsSync(join(root, 'dist-electron', 'main.cjs'))) {
  fail('Build artifacts missing. Run `npm run build` first.');
}
if (!existsSync(ffprobe)) fail(`ffprobe not found at ${ffprobe}. Run \`npm run ensure:ffmpeg\`.`);

console.log(`[gate:sprint2] launching Electron capture test (${captureMs} ms, mode=${mode})`);
const child = spawn(electronPath, ['.', '--capture-test'], {
  cwd: root,
  env: { ...process.env, CURSORFLOW_CAPTURE_MS: String(captureMs), CURSORFLOW_CAPTURE_MODE: mode },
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
  if (/^\[(smoke|capture|telemetry|encoder|renderer:error)\]/.test(trimmed) || /error/i.test(trimmed)) console.log(trimmed);
  const m = /\[smoke\] RESULT (\{.*\})\s*$/.exec(trimmed);
  if (m) {
    try { result = JSON.parse(m[1]); } catch (err) { console.error('[gate:sprint2] could not parse RESULT JSON:', err); }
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
  for (const l of chunk.split(/\r?\n/)) if (l.trim() && /error|exception|failed/i.test(l)) console.error(`[stderr] ${l.trim()}`);
});

const timer = setTimeout(() => {
  if (settled) return;
  settled = true;
  try { child.kill(); } catch { /* ignore */ }
  fail(`Timed out after ${Math.round(timeoutMs / 1000)} s waiting for capture test`, stderr.split(/\r?\n/).slice(-30).join('\n'));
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
  console.log(`[gate:sprint2] Electron exited with code ${code} after ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
  if (!result) fail('No `[smoke] RESULT` line was emitted by Electron', stderr.split(/\r?\n/).slice(-40).join('\n'));
  if (!result.ok) fail(`Capture test reported failure: ${result.message || 'unknown error'}`, result.data);
  if (result.kind !== 'capture') fail(`Unexpected smoke kind: ${result.kind}`);
  const data = result.data || {};
  const problems = [];

  // ── 1. Bundle structure ──
  const bundleDir = data.bundleDir;
  if (!bundleDir || !existsSync(bundleDir)) fail(`Bundle directory missing: ${bundleDir}`);
  for (const f of ['project.json', 'screen.webm', 'telemetry.jsonl']) {
    if (!existsSync(join(bundleDir, f))) problems.push(`bundle is missing ${f}`);
  }
  if (Array.isArray(data.missing) && data.missing.length) problems.push(`bundle reported missing assets: ${data.missing.join(', ')}`);
  let projectJson = null;
  try {
    projectJson = JSON.parse(readFileSync(join(bundleDir, 'project.json'), 'utf8'));
    if (projectJson.schemaVersion !== 1) problems.push(`project.json schemaVersion=${projectJson.schemaVersion}`);
    if (projectJson.assets?.screen !== 'screen.webm') problems.push('project.json assets.screen is not screen.webm');
    if (!Array.isArray(projectJson.clips) || projectJson.clips.length < 1) problems.push('project.json has no clips');
    const clip = projectJson.clips?.[0];
    if (!clip || !(clip.sourceOut > clip.sourceIn)) problems.push('project.json first clip has invalid source range');
  } catch (err) {
    problems.push(`project.json unreadable: ${err.message}`);
  }

  // ── 2. Screen WebM via ffprobe ──
  const screenPath = join(bundleDir, 'screen.webm');
  let screenSummary = null;
  if (existsSync(screenPath)) {
    const p = probe(screenPath, ['-count_frames']);
    if (p.error) problems.push(`ffprobe screen.webm failed: ${p.error}`);
    else {
      const v = (p.streams || []).find((s) => s.codec_type === 'video');
      const size = statSync(screenPath).size;
      if (!v) problems.push('screen.webm has no video stream');
      else {
        const [a, b] = String(v.avg_frame_rate || v.r_frame_rate || '0/1').split('/').map(Number);
        const streamFps = b ? a / b : 0;
        const frames = Number(v.nb_read_frames);
        // MediaRecorder WebMs are streamed without a duration/avg_frame_rate in their headers,
        // so the real duration is the last video packet timestamp.
        const pts = spawnSync(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', screenPath], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
        let ptsMax = 0;
        for (const line of String(pts.stdout || '').split(/\r?\n/)) {
          const n = parseFloat(line);
          if (Number.isFinite(n) && n > ptsMax) ptsMax = n;
        }
        const dur = Number(p.format?.duration);
        const estDur = ptsMax > 0 ? ptsMax : (streamFps > 0 ? frames / streamFps : 0);
        const avgFps = frames > 0 && estDur > 0 ? frames / estDur : streamFps;
        screenSummary = { codec: v.codec_name, width: v.width, height: v.height, fps: Number(avgFps.toFixed(2)), frames, containerDuration: Number.isFinite(dur) ? dur : null, estimatedDuration: Number(estDur.toFixed(2)), bytes: size };
        if (!['vp9', 'vp8'].includes(v.codec_name)) problems.push(`screen.webm codec ${v.codec_name}, expected vp9/vp8`);
        if (Number(v.width) < 640 || Number(v.height) < 360) problems.push(`screen.webm too small: ${v.width}×${v.height}`);
        if (!(frames >= 12)) problems.push(`screen.webm has only ${frames} frames (expected real-time frames for ${captureMs} ms)`);
        if (!(estDur >= (captureMs / 1000) * 0.45)) problems.push(`screen.webm duration ~${estDur.toFixed(2)} s is too short for a ${captureMs} ms capture`);
        if (size < 10_000) problems.push(`screen.webm suspiciously small (${size} bytes)`);
      }
    }
  }

  // ── 3. Telemetry JSONL audit ──
  let telemetrySummary = null;
  const telemetryPath = join(bundleDir, 'telemetry.jsonl');
  if (existsSync(telemetryPath)) {
    const raw = readFileSync(telemetryPath, 'utf8');
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let valid = 0;
    let invalid = 0;
    let badCoords = 0;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let outOfRange = [];
    const kinds = {};
    for (const [i, line] of lines.entries()) {
      let ev;
      try { ev = JSON.parse(line); } catch { invalid += 1; outOfRange.push(`line ${i + 1}: invalid JSON`); continue; }
      if (typeof ev.t !== 'number' || !Number.isFinite(ev.t) || ev.t < 0) { invalid += 1; outOfRange.push(`line ${i + 1}: bad t=${ev.t}`); continue; }
      if (typeof ev.e !== 'string') { invalid += 1; continue; }
      kinds[ev.e] = (kinds[ev.e] || 0) + 1;
      valid += 1;
      for (const axis of ['x', 'y']) {
        if (ev[axis] === undefined) continue;
        const v = Number(ev[axis]);
        if (!Number.isFinite(v) || v < 0 || v > 1) {
          badCoords += 1;
          if (outOfRange.length < 8) outOfRange.push(`line ${i + 1}: ${axis}=${ev[axis]}`);
        } else if (axis === 'x') { minX = Math.min(minX, v); maxX = Math.max(maxX, v); }
        else { minY = Math.min(minY, v); maxY = Math.max(maxY, v); }
      }
      if (ev.e === 'move' && (typeof ev.x !== 'number' || typeof ev.y !== 'number')) {
        invalid += 1;
        if (outOfRange.length < 8) outOfRange.push(`line ${i + 1}: move event missing x/y`);
      }
    }
    telemetrySummary = { lines: lines.length, valid, invalid, badCoords, kinds, xRange: valid && Number.isFinite(minX) ? [minX, maxX] : null, yRange: valid && Number.isFinite(minY) ? [minY, maxY] : null };
    if (lines.length === 0) problems.push('telemetry.jsonl is empty');
    if (invalid > 0) problems.push(`telemetry.jsonl has ${invalid} invalid line(s)`);
    if (badCoords > 0) problems.push(`telemetry.jsonl has ${badCoords} coordinate(s) outside [0,1]`);
    if (outOfRange.length) problems.push(`telemetry issues: ${outOfRange.join('; ')}`);
  } else {
    telemetrySummary = null;
  }

  // ── 4. Audio: system loopback WAV ──
  let audioSummary = null;
  if (data.systemPath && existsSync(data.systemPath)) {
    const p = probe(data.systemPath);
    if (p.error) problems.push(`ffprobe system.wav failed: ${p.error}`);
    else {
      const a = (p.streams || []).find((s) => s.codec_type === 'audio');
      const dur = Number(p.format?.duration);
      audioSummary = a ? { codec: a.codec_name, sampleRate: Number(a.sample_rate), channels: a.channels, duration: Number.isFinite(dur) ? Number(dur.toFixed(2)) : null, bytes: statSync(data.systemPath).size } : null;
      if (!a) problems.push('system.wav has no audio stream');
      else {
        if (a.codec_name !== 'pcm_s16le') problems.push(`system.wav codec ${a.codec_name}, expected pcm_s16le`);
        if (Number(a.sample_rate) !== 48000) problems.push(`system.wav sample rate ${a.sample_rate}, expected 48000`);
        if (!(dur >= (captureMs / 1000) * 0.5)) problems.push(`system.wav duration ${dur} s is shorter than the capture`);
      }
    }
  }
  const expectsSystem = isWin && (mode === 'system' || mode === 'full');
  if (expectsSystem && !data.systemPath) problems.push('system loopback audio was requested on Windows but no system.wav was produced');

  // ── 5. Mic / webcam (full mode) ──
  if (mode === 'full' || process.env.CURSORFLOW_REQUIRE_MIC === '1') {
    if (!data.micPath) problems.push('microphone audio was requested but no mic.wav was produced');
  }
  if (mode === 'full' || process.env.CURSORFLOW_REQUIRE_WEBCAM === '1') {
    if (!data.webcamPath) problems.push('webcam was requested but no webcam.webm was produced');
  }
  if (isWin) {
    if (data.telemetryHelper !== true) problems.push('CursorTelemetry helper was not active on Windows');
    if (!(data.telemetryCount > 0)) problems.push(`telemetry helper produced ${data.telemetryCount} events`);
  }

  const summary = {
    platform: data.platform, mode, requestedMs: captureMs, bundleDir, project: projectJson ? { name: projectJson.name, source: projectJson.source, assets: projectJson.assets, clips: projectJson.clips?.length, telemetry: projectJson.telemetry?.length } : null,
    screen: screenSummary, telemetry: telemetrySummary, systemAudio: audioSummary,
    flags: { system: data.system, mic: data.mic, webcam: data.webcam, helper: data.telemetryHelper, micPath: Boolean(data.micPath), webcamPath: Boolean(data.webcamPath) },
  };
  console.log('[gate:sprint2] summary:', JSON.stringify(summary, null, 2));
  if (problems.length) fail(`capture verification failed:\n  - ${problems.join('\n  - ')}`, summary);

  const t = telemetrySummary;
  console.log(`[gate:sprint2] PASS — screen.webm ${screenSummary.codec} ${screenSummary.width}×${screenSummary.height} ~${screenSummary.estimatedDuration}s (${screenSummary.frames} frames @ ${screenSummary.fps} fps, ${(screenSummary.bytes / 1024).toFixed(0)} KB)` +
    `${t ? `, telemetry ${t.valid}/${t.lines} valid lines (x∈[${t.xRange?.[0]?.toFixed(3)}, ${t.xRange?.[1]?.toFixed(3)}], y∈[${t.yRange?.[0]?.toFixed(3)}, ${t.yRange?.[1]?.toFixed(3)}])` : ''}` +
    `${audioSummary ? `, system.wav ${audioSummary.codec} ${audioSummary.sampleRate} Hz ${audioSummary.duration} s` : ''} → ${bundleDir}`);
  process.exit(0);
});
