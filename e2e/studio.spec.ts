// CursorFlow Phase 2 — real-app E2E suite.
// Drives the production Electron build with Playwright: sample project load, WebGL pixel
// variance, every inspector tab, timeline editing + tooltips, undo/redo, project menu,
// export modal + a real UI export, layout-overflow checks at 1280×720 and 1920×1080,
// zero pageerror/console.error, and the three documentation screenshots.
import { test, expect, _electron as electron, type ElectronApplication, type Page, type Locator } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const SHOTS = join(ROOT, 'docs', 'screenshots');
const PAD = 18;
const SAMPLE_W = 192;
const SAMPLE_H = 108;

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 20_000 });

let app: ElectronApplication;
let page: Page;
let tmpRoot = '';
let dataDir = '';
const errors: string[] = [];
const mainStderr: string[] = [];

interface CanvasSample {
  width: number;
  height: number;
  canvasW: number;
  canvasH: number;
  mean: number;
  variance: number;
  minLum: number;
  maxLum: number;
  colors: number;
  hash: number;
  raw: Buffer;
}

async function grabCanvas(page: Page): Promise<CanvasSample> {
  const res = await page.evaluate(async ({ w, h }) => {
    const canvas = document.querySelector('[data-testid="preview-canvas"]') as HTMLCanvasElement | null;
    if (!canvas) throw new Error('preview canvas missing');
    // First wait one frame, then sample inside a rAF callback. The app's render loop registered
    // its next callback at the start of its tick, so it runs before ours and the WebGL drawing
    // buffer (preserveDrawingBuffer: false) still holds the freshly rendered frame.
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    return await new Promise<{
      width: number; height: number; canvasW: number; canvasH: number; mean: number; variance: number;
      minLum: number; maxLum: number; colors: number; hash: number; pixels: string;
    }>((resolvePromise, reject) => {
      requestAnimationFrame(() => {
        try {
          const off = document.createElement('canvas');
          off.width = w;
          off.height = h;
          const ctx = off.getContext('2d', { willReadFrequently: true });
          if (!ctx) throw new Error('2d context unavailable');
          ctx.drawImage(canvas, 0, 0, w, h);
          const data = ctx.getImageData(0, 0, w, h).data;
          const n = w * h;
          let sum = 0;
          let sumSq = 0;
          let minLum = 255;
          let maxLum = 0;
          let hash = 2166136261 >>> 0;
          const colors = new Set<number>();
          for (let i = 0; i < n; i++) {
            const r = data[i * 4];
            const g = data[i * 4 + 1];
            const b = data[i * 4 + 2];
            const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            sum += lum;
            sumSq += lum * lum;
            if (lum < minLum) minLum = lum;
            if (lum > maxLum) maxLum = lum;
            colors.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
            hash ^= r; hash = Math.imul(hash, 16777619);
            hash ^= g; hash = Math.imul(hash, 16777619);
            hash ^= b; hash = Math.imul(hash, 16777619);
          }
          const mean = sum / n;
          let binary = '';
          for (let i = 0; i < data.length; i += 0x8000) {
            binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
          }
          resolvePromise({
            width: w, height: h, canvasW: canvas.width, canvasH: canvas.height,
            mean, variance: sumSq / n - mean * mean, minLum, maxLum, colors: colors.size,
            hash: hash >>> 0, pixels: btoa(binary),
          });
        } catch (err) {
          reject(err);
        }
      });
    });
  }, { w: SAMPLE_W, h: SAMPLE_H });
  return { ...res, raw: Buffer.from(res.pixels, 'base64') };
}

function changedFraction(a: Buffer, b: Buffer): number {
  const pixels = Math.floor(Math.min(a.length, b.length) / 4);
  let changed = 0;
  for (let i = 0; i < pixels * 4; i += 4) {
    if (Math.abs(a[i] - b[i]) > 8 || Math.abs(a[i + 1] - b[i + 1]) > 8 || Math.abs(a[i + 2] - b[i + 2]) > 8) changed++;
  }
  return pixels ? changed / pixels : 0;
}

/** Samples until two consecutive frames agree (video seek settled, paused deterministic render). */
async function stableSample(page: Page): Promise<CanvasSample> {
  let prev = await grabCanvas(page);
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(55);
    const next = await grabCanvas(page);
    if (changedFraction(prev.raw, next.raw) < 0.0002) return next;
    prev = next;
  }
  return prev;
}

async function expectCanvasChange(page: Page, label: string, action: () => Promise<void>, minFraction = 0.0004): Promise<number> {
  const before = await stableSample(page);
  await action();
  const after = await stableSample(page);
  const frac = changedFraction(before.raw, after.raw);
  console.log(`[e2e] ${label}: ${(frac * 100).toFixed(3)}% sampled pixels changed (hash ${before.hash} → ${after.hash})`);
  expect(after.hash, `${label}: canvas sample hash must change`).not.toBe(before.hash);
  expect(frac, `${label}: expected ≥ ${(minFraction * 100).toFixed(2)}% sampled pixels to change`).toBeGreaterThanOrEqual(minFraction);
  return frac;
}

async function clockSeconds(page: Page): Promise<number> {
  const text = (await page.getByTestId('timeline-current-time').innerText()).trim();
  const m = /^(\d+):(\d+)\.(\d+)$/.exec(text);
  if (!m) throw new Error(`unexpected clock text: "${text}"`);
  return Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 100;
}

async function blur(page: Page): Promise<void> {
  await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (el && typeof el.blur === 'function') el.blur();
  });
}

async function press(page: Page, key: string): Promise<void> {
  await blur(page);
  await page.keyboard.press(key);
  await page.waitForTimeout(120);
}

async function scrubTo(page: Page, t: number, settleMs = 350): Promise<void> {
  const pxPerSec = Number(await page.getByLabel('Timeline zoom', { exact: true }).inputValue());
  const box = await page.getByTestId('timeline-ruler').boundingBox();
  if (!box) throw new Error('timeline ruler is not visible');
  const x = box.x + PAD + t * pxPerSec;
  const y = box.y + Math.min(12, box.height / 2);
  expect(x, `scrub target ${t}s must be inside the ruler`).toBeGreaterThanOrEqual(box.x);
  expect(x, `scrub target ${t}s must be inside the ruler`).toBeLessThanOrEqual(box.x + box.width);
  await page.mouse.click(x, y);
  await page.waitForTimeout(settleMs);
  const now = await clockSeconds(page);
  expect(Math.abs(now - t), `playhead after scrubTo(${t}) should be ≈ ${t}s, got ${now}s`).toBeLessThanOrEqual(0.06);
}

