#!/usr/bin/env node
// Compiles native/CursorTelemetry.cs with the inbox .NET Framework csc.exe (no SDK, no admin).
import { existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const cs = join(root, 'native', 'CursorTelemetry.cs');
const outDir = join(root, 'native');
const outExe = join(outDir, 'CursorTelemetry.exe');

if (process.platform !== 'win32') {
  console.log('[telemetry] Non-Windows platform: CursorTelemetry.exe is Windows-only; renderer fallback will be used.');
  process.exit(0);
}
if (!existsSync(cs)) {
  console.error(`[telemetry] Missing source: ${cs}`);
  process.exit(1);
}
const candidates = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
];
const csc = candidates.find((p) => existsSync(p));
if (!csc) {
  console.error('[telemetry] csc.exe not found in .NET Framework directories.');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
console.log(`[telemetry] Compiling with ${csc}`);
const r = spawnSync(csc, [
  '/nologo', '/target:exe', '/platform:x64', '/optimize+',
  `/out:${outExe}`, cs,
], { stdio: 'inherit' });
if (r.status !== 0) {
  console.error('[telemetry] Compilation failed.');
  process.exit(r.status || 1);
}
console.log(`[telemetry] Built ${outExe}`);
const t = spawnSync(outExe, ['--self-test'], { encoding: 'utf8' });
if (t.status !== 0) {
  console.error('[telemetry] Self-test failed:', t.stderr);
  process.exit(1);
}
const lines = t.stdout.trim().split(/\r?\n/).filter(Boolean);
let parsed = 0;
for (const line of lines) {
  const ev = JSON.parse(line);
  if (typeof ev.t !== 'number') throw new Error('self-test event missing numeric t');
  if (ev.x !== undefined && (ev.x < 0 || ev.x > 1 || ev.y < 0 || ev.y > 1)) throw new Error('self-test coordinate out of range');
  parsed++;
}
console.log(`[telemetry] Self-test OK: ${parsed} normalized events`);
