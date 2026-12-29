import type { CursorPack, CursorShape } from '../types/project';

/**
 * CursorFlow original SVG cursor packs — 100% hand-authored geometry, MIT licensed.
 * Every cursor is drawn on a 32×32 grid with a normalized hotspot; the WebGL renderer
 * rasterizes each SVG at 192 px and scales it in full output resolution.
 */

export interface CursorPackInfo {
  id: CursorPack;
  label: string;
  description: string;
  fill: string;
  stroke: string;
  strokeWidth: number;
  shadowOpacity: number;
}

export const CURSOR_PACKS: CursorPackInfo[] = [
  { id: 'classic', label: 'Classic', description: 'Light fill · ink outline', fill: '#FFFFFF', stroke: '#0B0C0F', strokeWidth: 1.6, shadowOpacity: 0.38 },
  { id: 'dark', label: 'Dark', description: 'Ink fill · light outline', fill: '#12161E', stroke: '#F8FAFC', strokeWidth: 1.5, shadowOpacity: 0.42 },
  { id: 'minimal', label: 'Minimal', description: 'Monochrome · crisp halo', fill: '#0B0C0F', stroke: '#FFFFFF', strokeWidth: 1.45, shadowOpacity: 0.28 },
];

export const CURSOR_HOTSPOTS: Record<CursorShape, [number, number]> = {
  arrow: [4 / 32, 2 / 32],
  pointer: [11.1 / 32, 3.1 / 32],
  ibeam: [16 / 32, 2 / 32],
  crosshair: [16 / 32, 16 / 32],
  resize_ew: [16 / 32, 16 / 32],
  resize_ns: [16 / 32, 16 / 32],
  resize_nwse: [16 / 32, 16 / 32],
  resize_nesw: [16 / 32, 16 / 32],
  move: [16 / 32, 16 / 32],
  wait: [16 / 32, 16 / 32],
};

function shapes(shape: CursorShape, fill: string, stroke: string): string {
  switch (shape) {
    case 'arrow':
      return `<path d="M4 2 L4 23.6 L9.9 18.1 L13.9 27.6 L17.6 25.9 L13.6 16.7 L21.5 16.7 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linejoin="round"/>`;
    case 'pointer':
      return `<path d="M11.1 2.9 C10 2.9 9.1 3.8 9.1 4.9 V14.2 L7.1 12 C6.2 11 4.7 10.9 3.7 11.9 C2.9 12.7 2.8 14 3.5 14.9 L9.4 22.8 C10.7 24.5 12.6 25.5 14.8 25.5 H20 C23.5 25.5 26.3 22.7 26.3 19.2 V11.1 C26.3 10 25.4 9.1 24.3 9.1 C23.7 9.1 23.2 9.3 22.8 9.7 C22.5 8.7 21.6 8 20.5 8 C19.8 8 19.2 8.3 18.8 8.8 C18.4 7.7 17.3 6.9 16.1 6.9 C15.6 6.9 15.1 7 14.7 7.2 V4.9 C14.7 3.8 13.8 2.9 12.7 2.9 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/>`;
    case 'ibeam':
      return `<path d="M11 2.5 H21 V5 H18.6 V27 H21 V29.5 H11 V27 H13.4 V5 H11 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/>`;
    case 'crosshair':
      return `<g fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"><circle cx="16" cy="16" r="8.2" fill="none"/><path d="M16 2.5 V8 M16 24 V29.5 M2.5 16 H8 M24 16 H29.5"/></g><circle cx="16" cy="16" r="1.9" fill="${stroke}"/>`;
    case 'resize_ew':
      return `<path d="M2.5 16 L10 8.5 V13.3 H22 V8.5 L29.5 16 L22 23.5 V18.7 H10 V23.5 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/>`;
    case 'resize_ns':
      return `<path d="M16 2.5 L23.5 10 H18.7 V22 H23.5 L16 29.5 L8.5 22 H13.3 V10 H8.5 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/>`;
    case 'resize_nwse':
      return `<path d="M3.5 3.5 H12.2 L9.3 6.4 L22.1 19.2 L25 16.3 V25 H16.3 L19.2 22.1 L6.4 9.3 L3.5 12.2 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/>`;
    case 'resize_nesw':
      return `<path d="M28.5 3.5 V12.2 L25.6 9.3 L12.8 22.1 L15.7 25 H7 V16.3 L9.9 19.2 L22.7 6.4 L19.8 3.5 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/>`;
    case 'move':
      return `<path d="M16 2 L21.2 7.2 H17.8 V14.2 H24.8 V10.8 L30 16 L24.8 21.2 V17.8 H17.8 V24.8 H21.2 L16 30 L10.8 24.8 H14.2 V17.8 H7.2 V21.2 L2 16 L7.2 10.8 V14.2 H14.2 V7.2 H10.8 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.4" stroke-linejoin="round"/>`;
    case 'wait':
      return `<path d="M8.5 3 H23.5 V6.2 C23.5 10.2 19.9 12.8 16 16 C19.9 19.2 23.5 21.8 23.5 25.8 V29 H8.5 V25.8 C8.5 21.8 12.1 19.2 16 16 C12.1 12.8 8.5 10.2 8.5 6.2 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/>`;
  }
}

export function cursorSvg(shape: CursorShape, pack: CursorPack): string {
  const info = CURSOR_PACKS.find((p) => p.id === pack) || CURSOR_PACKS[0];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="192" height="192">
  <defs>
    <filter id="cf-shadow" x="-35%" y="-35%" width="170%" height="170%">
      <feDropShadow dx="0" dy="1.1" stdDeviation="1.0" flood-color="#000000" flood-opacity="${info.shadowOpacity}"/>
    </filter>
  </defs>
  <g filter="url(#cf-shadow)" stroke-linecap="round" stroke-linejoin="round">
    ${shapes(shape, info.fill, info.stroke).replace(/stroke-width="1.6"/g, `stroke-width="${info.strokeWidth}"`)}
  </g>
</svg>`;
}

export function cursorDataUrl(shape: CursorShape, pack: CursorPack): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cursorSvg(shape, pack))}`;
}