async function fitTimeline(page: Page): Promise<void> {
  await page.locator('button[title="Fit timeline to window"]').click();
  await page.waitForTimeout(200);
}

async function openTab(page: Page, name: string): Promise<void> {
  const tab = page.getByTestId('inspector').getByRole('button', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(80);
}

async function setRange(page: Page, locator: Locator, value: number): Promise<void> {
  await locator.scrollIntoViewIfNeeded();
  await locator.evaluate((el, v) => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await page.waitForTimeout(70);
}

async function pressSliderKey(page: Page, label: string, key: 'End' | 'Home', scope?: Locator): Promise<void> {
  const slider = (scope ?? page).getByLabel(label, { exact: true });
  await slider.scrollIntoViewIfNeeded();
  await slider.focus();
  await page.keyboard.press(key);
  await page.waitForTimeout(50);
}

async function undoAll(page: Page): Promise<void> {
  await blur(page);
  const undoBtn = page.getByRole('button', { name: 'Undo', exact: true });
  for (let i = 0; i < 100; i++) {
    if (await undoBtn.isDisabled()) break;
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(35);
  }
  await page.waitForTimeout(80);
}

async function setViewport(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await expect.poll(async () => page.evaluate(() => [window.innerWidth, window.innerHeight]), { timeout: 10_000 }).toEqual([width, height]);
  await page.waitForTimeout(220);
}

interface LayoutReport {
  vw: number; vh: number;
  doc: { w: number; h: number; cw: number; ch: number };
  root: { w: number; h: number; cw: number; ch: number } | null;
  topbar: Box | null; topbarScrollX: number; topbarOutside: string[]; exportBtn: Box | null;
  inspector: Box | null; timeline: Box | null; toolbar: Box | null; toolbarScrollX: number; timelineOutside: string[];
  fitBtn: Box | null; canvas: Box | null;
  exportDialog: (Box & { scrollH: number; clientH: number; scrollW: number; clientW: number }) | null;
  projectMenu: (Box & { scrollH: number; clientH: number }) | null;
}
interface Box { l: number; t: number; r: number; b: number; w: number; h: number; }

async function layoutReport(page: Page): Promise<LayoutReport> {
  return await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const R = (el: Element | null) => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height };
    };
    const q = (sel: string) => document.querySelector(sel);
    const root = document.getElementById('root');
    const topbar = q('[data-testid="topbar"]');
    const inspector = q('[data-testid="inspector"]');
    const timeline = q('section[aria-label="Timeline"]');
    const canvas = q('[data-testid="preview-canvas"]');
    const exportDialog = q('[data-testid="export-dialog"]');
    const projectMenu = q('[role="menu"][aria-label="Project menu"]');
    const toolbar = timeline ? timeline.firstElementChild : null;
    const buttons = (scope: Element | null) => scope
      ? Array.from(scope.querySelectorAll('button')).map((b) => ({
          name: b.getAttribute('aria-label') || b.getAttribute('title') || (b.textContent || '').trim().slice(0, 30),
          r: R(b),
        }))
      : [];
    const outside = (list: Array<{ name: string; r: any }>) => list
      .filter((b) => b.r && b.r.w > 0 && (b.r.l < -0.5 || b.r.r > vw + 0.5 || b.r.t < -0.5 || b.r.b > vh + 0.5))
      .map((b) => b.name);
    const tbButtons = buttons(topbar);
    const tlButtons = buttons(toolbar);
    const exportDialogEl = exportDialog as HTMLElement | null;
    const projectMenuEl = projectMenu as HTMLElement | null;
    return {
      vw, vh,
      doc: {
        w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight,
        cw: document.documentElement.clientWidth, ch: document.documentElement.clientHeight,
      },
      root: root ? { w: root.scrollWidth, h: root.scrollHeight, cw: root.clientWidth, ch: root.clientHeight } : null,
      topbar: R(topbar),
      topbarScrollX: topbar ? topbar.scrollWidth - topbar.clientWidth : 0,
      topbarOutside: outside(tbButtons),
      exportBtn: R(topbar?.querySelector('button[title="Export video, GIF or WebM"]') ?? null),
      inspector: R(inspector),
      timeline: R(timeline),
      toolbar: R(toolbar),
      toolbarScrollX: toolbar ? toolbar.scrollWidth - toolbar.clientWidth : 0,
      timelineOutside: outside(tlButtons),
      fitBtn: tlButtons.find((b) => b.name === 'Fit timeline to window')?.r ?? null,
      canvas: R(canvas),
      exportDialog: exportDialogEl ? {
        ...(R(exportDialogEl) as Box),
        scrollH: exportDialogEl.scrollHeight, clientH: exportDialogEl.clientHeight,
        scrollW: exportDialogEl.scrollWidth, clientW: exportDialogEl.clientWidth,
      } : null,
      projectMenu: projectMenuEl ? {
        ...(R(projectMenuEl) as Box),
        scrollH: projectMenuEl.scrollHeight, clientH: projectMenuEl.clientHeight,
      } : null,
    };
  });
}

