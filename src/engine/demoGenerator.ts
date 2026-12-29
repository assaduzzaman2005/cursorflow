// Sample Demo generator: paints a synthetic 6 s 1920×1080@60 UI session, records it with
// MediaRecorder (cursorless raw footage), synthesizes system + mic WAV tracks and telemetry,
// writes the .cflow bundle and returns the loaded bundle.
import type { ProjectBundle } from '../shared/ipc';
import { encodeWav } from './wav';
import {
  DEMO_CLICK_TIMES, DEMO_DURATION, DEMO_FPS, DEMO_HEIGHT, DEMO_KEY_TIMES, DEMO_SAMPLE_RATE, DEMO_TARGETS,
  DEMO_WIDTH, buildDemoProject, buildDemoTelemetry, demoPointerAt, synthesizeDemoAudio,
} from './demoContent';

export interface DemoProgress {
  phase: 'preparing' | 'recording' | 'synthesizing' | 'writing' | 'done';
  progress: number; // 0..1
  detail?: string;
}

const FONT_SANS = '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif';
const FONT_MONO = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace';

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function clamp01(v: number): number { return Math.min(1, Math.max(0, v)); }
function smooth(p: number): number { const t = clamp01(p); return t * t * (3 - 2 * t); }
function mix(a: number, b: number, k: number): number { return a + (b - a) * k; }
function easeOut(p: number): number { const t = clamp01(p); return 1 - Math.pow(1 - t, 3); }

