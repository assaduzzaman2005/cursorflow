#!/usr/bin/env node
// Ensures portable bin/ffmpeg.exe + bin/ffprobe.exe exist.
// Prefers a portable auto-download; falls back to copying a local static build.
import { createWriteStream, existsSync, mkdirSync, copyFileSync, readdirSync, statSync, rmSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const binDir = join(root, 'bin');
const isWin = process.platform === 'win32';
const ffmpegName = isWin ? 'ffmpeg.exe' : 'ffmpeg';
const ffprobeName = isWin ? 'ffprobe.exe' : 'ffprobe';
const ffmpegPath = join(binDir, ffmpegName);
const ffprobePath = join(binDir, ffprobeName);
const ZIP_URL = process.env.CURSORFLOW_FFMPEG_URL || 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip';

function ok(exe) {
  if (!existsSync(exe)) return false;
  const r = spawnSync(exe, ['-hide_banner', '-version'], { stdio: 'ignore' });
  return r.status === 0;
}

function findFiles(dir, names, depth = 0, out = []) {
  if (depth > 5 || !existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) findFiles(full, names, depth + 1, out);
    else if (names.includes(entry.toLowerCase())) out.push(full);
  }
  return out;
}

function copyLocalFallback() {
  const which = spawnSync(isWin ? 'where' : 'which', [ffmpegName], { encoding: 'utf8' });
  if (which.status !== 0) return false;
  const candidates = which.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const srcFfmpeg = candidates.find((p) => existsSync(p));
  if (!srcFfmpeg) return false;
  const srcDir = dirname(srcFfmpeg);
  const whichProbe = spawnSync(isWin ? 'where' : 'which', [ffprobeName], { encoding: 'utf8' });
  const srcProbe = (whichProbe.stdout || '').split(/\r?\n/).map((s) => s.trim()).find((p) => existsSync(p)) || join(srcDir, ffprobeName);
  mkdirSync(binDir, { recursive: true });
  console.log(`[ffmpeg] Copying local installation from ${srcDir}`);
  // Copy executables and any sibling DLLs so the local copy is self-contained.
  copyFileSync(srcFfmpeg, ffmpegPath);
  if (existsSync(srcProbe)) copyFileSync(srcProbe, ffprobePath);
  if (isWin) {
    for (const f of readdirSync(srcDir)) {
      if (f.toLowerCase().endsWith('.dll')) copyFileSync(join(srcDir, f), join(binDir, f));
    }
  }
  return ok(ffmpegPath) && ok(ffprobePath);
}

async function downloadPortable() {
  mkdirSync(binDir, { recursive: true });
  const tmpDir = join(binDir, '.tmp-download');
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });
  const zipPath = join(tmpDir, 'ffmpeg.zip');
  console.log(`[ffmpeg] Downloading portable FFmpeg (${ZIP_URL}) ...`);
  const res = await fetch(ZIP_URL, { redirect: 'follow', headers: { 'User-Agent': 'CursorFlow-Setup/1.0' } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length') || 0);
  let received = 0;
  let lastPct = -5;
  const nodeStream = Readable.fromWeb(res.body);
  nodeStream.on('data', (chunk) => {
    received += chunk.length;
    const pct = total ? Math.floor((received / total) * 100) : 0;
    if (pct >= lastPct + 5 || (total === 0 && received % (4 * 1024 * 1024) < chunk.length)) {
      lastPct = pct;
      if (total) process.stdout.write(`\r[ffmpeg] ${pct}% (${(received / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB)`);
      else process.stdout.write(`\r[ffmpeg] ${(received / 1048576).toFixed(1)} MB`);
    }
  });
  await pipeline(nodeStream, createWriteStream(zipPath));
  if (total) process.stdout.write('\n');
  console.log('[ffmpeg] Download complete. Extracting ...');
  const extractDir = join(tmpDir, 'extracted');
  mkdirSync(extractDir, { recursive: true });
  // Windows 11 ships bsdtar which can extract zip archives.
  const tar = spawnSync('tar', ['-xf', zipPath, '-C', extractDir], { stdio: 'inherit' });
  if (tar.status !== 0) {
    const ps = spawnSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${extractDir}' -Force`], { stdio: 'inherit' });
    if (ps.status !== 0) throw new Error('Could not extract FFmpeg archive (tar + PowerShell Expand-Archive failed).');
  }
  const found = findFiles(extractDir, [ffmpegName, ffprobeName]);
  const f = found.find((p) => p.toLowerCase().endsWith(ffmpegName));
  const p = found.find((x) => x.toLowerCase().endsWith(ffprobeName));
  if (!f || !p) throw new Error('Archive did not contain ffmpeg/ffprobe executables.');
  copyFileSync(f, ffmpegPath);
  copyFileSync(p, ffprobePath);
  // Some builds need sibling DLLs (shared builds).
  for (const dll of findFiles(extractDir, readdirSync(dirname(f)).filter((x) => x.toLowerCase().endsWith('.dll')).map((x) => x.toLowerCase()))) {
    copyFileSync(dll, join(binDir, dll.split(/[\\/]/).pop()));
  }
  rmSync(tmpDir, { recursive: true, force: true });
  if (!ok(ffmpegPath)) throw new Error('Downloaded ffmpeg.exe failed to execute.');
  if (!ok(ffprobePath)) throw new Error('Downloaded ffprobe.exe failed to execute.');
}

async function main() {
  if (ok(ffmpegPath) && ok(ffprobePath)) {
    const v = spawnSync(ffmpegPath, ['-hide_banner', '-version'], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0];
    console.log(`[ffmpeg] Ready: ${ffmpegPath}`);
    console.log(`[ffmpeg] ${v}`);
    return;
  }
  // On Linux/macOS the bundled portable zip is Windows-only; a system FFmpeg in PATH is the
  // fastest reliable source (CI images and most desktops already ship it).
  const localFirst = !isWin && copyLocalFallback();
  if (!localFirst) {
    try {
      await downloadPortable();
    } catch (err) {
      console.warn(`[ffmpeg] Auto-download failed: ${err.message}`);
      if (isWin || !copyLocalFallback()) {
        console.error('[ffmpeg] Could not provision FFmpeg. Install FFmpeg in PATH or set CURSORFLOW_FFMPEG_URL.');
        process.exit(1);
      }
    }
  }
  const v = spawnSync(ffmpegPath, ['-hide_banner', '-version'], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0];
  console.log(`[ffmpeg] Ready: ${ffmpegPath}`);
  console.log(`[ffmpeg] ${v}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