async function assertEditorLayout(page: Page, width: number, height: number): Promise<void> {
  const r = await layoutReport(page);
  expect(r.vw, 'viewport width').toBe(width);
  expect(r.vh, 'viewport height').toBe(height);
  expect(r.doc.w, 'document scrollWidth must not exceed viewport').toBeLessThanOrEqual(width);
  expect(r.doc.h, 'document scrollHeight must not exceed viewport').toBeLessThanOrEqual(height);
  expect(r.root, 'root element').not.toBeNull();
  expect(r.root!.w, 'root horizontal overflow').toBeLessThanOrEqual(r.root!.cw + 1);
  expect(r.root!.h, 'root vertical overflow').toBeLessThanOrEqual(r.root!.ch + 1);
  expect(r.topbar, 'top bar').not.toBeNull();
  expect(r.topbar!.l).toBeGreaterThanOrEqual(-0.5);
  expect(r.topbar!.r).toBeLessThanOrEqual(width + 0.5);
  expect(r.topbar!.h, 'top bar height').toBeCloseTo(44, 0);
  expect(r.topbarScrollX, 'top bar horizontal overflow').toBeLessThanOrEqual(1);
  expect(r.topbarOutside, 'top bar controls outside the viewport').toEqual([]);
  expect(r.exportBtn, 'top bar Export button').not.toBeNull();
  expect(r.exportBtn!.r).toBeLessThanOrEqual(width + 0.5);
  if (process.platform === 'win32') {
    // Leave room for the Windows titleBarOverlay window controls (top-right, 44 px tall).
    expect(r.exportBtn!.r, 'Export button must clear the Windows window-controls overlay').toBeLessThanOrEqual(width - 138);
  }
  expect(r.inspector, 'inspector panel').not.toBeNull();
  expect(r.inspector!.l).toBeGreaterThanOrEqual(0);
  expect(r.inspector!.r).toBeLessThanOrEqual(width + 0.5);
  expect(r.inspector!.t).toBeGreaterThanOrEqual(r.topbar!.b - 1);
  expect(r.inspector!.b).toBeLessThanOrEqual(r.timeline!.t + 0.5);
  expect(r.timeline, 'timeline panel').not.toBeNull();
  expect(r.timeline!.l).toBeGreaterThanOrEqual(-0.5);
  expect(r.timeline!.r).toBeLessThanOrEqual(width + 0.5);
  expect(r.timeline!.b).toBeLessThanOrEqual(height + 0.5);
  expect(r.toolbarScrollX, 'timeline toolbar horizontal overflow').toBeLessThanOrEqual(1);
  expect(r.timelineOutside, 'timeline toolbar controls outside the viewport').toEqual([]);
  expect(r.fitBtn, 'timeline Fit button').not.toBeNull();
  expect(r.fitBtn!.r).toBeLessThanOrEqual(width + 0.5);
  expect(r.canvas, 'preview canvas').not.toBeNull();
  expect(r.canvas!.w).toBeGreaterThan(240);
  expect(r.canvas!.h).toBeGreaterThan(135);
  expect(r.canvas!.l).toBeGreaterThanOrEqual(0);
  expect(r.canvas!.r).toBeLessThanOrEqual(r.inspector!.l + 0.5);
  expect(r.canvas!.t).toBeGreaterThanOrEqual(r.topbar!.b - 0.5);
  expect(r.canvas!.b).toBeLessThanOrEqual(r.timeline!.t + 0.5);
}

async function assertDialogLayout(page: Page, width: number, height: number): Promise<void> {
  const r = await layoutReport(page);
  expect(r.exportDialog, 'export dialog box').not.toBeNull();
  const d = r.exportDialog!;
  expect(d.l, 'dialog left').toBeGreaterThanOrEqual(0);
  expect(d.t, 'dialog top').toBeGreaterThanOrEqual(0);
  expect(d.r, 'dialog right').toBeLessThanOrEqual(width);
  expect(d.b, 'dialog bottom').toBeLessThanOrEqual(height);
  expect(d.scrollH - d.clientH, 'export dialog must not need vertical scrolling').toBeLessThanOrEqual(1);
  expect(d.scrollW - d.clientW, 'export dialog must not need horizontal scrolling').toBeLessThanOrEqual(1);
  const dialog = page.getByTestId('export-dialog');
  const btn = dialog.getByRole('button', { name: /^Export (MP4|WEBM|GIF)$/ });
  const btnBox = await btn.boundingBox();
  expect(btnBox, 'Export submit button box').not.toBeNull();
  expect(btnBox!.x).toBeGreaterThanOrEqual(d.l);
  expect(btnBox!.x + btnBox!.width).toBeLessThanOrEqual(d.r + 0.5);
  expect(btnBox!.y).toBeGreaterThanOrEqual(d.t);
  expect(btnBox!.y + btnBox!.height).toBeLessThanOrEqual(d.b + 0.5);
}

function toastWith(page: Page, text: string | RegExp): Locator {
  return page.locator('[role="status"]').filter({ hasText: text });
}

test.beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  tmpRoot = mkdtempSync(join(tmpdir(), 'cursorflow-e2e-'));
  dataDir = join(tmpRoot, 'data');
  mkdirSync(dataDir, { recursive: true });
  app = await electron.launch({
    args: ['.'],
    cwd: ROOT,
    timeout: 60_000,
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: '',
      CURSORFLOW_USER_DATA_DIR: join(tmpRoot, 'userData'),
      CURSORFLOW_DATA_DIR: dataDir,
      CURSORFLOW_QSV_FAULT: '',
      ELECTRON_ENABLE_LOGGING: '0',
    },
  });
  app.process().stderr?.on('data', (chunk) => mainStderr.push(String(chunk)));
  page = await app.firstWindow();
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  await page.waitForLoadState('domcontentloaded');
  await expect(page.getByRole('button', { name: 'Load Sample Project' })).toBeVisible();
  await setViewport(page, 1280, 720);
  await page.getByRole('button', { name: 'Load Sample Project' }).click();
  await expect(page.getByTestId('busy-pill')).toBeVisible();
  await expect(page.getByTestId('busy-pill')).toHaveCount(0, { timeout: 120_000 });
  await expect(page.getByTestId('preview-canvas')).toBeVisible();
  // App info (encoder probe cache) resolves independently of the project load.
  await expect(page.getByTestId('topbar').locator('.chip').first()).toContainText(/QSV|x264/, { timeout: 30_000 });
  await page.waitForTimeout(600);
});

test.afterAll(async () => {
  try {
    if (app) await app.close();
  } catch { /* ignore */ }
  try {
    if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
  } catch { /* ignore */ }
  if (errors.length) console.error(`[e2e] renderer errors:\n${errors.join('\n')}`);
  if (mainStderr.length) {
    const tail = mainStderr.join('').split(/\r?\n/).filter(Boolean).slice(-25).join('\n');
    if (tail) console.error(`[e2e] main stderr tail:\n${tail}`);
  }
  expect(errors, 'renderer pageerror / console.error messages').toEqual([]);
});