function txt(
  ctx: CanvasRenderingContext2D, s: string, x: number, y: number,
  size: number, weight: number | string, color: string,
  opts: { align?: CanvasTextAlign; baseline?: CanvasTextBaseline; mono?: boolean; spacing?: number } = {},
): void {
  ctx.save();
  ctx.font = `${weight} ${size}px ${opts.mono ? FONT_MONO : FONT_SANS}`;
  ctx.fillStyle = color;
  ctx.textAlign = opts.align || 'left';
  ctx.textBaseline = opts.baseline || 'middle';
  if (opts.spacing) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${opts.spacing}px`;
  ctx.fillText(s, x, y);
  ctx.restore();
}

function softShadow(ctx: CanvasRenderingContext2D, blur: number, dy: number, color = 'rgba(15,23,42,0.08)'): void {
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetY = dy;
  ctx.shadowOffsetX = 0;
}

function noShadow(ctx: CanvasRenderingContext2D): void {
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.shadowOffsetX = 0;
}

function drawNavIcon(ctx: CanvasRenderingContext2D, kind: number, cx: number, cy: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (kind === 0) {
    // Layers: stacked chevrons.
    for (let i = 0; i < 3; i++) {
      const yy = cy - 6 + i * 6;
      ctx.beginPath();
      ctx.moveTo(cx - 10, yy); ctx.lineTo(cx, yy - 7); ctx.lineTo(cx + 10, yy);
      ctx.stroke();
    }
  } else if (kind === 1) {
    rr(ctx, cx - 10, cy - 9, 20, 18, 4);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx - 4, cy - 3, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - 8, cy + 6); ctx.lineTo(cx - 1, cy); ctx.lineTo(cx + 4, cy + 4); ctx.lineTo(cx + 8, cy + 1);
    ctx.stroke();
  } else if (kind === 2) {
    ctx.beginPath(); ctx.arc(cx, cy, 10, 0, Math.PI * 2); ctx.stroke();
    for (const [dx, dy] of [[-4, -3], [3, -4], [0, 3]] as Array<[number, number]>) {
      ctx.beginPath(); ctx.arc(cx + dx, cy + dy, 2.1, 0, Math.PI * 2); ctx.fill();
    }
  } else if (kind === 3) {
    rr(ctx, cx - 10, cy - 8, 8, 8, 2); ctx.stroke();
    rr(ctx, cx + 2, cy - 8, 8, 8, 2); ctx.stroke();
    rr(ctx, cx - 10, cy + 3, 8, 8, 2); ctx.stroke();
    rr(ctx, cx + 2, cy + 3, 8, 8, 2); ctx.stroke();
  } else {
    ctx.beginPath(); ctx.arc(cx, cy, 9, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy - 5); ctx.lineTo(cx, cy); ctx.lineTo(cx + 4, cy + 2); ctx.stroke();
  }
  ctx.restore();
}

function chartValue(i: number, t: number, prev: boolean): number {
  const phase = t * 0.85;
  const x = i / 13;
  if (prev) {
    const v = 0.34 + 0.16 * Math.sin(x * 7.2 + 0.8 - phase * 0.6) + 0.1 * Math.sin(x * 3.1 + 2.0);
    return clamp01(v);
  }
  const base = 0.28 + 0.42 * smooth(x * 1.15) + 0.14 * Math.sin(x * 9.0 + 0.4 - phase) + 0.06 * Math.sin(x * 19 - phase * 1.7);
  return clamp01(base);
}

function drawStatCard(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, label: string, value: string,
  delta: string, deltaColor: string, deltaBg: string, seed: number, t: number,
): void {
  ctx.save();
  softShadow(ctx, 28, 10, 'rgba(15,23,42,0.07)');
  rr(ctx, x, y, w, h, 18);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  noShadow(ctx);
  ctx.strokeStyle = '#E5E9F0';
  ctx.lineWidth = 1;
  ctx.stroke();
  txt(ctx, label, x + 26, y + 38, 16, 600, '#64748B');

  // Delta pill.
  ctx.font = `600 14px ${FONT_SANS}`;
  const dw = ctx.measureText(delta).width + 24;
  rr(ctx, x + w - dw - 24, y + 24, dw, 28, 14);
  ctx.fillStyle = deltaBg;
  ctx.fill();
  txt(ctx, delta, x + w - dw - 12, y + 38, 14, 600, deltaColor, { align: 'center' });

  txt(ctx, value, x + 26, y + 84, 36, 700, '#0F172A');

  // Sparkline.
  const sx = x + 26, sy = y + 112, sw = w - 52, sh = 24;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= 24; i++) {
    const p = i / 24;
    const v = 0.5 + 0.32 * Math.sin(p * 6.4 + seed * 1.7 + t * 1.1) + 0.16 * Math.sin(p * 13.0 + seed);
    pts.push([sx + p * sw, sy + sh * (0.5 - v * 0.32)]);
  }
  ctx.beginPath();
  pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
  ctx.strokeStyle = seed === 3 ? '#F59E0B' : '#3B82F6';
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.globalAlpha = 0.85;
  ctx.stroke();
  ctx.restore();
}

/** Paints one frame of the mock design/analytics app at demo time t (0..6 s). */
export function drawDemoFrame(ctx: CanvasRenderingContext2D, time: number): void {
  const t = clamp01(time / DEMO_DURATION) * DEMO_DURATION;
  const W = DEMO_WIDTH, H = DEMO_HEIGHT;
  const ptr = demoPointerAt(t);
  const px = ptr.x * W, py = ptr.y * H;
  const presenting = t >= 3.02;
  const presentK = smooth((t - 3.02) / 0.25);

  ctx.save();
  ctx.clearRect(0, 0, W, H);

  // ── App backdrop ──
  ctx.fillStyle = '#EEF1F5';
  ctx.fillRect(0, 0, W, H);
  const bgGlow = ctx.createLinearGradient(360, 88, 1920, 1080);
  bgGlow.addColorStop(0, 'rgba(255,255,255,0.55)');
  bgGlow.addColorStop(0.6, 'rgba(255,255,255,0)');
  ctx.fillStyle = bgGlow;
  ctx.fillRect(360, 88, W - 360, H - 88);

  // ── Sidebar ──
  const sb = ctx.createLinearGradient(0, 0, 360, 1080);
  sb.addColorStop(0, '#131821');
  sb.addColorStop(1, '#0E1219');
  ctx.fillStyle = sb;
  ctx.fillRect(0, 0, 360, H);
  // Brand.
  const logoGrad = ctx.createLinearGradient(40, 36, 88, 84);
  logoGrad.addColorStop(0, '#3B82F6');
  logoGrad.addColorStop(1, '#1D4ED8');
  rr(ctx, 40, 36, 46, 46, 13);
  ctx.fillStyle = logoGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 3.4;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(55, 68); ctx.lineTo(55, 50); ctx.lineTo(71, 68); ctx.lineTo(71, 50); ctx.stroke();
  txt(ctx, 'Northwind', 100, 60, 24, 650, '#F8FAFC');
  txt(ctx, 'STUDIO', 101, 84, 11, 700, '#5F6B7D', { spacing: 2.4 });

  txt(ctx, 'WORKSPACE', 44, 152, 12, 700, '#5F6B7D', { spacing: 2.2 });

  const activeNav = t < DEMO_CLICK_TIMES.assets ? 0 : t < DEMO_CLICK_TIMES.styles ? 1 : 2;
  const nav: Array<{ label: string; y: number; icon: number }> = [
    { label: 'Layers', y: DEMO_TARGETS.navLayers.y * H, icon: 0 },
    { label: 'Assets', y: DEMO_TARGETS.navAssets.y * H, icon: 1 },
    { label: 'Styles', y: DEMO_TARGETS.navStyles.y * H, icon: 2 },
    { label: 'Components', y: 504, icon: 3 },
    { label: 'Publishing', y: 570, icon: 4 },
  ];
  nav.forEach((item, i) => {
    const top = item.y - 28;
    const active = i === activeNav;
    const hovered = i < 5 && px >= 24 && px <= 336 && py >= top && py <= top + 56;
    if (active) {
      const ag = ctx.createLinearGradient(24, 0, 336, 0);
      ag.addColorStop(0, 'rgba(59,130,246,0.26)');
      ag.addColorStop(1, 'rgba(59,130,246,0.08)');
      rr(ctx, 24, top, 312, 56, 13);
      ctx.fillStyle = ag;
      ctx.fill();
      rr(ctx, 24, top + 12, 4, 32, 2);
      ctx.fillStyle = '#60A5FA';
      ctx.fill();
    } else if (hovered) {
      rr(ctx, 24, top, 312, 56, 13);
      ctx.fillStyle = 'rgba(255,255,255,0.055)';
      ctx.fill();
    }
    const col = active ? '#F1F5F9' : hovered ? '#C7D0DC' : '#8A95A6';
    drawNavIcon(ctx, item.icon, 62, item.y, active ? '#93C5FD' : col);
    txt(ctx, item.label, 92, item.y + 1, 19, active ? 600 : 500, col);
    if (item.label === 'Layers') {
      rr(ctx, 286, item.y - 13, 34, 26, 13);
      ctx.fillStyle = active ? 'rgba(96,165,250,0.24)' : 'rgba(255,255,255,0.07)';
      ctx.fill();
      txt(ctx, '12', 303, item.y + 1, 13, 600, active ? '#BFDBFE' : '#8A95A6', { align: 'center' });
    }
  });

  // Sidebar footer.
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(24, 962); ctx.lineTo(336, 962); ctx.stroke();
  const av = ctx.createLinearGradient(40, 990, 76, 1026);
  av.addColorStop(0, '#F59E0B'); av.addColorStop(1, '#D97706');
  ctx.beginPath(); ctx.arc(58, 1008, 19, 0, Math.PI * 2); ctx.fillStyle = av; ctx.fill();
  txt(ctx, 'AK', 58, 1009, 13, 700, '#1F1300', { align: 'center' });
  txt(ctx, 'Avery K.', 90, 999, 16, 600, '#E2E8F0');
  txt(ctx, 'Local workspace · Draft', 90, 1020, 13, 500, '#6B7686');

  // Sidebar drag-edge affordance.
  const edgeHot = Math.abs(px - 360) < 26 && py > 420 && py < 620;
  ctx.strokeStyle = edgeHot ? 'rgba(96,165,250,0.9)' : 'rgba(255,255,255,0.08)';
  ctx.lineWidth = edgeHot ? 3 : 1;
  ctx.beginPath(); ctx.moveTo(360, 0); ctx.lineTo(360, H); ctx.stroke();
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath(); ctx.arc(360, 562 + i * 14, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = edgeHot ? '#60A5FA' : 'rgba(148,163,184,0.55)';
    ctx.fill();
  }

  // ── Top bar ──
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(360, 0, W - 360, 88);
  ctx.fillStyle = '#E3E8EF';
  ctx.fillRect(360, 87, W - 360, 1);
  txt(ctx, 'Projects', 404, 45, 17, 500, '#8994A6');
  txt(ctx, '/', 482, 45, 17, 400, '#C0C8D4');
  txt(ctx, 'Launch Dashboard', 504, 45, 17, 600, '#1E293B');
  // Search pill.
  rr(ctx, 820, 25, 360, 40, 12);
  ctx.fillStyle = '#F3F5F8';
  ctx.fill();
  ctx.strokeStyle = '#E5E9F0'; ctx.lineWidth = 1; ctx.stroke();
  ctx.beginPath(); ctx.arc(846, 43, 6.5, 0, Math.PI * 2); ctx.strokeStyle = '#94A3B8'; ctx.lineWidth = 2; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(851, 48); ctx.lineTo(856, 53); ctx.stroke();
  txt(ctx, 'Search or jump to…', 868, 46, 15, 450, '#94A3B8');
  rr(ctx, 1114, 34, 50, 22, 6); ctx.fillStyle = '#FFFFFF'; ctx.fill(); ctx.strokeStyle = '#DDE3EC'; ctx.stroke();
  txt(ctx, 'Ctrl K', 1139, 45, 11, 600, '#7C8898', { align: 'center', mono: true });

  // Live preview pill (fades in after Present is pressed).
  if (presentK > 0.01) {
    ctx.save();
    ctx.globalAlpha = presentK;
    rr(ctx, 1210, 39, 170, 38, 19);
    ctx.fillStyle = '#EFF6FF'; ctx.fill();
    ctx.strokeStyle = '#BFDBFE'; ctx.lineWidth = 1; ctx.stroke();
    const pulse = 0.55 + 0.45 * Math.sin(t * 7.5);
    ctx.beginPath(); ctx.arc(1234, 58, 5, 0, Math.PI * 2); ctx.fillStyle = `rgba(37,99,235,${0.55 + 0.45 * pulse})`; ctx.fill();
    txt(ctx, 'Live preview', 1250, 59, 15, 600, '#1D4ED8');
    ctx.restore();
  }

  // Present button.
  const bx = 1504, by = 38, bw = 152, bh = 46;
  const pressed = t >= DEMO_CLICK_TIMES.present && t < DEMO_CLICK_TIMES.present + 0.14;
  const hoveredPresent = px >= bx && px <= bx + bw && py >= by && py <= by + bh;
  ctx.save();
  noShadow(ctx);
  softShadow(ctx, pressed ? 6 : 18, pressed ? 2 : 7, 'rgba(37,99,235,0.32)');
  const pg = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
  if (presenting) { pg.addColorStop(0, '#1D4ED8'); pg.addColorStop(1, '#1E40AF'); }
  else { pg.addColorStop(0, '#3B82F6'); pg.addColorStop(1, '#2563EB'); }
  rr(ctx, bx, by + (pressed ? 1 : 0), bw, bh - (pressed ? 2 : 0), 13);
  ctx.fillStyle = hoveredPresent || presentK > 0 ? pg : '#2563EB';
  ctx.fill();
  noShadow(ctx);
  if (presenting) {
    ctx.beginPath(); ctx.arc(bx + 36, by + bh / 2, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,255,255,${0.55 + 0.45 * Math.sin(t * 7.5)})`; ctx.fill();
    txt(ctx, 'Presenting', bx + 52, by + bh / 2 + 1, 17, 650, '#FFFFFF');
  } else {
    ctx.beginPath(); ctx.moveTo(bx + 28, by + 14); ctx.lineTo(bx + 28, by + 32); ctx.lineTo(bx + 43, by + 23); ctx.closePath();
    ctx.fillStyle = '#FFFFFF'; ctx.fill();
    txt(ctx, 'Present', bx + 54, by + bh / 2 + 1, 17, 650, '#FFFFFF');
  }
  ctx.restore();

  // Avatar + menu dots.
  ctx.beginPath(); ctx.arc(1728, 62, 20, 0, Math.PI * 2); ctx.fillStyle = '#DBEAFE'; ctx.fill();
  txt(ctx, 'AK', 1728, 63, 13, 700, '#1D4ED8', { align: 'center' });
  for (let i = 0; i < 3; i++) {
    ctx.beginPath(); ctx.arc(1792 + i * 9, 62, 2, 0, Math.PI * 2); ctx.fillStyle = '#94A3B8'; ctx.fill();
  }

  // ── Main content ──
  ctx.save();
  ctx.globalAlpha = 1;
  txt(ctx, 'Launch Dashboard', 408, 152, 38, 700, '#0F172A');
  txt(ctx, 'Realtime product analytics · updated just now', 408, 187, 17, 450, '#64748B');

  // Segmented range control.
  rr(ctx, 1672, 136, 200, 40, 12); ctx.fillStyle = '#FFFFFF'; ctx.fill(); ctx.strokeStyle = '#E2E8F0'; ctx.lineWidth = 1; ctx.stroke();
  rr(ctx, 1676, 140, 62, 32, 9); ctx.fillStyle = '#0F172A'; ctx.fill();
  txt(ctx, '7d', 1707, 157, 14, 600, '#FFFFFF', { align: 'center' });
  txt(ctx, '30d', 1771, 157, 14, 600, '#64748B', { align: 'center' });
  txt(ctx, '90d', 1836, 157, 14, 600, '#64748B', { align: 'center' });

  // Stat cards.
  drawStatCard(ctx, 408, 224, 456, 148, 'Sessions', '24,816', '+12.4%', '#047857', '#ECFDF5', 1, t);
  drawStatCard(ctx, 888, 224, 456, 148, 'Activation', '68.2%', '+4.1%', '#047857', '#ECFDF5', 2, t);
  drawStatCard(ctx, 1368, 224, 504, 148, 'Retention', '41.0%', '-0.8%', '#B91C1C', '#FEF2F2', 3, t);

  // ── Chart card ──
  ctx.save();
  softShadow(ctx, 28, 10, 'rgba(15,23,42,0.07)');
  rr(ctx, 408, 396, 864, 592, 20); ctx.fillStyle = '#FFFFFF'; ctx.fill();
  noShadow(ctx);
  ctx.strokeStyle = '#E5E9F0'; ctx.lineWidth = 1; ctx.stroke();
  txt(ctx, 'Weekly sessions', 440, 436, 20, 650, '#111827');
  txt(ctx, 'Compared to previous 7 days', 440, 462, 14, 450, '#6B7280');
  // Legend.
  ctx.beginPath(); ctx.arc(1090, 438, 5, 0, Math.PI * 2); ctx.fillStyle = '#3B82F6'; ctx.fill();
  txt(ctx, 'This week', 1102, 439, 13, 550, '#475569');
  ctx.fillStyle = '#C7D2FE'; ctx.fillRect(1180, 435, 16, 4);
  txt(ctx, 'Previous', 1203, 439, 13, 550, '#64748B');

  // Plot grid.
  const plotX = 462, plotY = 512, plotW = 770, plotH = 372;
  ctx.strokeStyle = '#EDF1F6'; ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = plotY + (plotH * i) / 4;
    ctx.beginPath(); ctx.moveTo(plotX, y); ctx.lineTo(plotX + plotW, y); ctx.stroke();
    txt(ctx, `${(i === 0 ? 12 : 12 - i * 3).toString()}k`, plotX - 14, y, 12, 500, '#94A3B8', { align: 'right' });
  }
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  for (let i = 0; i < 7; i++) {
    txt(ctx, days[i], plotX + (plotW * i) / 6, plotY + plotH + 28, 13, 500, '#94A3B8', { align: 'center' });
  }

  // Curves.
  const n = 14;
  const pointAt = (i: number, prev: boolean): [number, number] => {
    const x = plotX + (plotW * i) / (n - 1);
    const v = chartValue(i, t, prev);
    return [x, plotY + plotH - v * (plotH - 26) - 8];
  };
  const strokeSmooth = (prev: boolean): Array<[number, number]> => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) pts.push(pointAt(i, prev));
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < n - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2;
      const my = (pts[i][1] + pts[i + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    ctx.lineTo(pts[n - 1][0], pts[n - 1][1]);
    return pts;
  };
  // Previous line (dashed).
  ctx.save();
  ctx.setLineDash([7, 7]);
  strokeSmooth(true);
  ctx.strokeStyle = '#A5B4FC'; ctx.lineWidth = 2.2; ctx.stroke();
  ctx.restore();
  // Area fill for current line.
  const curPts = strokeSmooth(false);
  ctx.lineTo(plotX + plotW, plotY + plotH);
  ctx.lineTo(plotX, plotY + plotH);
  ctx.closePath();
  const area = ctx.createLinearGradient(0, plotY, 0, plotY + plotH);
  area.addColorStop(0, 'rgba(59,130,246,0.30)');
  area.addColorStop(0.7, 'rgba(59,130,246,0.06)');
  area.addColorStop(1, 'rgba(59,130,246,0)');
  ctx.fillStyle = area;
  ctx.fill();
  // Current line.
  const line = ctx.createLinearGradient(plotX, 0, plotX + plotW, 0);
  line.addColorStop(0, '#60A5FA'); line.addColorStop(0.55, '#3B82F6'); line.addColorStop(1, '#2563EB');
  strokeSmooth(false);
  ctx.strokeStyle = line; ctx.lineWidth = 3.6; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();

  // Hovered marker follows an animated index; vertical guide + tooltip.
  const focusFloat = ((Math.sin(t * 0.9) + 1) / 2) * (n - 1.6) + 0.8;
  const fi = Math.min(n - 2, Math.max(0, Math.floor(focusFloat)));
  const fk = focusFloat - fi;
  const fx = mix(curPts[fi][0], curPts[fi + 1][0], fk);
  const fy = mix(curPts[fi][1], curPts[fi + 1][1], fk);
  ctx.save();
  ctx.strokeStyle = 'rgba(59,130,246,0.35)'; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(fx, plotY); ctx.lineTo(fx, plotY + plotH); ctx.stroke();
  ctx.beginPath(); ctx.arc(fx, fy, 12, 0, Math.PI * 2); ctx.fillStyle = 'rgba(59,130,246,0.18)'; ctx.fill();
  ctx.beginPath(); ctx.arc(fx, fy, 6, 0, Math.PI * 2); ctx.fillStyle = '#2563EB'; ctx.fill();
  ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2.5; ctx.stroke();
  // Tooltip.
  const tipW = 150, tipH = 62;
  const tipX = Math.min(Math.max(fx - tipW / 2, plotX), plotX + plotW - tipW);
  const tipY = Math.max(plotY - 6, fy - 86);
  softShadow(ctx, 20, 8, 'rgba(15,23,42,0.18)');
  rr(ctx, tipX, tipY, tipW, tipH, 12); ctx.fillStyle = '#0F172A'; ctx.fill();
  noShadow(ctx);
  const dayIdx = Math.min(6, Math.round((fi + fk) / (n - 1) * 6));
  txt(ctx, days[dayIdx] + ' · sessions', tipX + 14, tipY + 20, 11, 600, '#94A3B8');
  const val = Math.round(4200 + (fy - plotY) / plotH * 7000);
  txt(ctx, val.toLocaleString('en-US'), tipX + 14, tipY + 42, 18, 700, '#F8FAFC', { mono: true });
  ctx.restore();
  ctx.restore();

  // ── Right control card ──
  ctx.save();
  softShadow(ctx, 28, 10, 'rgba(15,23,42,0.07)');
  rr(ctx, 1300, 396, 572, 592, 20); ctx.fillStyle = '#FFFFFF'; ctx.fill();
  noShadow(ctx);
  ctx.strokeStyle = '#E5E9F0'; ctx.lineWidth = 1; ctx.stroke();

  txt(ctx, 'Playback controls', 1332, 436, 20, 650, '#111827');
  // Small status chip.
  rr(ctx, 1736, 420, 104, 30, 15); ctx.fillStyle = presenting ? '#ECFDF5' : '#F1F5F9'; ctx.fill();
  ctx.beginPath(); ctx.arc(1753, 435, 4.5, 0, Math.PI * 2); ctx.fillStyle = presenting ? '#10B981' : '#94A3B8'; ctx.fill();
  txt(ctx, presenting ? 'Live' : 'Draft', 1764, 436, 13, 600, presenting ? '#047857' : '#64748B');

  // Notes lines (text editing target around x=0.735, y≈0.44).
  txt(ctx, '// motion preset', 1332, 486, 15, 500, '#94A3B8', { mono: true });
  const caretOn = Math.sin(t * 9) > 0;
  txt(ctx, 'spring(180, 26) → sidebar', 1332, 510, 15, 500, '#475569', { mono: true });
  if (caretOn && t > 1.6 && t < 2.15) {
    ctx.fillStyle = '#3B82F6';
    ctx.fillRect(1334 + 22 * 9.03, 500, 2, 20);
  }

  // Presenter preview disc.
  const dcx = 1586, dcy = 618;
  const ring = ctx.createLinearGradient(dcx - 74, dcy - 74, dcx + 74, dcy + 74);
  ring.addColorStop(0, '#60A5FA'); ring.addColorStop(1, '#1D4ED8');
  ctx.beginPath(); ctx.arc(dcx, dcy, 76, 0, Math.PI * 2);
  ctx.strokeStyle = '#E2E8F0'; ctx.lineWidth = 6; ctx.stroke();
  ctx.beginPath(); ctx.arc(dcx, dcy, 76, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (0.25 + 0.6 * smooth(t / DEMO_DURATION)));
  ctx.strokeStyle = ring; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.stroke();
  const dg = ctx.createRadialGradient(dcx - 18, dcy - 22, 6, dcx, dcy, 62);
  dg.addColorStop(0, '#38BDF8'); dg.addColorStop(0.55, '#2563EB'); dg.addColorStop(1, '#1E3A8A');
  ctx.beginPath(); ctx.arc(dcx, dcy, 58, 0, Math.PI * 2); ctx.fillStyle = dg; ctx.fill();
  ctx.beginPath(); ctx.moveTo(dcx - 12, dcy - 18); ctx.lineTo(dcx - 12, dcy + 18); ctx.lineTo(dcx + 22, dcy); ctx.closePath();
  ctx.fillStyle = '#FFFFFF'; ctx.fill();
  txt(ctx, `Scene 1 · ${presenting ? 'Presenting' : 'Preview'}`, dcx, dcy + 112, 16, 600, '#334155', { align: 'center' });
  txt(ctx, `${Math.min(100, Math.round((t / DEMO_DURATION) * 100))}% of demo playback`, dcx, dcy + 136, 13, 500, '#94A3B8', { align: 'center' });

  // Toggle buttons (click targets).
  const drawToggle = (x: number, y: number, label: string, clickT: number, on: boolean, hover: boolean) => {
    const pressed = t >= clickT && t < clickT + 0.12;
    ctx.save();
    const w = 162, h = 44;
    if (pressed) softShadow(ctx, 6, 2, 'rgba(15,23,42,0.18)'); else softShadow(ctx, 12, 4, 'rgba(15,23,42,0.06)');
    rr(ctx, x, y + (pressed ? 1 : 0), w, h, 12);
    if (on) {
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, '#3B82F6'); g.addColorStop(1, '#2563EB');
      ctx.fillStyle = g;
    } else {
      ctx.fillStyle = hover ? '#F8FAFC' : '#FFFFFF';
    }
    ctx.fill();
    noShadow(ctx);
    if (!on) { ctx.strokeStyle = hover ? '#93C5FD' : '#D7DEE8'; ctx.lineWidth = 1.3; ctx.stroke(); }
    // Check/dot.
    ctx.beginPath(); ctx.arc(x + 24, y + h / 2, 7.5, 0, Math.PI * 2);
    ctx.fillStyle = on ? 'rgba(255,255,255,0.92)' : '#E2E8F0';
    ctx.fill();
    if (on) {
      ctx.beginPath(); ctx.moveTo(x + 20.4, y + h / 2); ctx.lineTo(x + 23, y + h / 2 + 2.8); ctx.lineTo(x + 28, y + h / 2 - 2.8);
      ctx.strokeStyle = '#2563EB'; ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
    }
    txt(ctx, label, x + 42, y + h / 2 + 1, 16, 600, on ? '#FFFFFF' : '#334155');
    ctx.restore();
  };
  const loopOn = t >= DEMO_CLICK_TIMES.loop + 0.07;
  const motionOn = t >= DEMO_CLICK_TIMES.motion + 0.07;
  const inRect = (x: number, y: number, w: number, h: number) => px >= x && px <= x + w && py >= y && py <= y + h;
  drawToggle(1324, 778, 'Loop', DEMO_CLICK_TIMES.loop, loopOn, inRect(1324, 778, 162, 44));
  drawToggle(1324, 831, 'Motion', DEMO_CLICK_TIMES.motion, motionOn, inRect(1324, 831, 162, 44));
  txt(ctx, 'Auto-play transitions', 1506, 793, 14, 500, '#64748B');
  txt(ctx, 'Spring camera motion', 1506, 846, 14, 500, '#64748B');
  txt(ctx, motionOn ? 'Enabled · 180 / 26' : 'Mellow preset', 1506, 866, 12, 500, motionOn ? '#2563EB' : '#94A3B8');

  // Mini progress rows.
  const rows: Array<[string, number, string]> = [
    ['Render', 0.62 + 0.18 * Math.sin(t * 0.8), '#3B82F6'],
    ['Audio mix', 0.48 + 0.12 * Math.sin(t * 0.55 + 1.2), '#F59E0B'],
    ['Export', 0.3 + 0.1 * Math.sin(t * 0.7 + 2.4), '#10B981'],
  ];
  rows.forEach(([label, v, color], i) => {
    const y = 912 + i * 24;
    txt(ctx, label, 1332, y, 13, 550, '#64748B');
    rr(ctx, 1440, y - 4, 320, 8, 4); ctx.fillStyle = '#EEF2F6'; ctx.fill();
    const val = clamp01(v);
    rr(ctx, 1440, y - 4, Math.max(8, 320 * val), 8, 4); ctx.fillStyle = color; ctx.fill();
    txt(ctx, `${Math.round(val * 100)}%`, 1820, y, 12, 600, '#475569', { align: 'right', mono: true });
  });
  ctx.restore();

  // Subtle "presenting" frame tint on the content column.
  if (presentK > 0.01) {
    ctx.save();
    ctx.globalAlpha = presentK * 0.5;
    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = 3;
    rr(ctx, 392, 108, 1512, 952, 22);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
  ctx.restore();
}

