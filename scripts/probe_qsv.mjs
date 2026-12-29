#!/usr/bin/env node
// Standalone CLI wrapper around the same real 1-second QSV probe used by the app.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bin = join(root, 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
if (!existsSync(bin)) {
  console.error('bin/ffmpeg.exe missing. Run npm run ensure:ffmpeg first.');
  process.exit(1);
}

function probeQsv() {
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=30', '-t', '1', '-c:v', 'h264_qsv', '-f', 'null', '-'];
  const started = Date.now();
  const r = spawnSync(bin, args, { encoding: 'utf8', timeout: 30000 });
  return { ok: r.status === 0, ms: Date.now() - started, detail: (r.stderr || r.stdout || '').trim().split(/\r?\n/).slice(-3).join(' | ') };
}

const qsv = probeQsv();
const result = qsv.ok ? 'h264_qsv' : 'libx264';
console.log(`[qsv] probe ${qsv.ok ? 'PASSED' : 'failed'} in ${qsv.ms} ms -> encoder=${result}`);
if (qsv.detail) console.log(`[qsv] ffmpeg: ${qsv.detail}`);
// Best-effort config cache in the repo's .cache folder for CLI visibility.
try {
  const cacheDir = join(root, '.cache');
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(join(cacheDir, 'encoder.json'), JSON.stringify({ encoder: result, qsv, probedAt: new Date().toISOString() }, null, 2));
} catch { /* ignore */ }
process.exit(0);
