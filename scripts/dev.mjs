#!/usr/bin/env node
import { createServer } from 'vite';
import { context } from 'esbuild';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const electronPath = require('electron');

// Ensure binaries exist before dev launch (silent no-op when already provisioned).
for (const script of ['compile_telemetry.mjs']) {
  try {
    const { spawnSync } = await import('node:child_process');
    spawnSync(process.execPath, [resolve(root, 'scripts', script)], { stdio: 'inherit' });
  } catch { /* non-fatal on non-Windows */ }
}

const server = await createServer({ root, server: { port: 5183, strictPort: true } });
await server.listen();
const url = `http://localhost:5183`;
console.log(`[dev] renderer at ${url}`);

const ctx = await context({
  bundle: true, platform: 'node', format: 'cjs', target: 'node22', outExtension: { '.js': '.cjs' }, external: ['electron'],
  outdir: resolve(root, 'dist-electron'),
  entryPoints: { main: resolve(root, 'electron/main.ts'), preload: resolve(root, 'electron/preload.ts') },
});
await ctx.watch();

const child = spawn(electronPath, ['.'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, VITE_DEV_SERVER_URL: url },
});
child.on('close', async () => {
  await ctx.dispose();
  await server.close();
  process.exit(0);
});