test('loads the Sample Demo and renders a non-trivial WebGL2 preview', async () => {
  await expect(page).toHaveTitle('CursorFlow');
  await expect(page.getByLabel('Project name')).toHaveValue('Sample Demo');
  await expect(page.getByTestId('topbar').getByRole('button', { name: 'Export', exact: true })).toBeEnabled();
  const inspector = page.getByTestId('inspector');
  for (const tab of ['Background', 'Zoom & Motion', 'Cursor', 'Audio', 'Webcam', 'Keystrokes']) {
    await expect(inspector.getByRole('button', { name: tab, exact: true })).toBeVisible();
  }
  await expect(page.getByTestId('zoom-block')).toHaveCount(3);
  await expect(page.getByTestId('clip-block')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Timeline', exact: true })).toContainText('00:06.00');

  const stats = await stableSample(page);
  console.log(`[e2e] preview sample: canvas ${stats.canvasW}×${stats.canvasH}, mean ${stats.mean.toFixed(1)}, variance ${stats.variance.toFixed(1)}, luminance ${stats.minLum.toFixed(0)}–${stats.maxLum.toFixed(0)}, colors ${stats.colors}`);
  expect(stats.canvasW).toBe(1280);
  expect(stats.canvasH).toBe(720);
  // Real rendered content: wide luminance range, many quantized colors, high pixel variance.
  expect(stats.variance, 'WebGL preview pixel variance').toBeGreaterThan(300);
  expect(stats.maxLum - stats.minLum, 'luminance range').toBeGreaterThan(110);
  expect(stats.colors, 'quantized color count').toBeGreaterThan(40);
});

test('timeline scrub, playback and frame stepping move the playhead', async () => {
  await fitTimeline(page);
  await scrubTo(page, 0.15);
  const early = await stableSample(page);
  await scrubTo(page, 4.1);
  const late = await stableSample(page);
  const frac = changedFraction(early.raw, late.raw);
  console.log(`[e2e] scrub 0.15s → 4.1s changed ${(frac * 100).toFixed(1)}% sampled pixels`);
  expect(frac, 'scrubbing to a different time must repaint the preview').toBeGreaterThan(0.03);

  // Play / pause transport.
  await scrubTo(page, 0.2);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.waitForTimeout(480);
  const during = await clockSeconds(page);
  expect(during, 'playhead advances while playing').toBeGreaterThan(0.45);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  const pausedAt = await clockSeconds(page);
  await page.waitForTimeout(260);
  expect(Math.abs((await clockSeconds(page)) - pausedAt), 'playhead stops when paused').toBeLessThanOrEqual(0.02);

  // Keyboard frame step and Home.
  await press(page, 'ArrowRight');
  expect(await clockSeconds(page), 'ArrowRight steps one output frame').toBeGreaterThanOrEqual(pausedAt + 0.01);
  await press(page, 'Home');
  expect(await clockSeconds(page), 'Home jumps to 0').toBeLessThanOrEqual(0.02);
  await fitTimeline(page);
});

test('Background tab: mesh presets and every visual slider repaint the preview', async () => {
  await fitTimeline(page);
  await undoAll(page);
  await scrubTo(page, 1.0);
  await openTab(page, 'Background');

  await expectCanvasChange(page, 'mesh preset → Paper', async () => {
    await page.getByLabel('Paper mesh background').click();
  }, 0.03);

  await expectCanvasChange(page, 'Padding slider → 15%', async () => {
    await pressSliderKey(page, 'Padding · screen inset', 'End');
    await expect(page.getByLabel('Padding · screen inset')).toHaveValue('15');
  }, 0.006);

  await expectCanvasChange(page, 'Corner radius slider → 64 px', async () => {
    await pressSliderKey(page, 'Corner radius', 'End');
    await expect(page.getByLabel('Corner radius')).toHaveValue('64');
  }, 0.002);

  await expectCanvasChange(page, 'Shadow opacity slider → 100%', async () => {
    await pressSliderKey(page, 'Shadow opacity', 'End');
    await expect(page.getByLabel('Shadow opacity')).toHaveValue('100');
  }, 0.002);

  await expectCanvasChange(page, 'Shadow blur scale slider → 3×', async () => {
    await pressSliderKey(page, 'Shadow blur scale', 'End');
    await expect(page.getByLabel('Shadow blur scale')).toHaveValue('3');
  }, 0.001);

  await expectCanvasChange(page, 'Inner glass border toggle', async () => {
    await page.getByRole('switch', { name: 'Inner glass border' }).click();
    await expect(page.getByRole('switch', { name: 'Inner glass border' })).toHaveAttribute('aria-checked', 'false');
  }, 0.0004);

  await undoAll(page);
  await expect(page.getByLabel('Padding · screen inset')).toHaveValue('5.5');
});

test('Zoom & Motion tab: zoom depth, spring and motion blur sliders repaint the preview', async () => {
  await fitTimeline(page);
  await undoAll(page);
  await scrubTo(page, 1.0);
  const firstZoom = page.getByTestId('zoom-block').first();
  await firstZoom.click({ position: { x: 60, y: 14 } });
  await expect(page.getByTestId('inspector').getByRole('button', { name: 'Zoom & Motion', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Zoom depth', { exact: true })).toHaveValue('2');

  await expectCanvasChange(page, 'Zoom depth slider → 3.50×', async () => {
    await pressSliderKey(page, 'Zoom depth', 'End');
    await expect(page.getByLabel('Zoom depth', { exact: true })).toHaveValue('3.5');
  }, 0.02);

  // Custom spring sliders only enable for a custom spring; test them at the transient zoom-in moment.
  await scrubTo(page, 0.24);
  await firstZoom.click({ position: { x: 60, y: 14 } });
  await page.getByRole('button', { name: 'Custom', exact: true }).click();
  await expect(page.getByLabel('Custom stiffness', { exact: true })).toBeEnabled();
  await expectCanvasChange(page, 'Custom stiffness slider → 900', async () => {
    await pressSliderKey(page, 'Custom stiffness', 'End');
    await expect(page.getByLabel('Custom stiffness', { exact: true })).toHaveValue('900');
  }, 0.0003);
  await expectCanvasChange(page, 'Custom damping slider → 120', async () => {
    await pressSliderKey(page, 'Custom damping', 'End');
    await expect(page.getByLabel('Custom damping', { exact: true })).toHaveValue('120');
  }, 0.0003);

  // Follow-cursor switch wiring (camera target mode).
  const follow = page.getByRole('switch', { name: 'Follow cursor' });
  await expect(follow).toHaveAttribute('aria-checked', 'true');
  await follow.click();
  await expect(follow).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByLabel('Follow dead-zone', { exact: true })).toBeDisabled();
  await follow.click();
  await expect(follow).toHaveAttribute('aria-checked', 'true');

  // Camera defaults: motion blur shutter at a moving-camera moment.
  await expectCanvasChange(page, 'Motion blur shutter slider → 0%', async () => {
    await pressSliderKey(page, 'Motion blur shutter', 'Home');
    await expect(page.getByLabel('Motion blur shutter', { exact: true })).toHaveValue('0');
  }, 0.0003);

  // Selecting from the Automatic zooms list mirrors timeline selection.
  await page.getByRole('button', { name: /0\.07 – 2\.41 s/ }).click();
  await expect(page.getByLabel('Zoom depth', { exact: true })).toBeVisible();

  await undoAll(page);
});

test('Cursor tab: pack, size and smoothing sliders repaint the preview', async () => {
  await fitTimeline(page);
  await undoAll(page);
  await scrubTo(page, 1.45);
  await openTab(page, 'Cursor');

  await expectCanvasChange(page, 'Cursor pack → Dark', async () => {
    const pack = page.getByTestId('inspector').getByRole('button', { name: 'Dark', exact: true });
    await pack.click();
    await expect(pack).toHaveAttribute('aria-pressed', 'true');
  }, 0.0001);

  await expectCanvasChange(page, 'Cursor size slider → 3.00×', async () => {
    await pressSliderKey(page, 'Cursor size', 'End');
    await expect(page.getByLabel('Cursor size', { exact: true })).toHaveValue('3');
  }, 0.001);

  await expectCanvasChange(page, 'Smoothing slider → 100%', async () => {
    await pressSliderKey(page, 'Smoothing', 'End');
    await expect(page.getByLabel('Smoothing', { exact: true })).toHaveValue('100');
  }, 0.0002);

  // Scrub to just after the 1.06 s click so its ripple ring is on screen, then toggle ripples off.
  await scrubTo(page, 1.2);
  await expect(page.getByRole('switch', { name: 'Click ripple' })).toHaveAttribute('aria-checked', 'true');
  await expectCanvasChange(page, 'Click ripple toggle → off (1.2 s ripple disappears)', async () => {
    await page.getByRole('switch', { name: 'Click ripple' }).click();
    await expect(page.getByRole('switch', { name: 'Click ripple' })).toHaveAttribute('aria-checked', 'false');
  }, 0.0002);

  await undoAll(page);
});

test('Webcam and Keystrokes tabs: PiP, HUD duration and toggles repaint the preview', async () => {
  await fitTimeline(page);
  await undoAll(page);
  await scrubTo(page, 0.95);
  await openTab(page, 'Webcam');
  await expect(page.getByRole('switch', { name: 'Show webcam PiP' })).toHaveAttribute('aria-checked', 'true');

  await expectCanvasChange(page, 'PiP size slider → 35%', async () => {
    await pressSliderKey(page, 'PiP size', 'End');
    await expect(page.getByLabel('PiP size', { exact: true })).toHaveValue('35');
  }, 0.001);

  await expectCanvasChange(page, 'Show webcam PiP toggle → off', async () => {
    await page.getByRole('switch', { name: 'Show webcam PiP' }).click();
    await expect(page.getByRole('switch', { name: 'Show webcam PiP' })).toHaveAttribute('aria-checked', 'false');
  }, 0.002);

  // Keystroke HUD: at 2.24 s the latest key is Ctrl+K at 0.66 s (age 1.58 s). With the default
  // 1.5 s display duration it has already expired; extending the duration to 5 s reveals it.
  await scrubTo(page, 2.24);
  await openTab(page, 'Keystrokes');
  const inspector = page.getByTestId('inspector');
  await expect(inspector.getByText('Ctrl+Shift+P', { exact: true })).toBeVisible();
  await expect(inspector.getByText('Key combos in telemetry', { exact: true }).locator('..')).toContainText('4');

  await expectCanvasChange(page, 'HUD display duration slider → 5.0 s', async () => {
    await pressSliderKey(page, 'Display duration', 'End');
    await expect(page.getByLabel('Display duration', { exact: true })).toHaveValue('5');
  }, 0.0002);

  await expectCanvasChange(page, 'HUD position → top of frame', async () => {
    await page.getByRole('radiogroup', { name: 'Keystroke HUD position' }).getByRole('radio', { name: 'Top of frame' }).click();
    await expect(page.getByRole('radio', { name: 'Top of frame' })).toHaveAttribute('aria-checked', 'true');
  }, 0.0005);

  await expectCanvasChange(page, 'Show keystrokes toggle → off (HUD hides)', async () => {
    await page.getByRole('switch', { name: 'Show keystrokes' }).click();
    await expect(page.getByRole('switch', { name: 'Show keystrokes' })).toHaveAttribute('aria-checked', 'false');
  }, 0.0005);

  await expectCanvasChange(page, 'Show keystrokes toggle → on (HUD returns)', async () => {
    await page.getByRole('switch', { name: 'Show keystrokes' }).click();
    await expect(page.getByRole('switch', { name: 'Show keystrokes' })).toHaveAttribute('aria-checked', 'true');
  }, 0.0005);

  await expectCanvasChange(page, 'Display duration slider → 0.5 s (HUD hides)', async () => {
    await pressSliderKey(page, 'Display duration', 'Home');
    await expect(page.getByLabel('Display duration', { exact: true })).toHaveValue('0.5');
  }, 0.0005);

  await undoAll(page);
});

test('Audio tab: sliders and mute controls update the mix state (audio-only, canvas unchanged)', async () => {
  await fitTimeline(page);
  await undoAll(page);
  await scrubTo(page, 1.0);
  await openTab(page, 'Audio');
  const before = await stableSample(page);
  const inspector = page.getByTestId('inspector');

  await pressSliderKey(page, 'System volume', 'End', inspector);
  await expect(inspector.getByLabel('System volume', { exact: true })).toHaveValue('200');
  await expect(inspector.getByText('200%', { exact: true })).toBeVisible();
  const muteSys = inspector.getByRole('button', { name: 'Mute system audio' });
  await muteSys.click();
  await expect(inspector.getByRole('button', { name: 'Unmute system audio' })).toBeVisible();
  await expect(inspector.getByLabel('System volume', { exact: true })).toBeDisabled();
  await inspector.getByRole('button', { name: 'Unmute system audio' }).click();

  await pressSliderKey(page, 'Microphone volume', 'End', inspector);
  await expect(inspector.getByLabel('Microphone volume', { exact: true })).toHaveValue('200');
  const gate = inspector.getByRole('switch', { name: 'Noise gate' });
  await expect(gate).toHaveAttribute('aria-checked', 'true');
  await gate.click();
  await expect(gate).toHaveAttribute('aria-checked', 'false');
  await expect(inspector.getByLabel('Gate threshold', { exact: true })).toBeDisabled();
  await gate.click();
  await pressSliderKey(page, 'Gate threshold', 'Home', inspector);
  await expect(inspector.getByLabel('Gate threshold', { exact: true })).toHaveValue('0.0005');
  await expect(inspector.getByText('Gate threshold', { exact: true }).locator('..')).toContainText('0.0005');

  const after = await stableSample(page);
  expect(after.hash, 'audio controls must not repaint the video preview').toBe(before.hash);
  await undoAll(page);
});

test('timeline editing: Z adds a zoom, drag/resize shows tooltips, S splits, undo/redo restore', async () => {
  await fitTimeline(page);
  await undoAll(page);
  const zooms = page.getByTestId('zoom-block');
  const clips = page.getByTestId('clip-block');
  await expect(zooms).toHaveCount(3);
  await expect(clips).toHaveCount(1);

  // Z-add in a gap between auto zooms (2.41–2.60 s).
  await scrubTo(page, 2.5);
  await press(page, 'z');
  await expect(zooms).toHaveCount(4);
  await expect(toastWith(page, 'Zoom block added at playhead')).toBeVisible();
  await expect(page.getByText(/Zoom · 2\.00×/).first()).toBeVisible();
  await press(page, 'Control+z');
  await expect(zooms).toHaveCount(3);
  await press(page, 'Control+Shift+Z');
  await expect(zooms).toHaveCount(4);
  await press(page, 'Control+z');
  await expect(zooms).toHaveCount(3);

  // S-split at 3.0 s.
  await scrubTo(page, 3.0);
  await press(page, 's');
  await expect(clips).toHaveCount(2);
  await expect(toastWith(page, 'Clip split at playhead')).toBeVisible();
  await press(page, 'Control+z');
  await expect(clips).toHaveCount(1);
  await press(page, 'Control+Shift+Z');
  await expect(clips).toHaveCount(2);
  await press(page, 'Control+z');
  await expect(clips).toHaveCount(1);

  // Drag-resize the first zoom block's right edge; tooltip appears live and then disappears.
  const first = zooms.first();
  const originalTitle = await first.getAttribute('title');
  const grip = first.locator('.tl-grip[title="Resize zoom end"]');
  const gb = await grip.boundingBox();
  if (!gb) throw new Error('resize grip not visible');
  await page.mouse.move(gb.x + gb.width / 2, gb.y + gb.height / 2);
  await page.mouse.down();
  await page.mouse.move(gb.x + gb.width / 2 + 48, gb.y + gb.height / 2 - 12, { steps: 6 });
  const tip = page.getByTestId('drag-tip');
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('Zoom end');
  await expect(tip).toContainText('s');
  const tipText = (await tip.innerText()).replace(/\s+/g, ' ');
  console.log(`[e2e] drag-resize tooltip: ${tipText}`);
  await page.mouse.up();
  await expect(tip).toHaveCount(0);
  const resizedTitle = await first.getAttribute('title');
  expect(resizedTitle).not.toBe(originalTitle);
  // Undo restores the zoom block exactly.
  await press(page, 'Control+z');
  await expect(first).toHaveAttribute('title', originalTitle ?? '');

  // Move drag also shows its live tooltip; undo restores.
  const blockBox = await first.boundingBox();
  if (!blockBox) throw new Error('zoom block not visible');
  await page.mouse.move(blockBox.x + blockBox.width * 0.5, blockBox.y + blockBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(blockBox.x + blockBox.width * 0.5 + 36, blockBox.y + blockBox.height / 2 - 8, { steps: 5 });
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('Move zoom');
  await page.mouse.up();
  await expect(tip).toHaveCount(0);
  expect(await first.getAttribute('title')).not.toBe(originalTitle);
  await press(page, 'Control+z');
  await expect(first).toHaveAttribute('title', originalTitle ?? '');

  // Ctrl+wheel zooms the timeline around the cursor; Fit restores the whole view.
  const zoomSlider = page.getByLabel('Timeline zoom', { exact: true });
  const initialZoom = Number(await zoomSlider.inputValue());
  const lanes = await page.getByTestId('timeline-lanes').boundingBox();
  if (!lanes) throw new Error('timeline lanes not visible');
  await page.mouse.move(lanes.x + 320, lanes.y + 60);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -420);
  await page.keyboard.up('Control');
  await page.waitForTimeout(250);
  const zoomed = Number(await zoomSlider.inputValue());
  console.log(`[e2e] Ctrl+wheel timeline zoom ${initialZoom} → ${zoomed} px/s`);
  expect(zoomed).toBeGreaterThan(initialZoom + 40);
  const zoomedBox = await zooms.first().boundingBox();
  expect(zoomedBox!.width).toBeGreaterThan(blockBox.width * 1.2);
  await fitTimeline(page);
  await expect(zooms).toHaveCount(3);
  await expect(clips).toHaveCount(1);
  await undoAll(page);
});

test('Project menu and Export modal wiring with zero overflow at 1280×720 and 1920×1080', async () => {
  await undoAll(page);
  const sizes: Array<[number, number]> = [[1280, 720], [1920, 1080]];
  for (const [width, height] of sizes) {
    await setViewport(page, width, height);
    await fitTimeline(page);
    await expect(page.getByRole('region', { name: 'Timeline', exact: true })).toContainText('00:06.00');
    await assertEditorLayout(page, width, height);

    // ── Project menu ──
    await page.getByRole('button', { name: 'Project', exact: true }).click();
    const menu = page.getByRole('menu', { name: 'Project menu' });
    await expect(menu).toBeVisible();
    const items = menu.getByRole('menuitem');
    await expect(items.filter({ hasText: 'Open project' })).toBeVisible();
    await expect(items.filter({ hasText: 'Save as' })).toBeVisible();
    await expect(items.filter({ hasText: 'Close project' })).toBeVisible();
    await expect(menu).toContainText('Sample Demo.cflow');
    const m = (await layoutReport(page)).projectMenu;
    expect(m, 'Project menu box').not.toBeNull();
    expect(m!.l).toBeGreaterThanOrEqual(0);
    expect(m!.t).toBeGreaterThanOrEqual(0);
    expect(m!.r).toBeLessThanOrEqual(width);
    expect(m!.b).toBeLessThanOrEqual(height);
    expect(m!.scrollH - m!.clientH, 'Project menu vertical overflow').toBeLessThanOrEqual(1);

    // Save via menu closes the menu and persists the bundle.
    await items.filter({ hasText: /Save/ }).first().click();
    await expect(menu).toHaveCount(0);
    await expect(toastWith(page, 'Project saved')).toBeVisible();
    await expect.poll(() => existsSync(join(dataDir, 'Projects', 'Sample Demo.cflow', 'project.json'))).toBe(true);
    // Keep the 1920×1080 export-modal screenshot free of the transient "Project saved" toast.
    if (width === 1920) await expect(toastWith(page, 'Project saved')).toHaveCount(0, { timeout: 8000 });

    // Escape closes the menu.
    await page.getByRole('button', { name: 'Project', exact: true }).click();
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    // ── Export modal ──
    if (width === 1280) {
      await page.getByTestId('topbar').getByRole('button', { name: 'Export', exact: true }).click();
    } else {
      await press(page, 'Control+e');
    }
    const dialog = page.getByRole('dialog', { name: 'Export project' });
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('export-output-path')).toContainText(/Sample Demo-\d{8}-\d{6}\.mp4$/);
    await page.waitForTimeout(250);
    if (width === 1920) {
      // Documentation screenshot: show the default production-style Documents path instead of the
      // isolated temp data root used by the E2E run, then restore the real text for assertions.
      const pathEl = page.getByTestId('export-output-path');
      const realPath = (await pathEl.innerText()).trim();
      const fileName = /(Sample Demo-\d{8}-\d{6}\.mp4)$/.exec(realPath)?.[1] || 'Sample Demo.mp4';
      const display = `~/Documents/CursorFlow/Exports/${fileName}`;
      const previous = await pathEl.evaluate((el, text) => { const prev = el.textContent; el.textContent = text; return prev; }, display);
      await page.screenshot({ path: join(SHOTS, 'export-modal.png') });
      await pathEl.evaluate((el, prev) => { el.textContent = prev; }, previous ?? realPath);
    }
    await assertDialogLayout(page, width, height);

    const pressed = (re: RegExp) => dialog.locator('button[aria-pressed]').filter({ hasText: re });
    const radio = (group: string, name: string) => dialog.getByRole('radiogroup', { name: group }).getByRole('radio', { name, exact: true });
    const submit = dialog.getByRole('button', { name: /^Export (MP4|WEBM|GIF)$/ });

    // Defaults: MP4, 1080p, 60 fps, 16:9, Standard, Auto.
    await expect(pressed(/^MP4/)).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByText('1920 × 1080', { exact: true })).toBeVisible();
    await expect(radio('Export frame rate', '60 fps')).toHaveAttribute('aria-checked', 'true');
    await expect(radio('Export aspect ratio', '16:9')).toHaveAttribute('aria-checked', 'true');
    await expect(radio('Export quality', 'Standard')).toHaveAttribute('aria-checked', 'true');
    await expect(radio('Video encoder', 'Auto')).toHaveAttribute('aria-checked', 'true');
    await expect(dialog).toContainText('System 75%');
    await expect(dialog).toContainText('Microphone 70%');
    await expect(dialog).toContainText('mixed to AAC 48 kHz');
    await expect(submit).toHaveText('Export MP4');

    // Format switching rewires the path, submit label and encoder controls.
    await pressed(/^WebM/).click();
    await expect(pressed(/^WebM/)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('export-output-path')).toContainText(/\.webm$/);
    await expect(submit).toHaveText('Export WEBM');
    await expect(radio('Video encoder', 'Auto')).toBeDisabled();
    await expect(dialog).toContainText('mixed to Opus 48 kHz');
    await assertDialogLayout(page, width, height);

    await pressed(/^GIF/).click();
    await expect(page.getByTestId('export-output-path')).toContainText(/\.gif$/);
    await expect(submit).toHaveText('Export GIF');
    await expect(dialog).toContainText('two-pass palettegen/paletteuse · no audio');
    await assertDialogLayout(page, width, height);

    await pressed(/^MP4/).click();
    await expect(page.getByTestId('export-output-path')).toContainText(/\.mp4$/);
    await expect(submit).toHaveText('Export MP4');
    await expect(radio('Video encoder', 'Auto')).toBeEnabled();

    // Resolution / aspect / fps / quality / encoder wiring.
    await pressed(/^720p/).click();
    await expect(dialog.getByText('1280 × 720', { exact: true })).toBeVisible();
    await pressed(/^4K/).click();
    await expect(dialog.getByText('3840 × 2160', { exact: true })).toBeVisible();
    await radio('Export aspect ratio', '9:16').click();
    await expect(dialog.getByText('2160 × 3840', { exact: true })).toBeVisible();
    await radio('Export aspect ratio', '1:1').click();
    await expect(dialog.getByText('2160 × 2160', { exact: true })).toBeVisible();
    await radio('Export aspect ratio', '16:9').click();
    await pressed(/^720p/).click();
    await expect(dialog.getByText('1280 × 720', { exact: true })).toBeVisible();
    await radio('Export frame rate', '30 fps').click();
    await expect(radio('Export frame rate', '30 fps')).toHaveAttribute('aria-checked', 'true');
    await radio('Export quality', 'High').click();
    await expect(radio('Export quality', 'High')).toHaveAttribute('aria-checked', 'true');
    const qsv = radio('Video encoder', 'QSV');
    if (await qsv.isDisabled()) {
      await expect(qsv).toHaveAttribute('title', /probe failed/i);
    } else {
      await qsv.click();
      await expect(qsv).toHaveAttribute('aria-checked', 'true');
    }
    await radio('Video encoder', 'x264').click();
    await expect(radio('Video encoder', 'x264')).toHaveAttribute('aria-checked', 'true');
    await radio('Video encoder', 'Auto').click();
    await expect(radio('Video encoder', 'Auto')).toHaveAttribute('aria-checked', 'true');
    await assertDialogLayout(page, width, height);

    // Close with Escape; the modal resets to defaults on next open.
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.getByTestId('topbar').getByRole('button', { name: 'Export', exact: true }).click();
    await expect(dialog).toBeVisible();
    await expect(pressed(/^MP4/)).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByText('1920 × 1080', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close export dialog' }).click();
    await expect(dialog).toHaveCount(0);
  }
});

test('exports an MP4 end-to-end through the Export modal', async () => {
  await setViewport(page, 1280, 720);
  await fitTimeline(page);
  await scrubTo(page, 1.0);
  await page.getByTestId('topbar').getByRole('button', { name: 'Export', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export project' });
  await expect(dialog).toBeVisible();
  const pressed = (re: RegExp) => dialog.locator('button[aria-pressed]').filter({ hasText: re });
  const radio = (group: string, name: string) => dialog.getByRole('radiogroup', { name: group }).getByRole('radio', { name, exact: true });

  // Fast deterministic configuration: 720p @ 30 fps, MP4 auto encoder (WebCodecs fast path).
  await pressed(/^720p/).click();
  await radio('Export frame rate', '30 fps').click();
  await expect(page.getByTestId('export-output-path')).toContainText(/\.mp4$/);
  await assertDialogLayout(page, 1280, 720);

  await dialog.getByRole('button', { name: 'Export MP4' }).click();
  await expect(dialog.getByText('Exporting MP4 · 1280×720 @ 30 fps')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Cancel export/ })).toBeVisible();
  await expect(dialog.getByText('Your video is ready')).toBeVisible({ timeout: 180_000 });

  const savedPath = (await page.getByTestId('export-saved-path').innerText()).trim();
  console.log(`[e2e] UI export saved to ${savedPath}`);
  expect(savedPath.toLowerCase().endsWith('.mp4')).toBe(true);
  expect(savedPath.startsWith(dataDir), 'export lands under the isolated data root').toBe(true);
  expect(existsSync(savedPath), 'exported file exists').toBe(true);
  expect(statSync(savedPath).size, 'exported file size').toBeGreaterThan(50_000);
  const statBoxes = dialog.locator('div.grid-cols-4 > div');
  await expect(statBoxes.filter({ hasText: 'Encoder' })).toContainText(/h264_webcodecs|libx264/);
  await expect(statBoxes.filter({ hasText: 'File size' })).not.toContainText('0 KB');
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('captures the documentation screenshots at 1920×1080', async () => {
  await setViewport(page, 1920, 1080);
  await undoAll(page);
  await fitTimeline(page);
  await scrubTo(page, 1.05);
  await openTab(page, 'Zoom & Motion');
  // Save once so the "unsaved changes" dot disappears; wait for the toast to clear.
  await press(page, 'Control+s');
  await expect(toastWith(page, 'Project saved')).toBeVisible();
  await expect(toastWith(page, 'Project saved')).toHaveCount(0, { timeout: 8000 });
  await page.waitForTimeout(150);

  await page.screenshot({ path: join(SHOTS, 'studio-editor.png') });

  // Zoomed timeline with a live resize tooltip.
  await setRange(page, page.getByLabel('Timeline zoom', { exact: true }), 260);
  await page.waitForTimeout(250);
  const first = page.getByTestId('zoom-block').first();
  const grip = first.locator('.tl-grip[title="Resize zoom end"]');
  const gb = await grip.boundingBox();
  if (!gb) throw new Error('resize grip not visible for timeline-zoom screenshot');
  await page.mouse.move(gb.x + gb.width / 2, gb.y + gb.height / 2);
  await page.mouse.down();
  await page.mouse.move(gb.x + gb.width / 2 + 34, gb.y + gb.height / 2 - 26, { steps: 6 });
  await expect(page.getByTestId('drag-tip')).toBeVisible();
  await expect(page.getByTestId('drag-tip')).toContainText('Zoom end');
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(SHOTS, 'timeline-zoom.png') });
  await page.mouse.up();
  await expect(page.getByTestId('drag-tip')).toHaveCount(0);
  await press(page, 'Control+z');
  await undoAll(page);
  await fitTimeline(page);

  for (const name of ['studio-editor.png', 'timeline-zoom.png', 'export-modal.png']) {
    const file = join(SHOTS, name);
    expect(existsSync(file), `${name} exists`).toBe(true);
    expect(statSync(file).size, `${name} is non-empty`).toBeGreaterThan(20_000);
  }

  // Re-check the default editor layout after the screenshot pass.
  await setViewport(page, 1280, 720);
  await assertEditorLayout(page, 1280, 720);
});

test('no pageerror or console.error was emitted during the whole session', async () => {
  expect(errors, 'renderer pageerror / console.error messages').toEqual([]);
});
