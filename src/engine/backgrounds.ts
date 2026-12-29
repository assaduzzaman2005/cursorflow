export interface MeshPreset {
  id: string;
  name: string;
  /** Base gradient pair, blob A color, blob B color. */
  colors: [string, string, string, string];
  /** Top-left normalized x, y, spread, amount. */
  blobA: [number, number, number, number];
  blobB: [number, number, number, number];
}

/** Eight original curated studio mesh gradients (procedurally rendered in compositor.frag). */
export const MESH_PRESETS: MeshPreset[] = [
  { id: 'obsidian', name: 'Obsidian', colors: ['#0B0D12', '#1B2433', '#29466B', '#0E7490'], blobA: [0.12, 0.16, 0.42, 0.92], blobB: [0.86, 0.84, 0.40, 0.82] },
  { id: 'ink', name: 'Ink', colors: ['#070B16', '#111C36', '#1E3A8A', '#0F766E'], blobA: [0.86, 0.14, 0.40, 0.88], blobB: [0.18, 0.88, 0.42, 0.78] },
  { id: 'slate', name: 'Slate', colors: ['#252B34', '#3B4452', '#64748B', '#1E293B'], blobA: [0.18, 0.20, 0.40, 0.82], blobB: [0.84, 0.80, 0.36, 0.82] },
  { id: 'paper', name: 'Paper', colors: ['#F4F1E8', '#E6DFD0', '#FCFAF4', '#CEC4B2'], blobA: [0.16, 0.18, 0.42, 0.92], blobB: [0.86, 0.82, 0.42, 0.86] },
  { id: 'sage', name: 'Sage', colors: ['#DDE5D3', '#B7C9AF', '#EEF2E5', '#6F8F72'], blobA: [0.82, 0.18, 0.38, 0.86], blobB: [0.18, 0.84, 0.42, 0.78] },
  { id: 'sand', name: 'Sand', colors: ['#EADBC6', '#D6B58F', '#F6EBDB', '#B08762'], blobA: [0.18, 0.20, 0.40, 0.88], blobB: [0.84, 0.80, 0.38, 0.82] },
  { id: 'cobalt', name: 'Cobalt', colors: ['#07162E', '#0E3270', '#2563EB', '#0EA5E9'], blobA: [0.82, 0.20, 0.42, 0.92], blobB: [0.22, 0.86, 0.38, 0.82] },
  { id: 'ember', name: 'Ember', colors: ['#170E0A', '#3A1C11', '#C2410C', '#F59E0B'], blobA: [0.82, 0.18, 0.40, 0.92], blobB: [0.20, 0.86, 0.36, 0.82] },
];

export function meshPreset(id: string): MeshPreset {
  return MESH_PRESETS.find((p) => p.id === id) || MESH_PRESETS[0];
}

export function hexToRgb01(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0.05, 0.06, 0.08];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function cssMeshPreview(preset: MeshPreset): string {
  const [a, b, c, d] = preset.colors;
  const ax = Math.round(preset.blobA[0] * 100);
  const ay = Math.round(preset.blobA[1] * 100);
  const bx = Math.round(preset.blobB[0] * 100);
  const by = Math.round(preset.blobB[1] * 100);
  return `radial-gradient(circle at ${ax}% ${ay}%, ${c} 0%, transparent 58%), radial-gradient(circle at ${bx}% ${by}%, ${d} 0%, transparent 58%), linear-gradient(135deg, ${a}, ${b})`;
}
