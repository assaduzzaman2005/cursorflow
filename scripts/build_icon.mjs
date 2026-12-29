#!/usr/bin/env node
// Rasterizes build/icon.svg into build/icon.png (512 px) and build/icon.ico (multi-size PNG icon).
// Uses the already-installed Electron runtime as the SVG rasterizer — no extra dependencies.
//   node scripts/build_icon.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __filename = fileURLToPath(import.meta.url);
const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(__filename), '..');
const SVG_PATH = join(ROOT, 'build', 'icon.svg');
const PNG_PATH = join(ROOT, 'build', 'icon.png');
const ICO_PATH = join(ROOT, 'build', 'icon.ico');
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const PNG_SIZE = 512;

// ── Electron main mode: rasterize SVG in a hidden offscreen window and print PNG data URLs ──
if (process.versions.electron && process.argv.includes('--render')) {
  const { app, BrowserWindow } = require('electron');
  app.commandLine.appendSwitch('disable-gpu');
  app.whenReady().then(async () => {
    try {
      const svg = readFileSync(SVG_PATH, 'utf8');
      const win = new BrowserWindow({ show: false, width: 512, height: 512, webPreferences: { offscreen: true, backgroundThrottling: false } });
      await win.loadURL('data:text/html;charset=utf-8,<html><body></body></html>');
      const out = await win.webContents.executeJavaScript(`(async () => {
        const svgText = ${JSON.stringify(svg)};
        const sizes = ${JSON.stringify([...ICO_SIZES, PNG_SIZE])};
        const img = new Image();
        const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
        await new Promise((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('SVG failed to load')); img.src = url; });
        const result = {};
        for (const size of sizes) {
          const c = document.createElement('canvas');
          c.width = size; c.height = size;
          const ctx = c.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.clearRect(0, 0, size, size);
          ctx.drawImage(img, 0, 0, size, size);
          result[String(size)] = c.toDataURL('image/png');
        }
        return result;
      })()`);
      process.stdout.write(JSON.stringify(out));
      app.exit(0);
    } catch (err) {
      console.error(err);
      app.exit(1);
    }
  });
} else {
  // ── Node driver: invoke Electron with this same file ──
  if (!existsSync(SVG_PATH)) {
    console.error(`[icon] missing ${SVG_PATH}`);
    process.exit(1);
  }
  mkdirSync(dirname(PNG_PATH), { recursive: true });
  const electronPath = require('electron');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const r = spawnSync(electronPath, [__filename, '--render'], { encoding: 'utf8', env, windowsHide: true, timeout: 60_000, maxBuffer: 32 * 1024 * 1024 });
  if (r.status !== 0) {
    console.error(`[icon] Electron rasterizer failed (exit ${r.status})`, r.stderr || '');
    process.exit(1);
  }
  // Electron may print harmless GPU warnings before the JSON payload; take the JSON line.
  const line = r.stdout.split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith('{') && l.endsWith('}'));
  if (!line) {
    console.error('[icon] no PNG payload from Electron', r.stdout.slice(0, 500), r.stderr.slice(0, 500));
    process.exit(1);
  }
  const payload = JSON.parse(line);
  const pngFor = (size) => {
    const dataUrl = payload[String(size)];
    if (!dataUrl || !dataUrl.startsWith('data:image/png;base64,')) throw new Error(`missing PNG for ${size}px`);
    return Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
  };

  // Standalone 512 px PNG (Linux / electron-builder buildResources).
  const big = pngFor(PNG_SIZE);
  writeFileSync(PNG_PATH, big);

  // Multi-resolution ICO with PNG-compressed images (supported since Windows Vista).
  const images = ICO_SIZES.map((size) => ({ size, data: pngFor(size) }));
  const headerSize = 6 + images.length * 16;
  const ico = Buffer.alloc(headerSize);
  ico.writeUInt16LE(0, 0); // reserved
  ico.writeUInt16LE(1, 2); // type: icon
  ico.writeUInt16LE(images.length, 4);
  let offset = headerSize;
  images.forEach((img, i) => {
    const e = 6 + i * 16;
    ico.writeUInt8(img.size >= 256 ? 0 : img.size, e); // width (0 means 256)
    ico.writeUInt8(img.size >= 256 ? 0 : img.size, e + 1); // height
    ico.writeUInt8(0, e + 2); // palette count
    ico.writeUInt8(0, e + 3); // reserved
    ico.writeUInt16LE(1, e + 4); // color planes
    ico.writeUInt16LE(32, e + 6); // bits per pixel
    ico.writeUInt32LE(img.data.length, e + 8); // size of image data
    ico.writeUInt32LE(offset, e + 12); // file offset
    offset += img.data.length;
  });
  const icoFile = Buffer.concat([ico, ...images.map((img) => img.data)]);
  writeFileSync(ICO_PATH, icoFile);

  // Self-check the generated binary structures.
  const png = readFileSync(PNG_PATH);
  if (png.readUInt32BE(0) !== 0x89504e47 || png.readUInt32BE(16) !== PNG_SIZE || png.readUInt32BE(20) !== PNG_SIZE) {
    throw new Error('icon.png is not a 512×512 PNG');
  }
  const icoCheck = readFileSync(ICO_PATH);
  if (icoCheck.readUInt16LE(2) !== 1 || icoCheck.readUInt16LE(4) !== images.length) throw new Error('icon.ico header invalid');
  for (let i = 0; i < images.length; i++) {
    const e = 6 + i * 16;
    const size = images[i].size;
    const len = icoCheck.readUInt32LE(e + 8);
    const off = icoCheck.readUInt32LE(e + 12);
    if (icoCheck.readUInt32BE(off) !== 0x89504e47 || icoCheck.readUInt32BE(off + 16) !== size) {
      throw new Error(`icon.ico entry ${i} is not a ${size}px PNG`);
    }
    if (off + len > icoCheck.length) throw new Error(`icon.ico entry ${i} out of bounds`);
  }
  console.log(`[icon] wrote ${PNG_PATH} (${png.length} bytes, ${PNG_SIZE}×${PNG_SIZE})`);
  console.log(`[icon] wrote ${ICO_PATH} (${icoCheck.length} bytes, ${images.length} sizes: ${ICO_SIZES.join(', ')} px)`);
}