function pickRecorderMime(): string {
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  if (typeof MediaRecorder === 'undefined') throw new Error('MediaRecorder is unavailable');
  for (const m of candidates) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

/**
 * Generates the full Sample Demo bundle in Documents/CursorFlow/Projects/Sample Demo.cflow.
 * Takes ~6.5 s because MediaRecorder records the synthetic UI in real time.
 */
export async function generateDemoProject(onProgress?: (p: DemoProgress) => void): Promise<ProjectBundle> {
  const api = window.cursorflow;
  if (!api) throw new Error('CursorFlow bridge unavailable');
  const report = (phase: DemoProgress['phase'], progress: number, detail?: string) => {
    try { onProgress?.({ phase, progress, detail }); } catch { /* ignore */ }
  };
  report('preparing', 0.02, 'Allocating 1920×1080 canvas');
  const { dir } = await api.demoDir();
  const project = buildDemoProject();
  const canvas = document.createElement('canvas');
  canvas.width = DEMO_WIDTH;
  canvas.height = DEMO_HEIGHT;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('2D canvas is unavailable');
  drawDemoFrame(ctx, 0);

  const stream = canvas.captureStream(DEMO_FPS);
  const mime = pickRecorderMime();
  const recorder = mime ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12_000_000 }) : new MediaRecorder(stream);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) chunks.push(ev.data); };
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = (ev) => reject(new Error(`Demo recorder failed: ${String((ev as unknown as { error?: unknown }).error || 'unknown')}`));
  });

  report('recording', 0.05, 'Recording synthetic UI (6.0 s)');
  recorder.start(250);
  const startedAt = performance.now();
  await new Promise<void>((resolve) => {
    const tick = () => {
      const elapsed = (performance.now() - startedAt) / 1000;
      const t = Math.min(DEMO_DURATION, elapsed);
      drawDemoFrame(ctx, t);
      report('recording', 0.05 + 0.7 * Math.min(1, elapsed / DEMO_DURATION), `${t.toFixed(1)} / ${DEMO_DURATION.toFixed(1)} s`);
      if (elapsed >= DEMO_DURATION + 0.06) { resolve(); return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  if (recorder.state !== 'inactive') recorder.stop();
  await stopped;
  for (const tr of stream.getTracks()) tr.stop();
  const screenBlob = new Blob(chunks, { type: 'video/webm' });
  const screenBytes = new Uint8Array(await screenBlob.arrayBuffer());
  if (screenBytes.byteLength < 4096) throw new Error('Demo screen recording was empty');

  report('synthesizing', 0.78, 'Synthesizing WAV tracks + telemetry');
  const audio = synthesizeDemoAudio(DEMO_SAMPLE_RATE);
  const systemWav = encodeWav(audio.system, DEMO_SAMPLE_RATE);
  const micWav = encodeWav(audio.mic, DEMO_SAMPLE_RATE);
  const telemetry = buildDemoTelemetry();
  const telemetryJsonl = telemetry.map((e) => JSON.stringify(e)).join('\n') + '\n';

  report('writing', 0.86, 'Writing .cflow bundle');
  await api.projectWriteAsset({ dir, name: 'screen.webm', data: screenBytes });
  await api.projectWriteAsset({ dir, name: 'system.wav', data: systemWav });
  await api.projectWriteAsset({ dir, name: 'mic.wav', data: micWav });
  await api.projectWriteAsset({ dir, name: 'telemetry.jsonl', data: new TextEncoder().encode(telemetryJsonl) });
  project.assets = { screen: 'screen.webm', system: 'system.wav', mic: 'mic.wav' };
  await api.projectSave({ dir, project });
  const bundle = await api.projectLoad(dir);
  report('done', 1, 'Sample Demo ready');
  return bundle;
}
