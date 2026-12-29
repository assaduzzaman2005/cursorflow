import { build } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const watch = process.argv.includes('--watch');
const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outExtension: { '.js': '.cjs' },
  external: ['electron'],
  sourcemap: false,
  logLevel: 'info',
  outdir: resolve(root, 'dist-electron'),
  entryPoints: {
    main: resolve(root, 'electron/main.ts'),
    preload: resolve(root, 'electron/preload.ts'),
  },
};
if (watch) {
  const ctx = await (await import('esbuild')).context(common);
  await ctx.watch();
  console.log('[electron] watching main/preload ...');
} else {
  await build(common);
}
