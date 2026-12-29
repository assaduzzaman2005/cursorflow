import { describe, expect, it } from 'vitest';
import { MESH_PRESETS, cssMeshPreview, hexToRgb01, meshPreset } from '../src/engine/backgrounds';

describe('mesh background presets', () => {
  it('ships exactly eight curated studio meshes', () => {
    expect(MESH_PRESETS).toHaveLength(8);
    expect(MESH_PRESETS.map((p) => p.id)).toEqual(['obsidian', 'ink', 'slate', 'paper', 'sage', 'sand', 'cobalt', 'ember']);
    expect(MESH_PRESETS.map((p) => p.name)).toEqual(['Obsidian', 'Ink', 'Slate', 'Paper', 'Sage', 'Sand', 'Cobalt', 'Ember']);
    expect(new Set(MESH_PRESETS.map((p) => p.id)).size).toBe(8);
    expect(new Set(MESH_PRESETS.map((p) => p.name)).size).toBe(8);
  });

  it('every preset has four valid hex colors and normalized blob geometry', () => {
    for (const p of MESH_PRESETS) {
      expect(p.colors).toHaveLength(4);
      for (const c of p.colors) expect(c).toMatch(/^#[0-9a-f]{6}$/i);
      for (const blob of [p.blobA, p.blobB]) {
        expect(blob).toHaveLength(4);
        for (const v of blob) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
        expect(blob[2]).toBeGreaterThan(0); // spread
        expect(blob[3]).toBeGreaterThan(0); // amount
      }
    }
  });

  it('meshPreset looks up by id and falls back to Obsidian', () => {
    expect(meshPreset('ink').name).toBe('Ink');
    expect(meshPreset('ember').colors[3]).toBe('#F59E0B');
    expect(meshPreset('does-not-exist')).toBe(MESH_PRESETS[0]);
    expect(meshPreset('')).toBe(MESH_PRESETS[0]);
  });
});

describe('hexToRgb01', () => {
  it('parses hex with or without #', () => {
    expect(hexToRgb01('#ffffff')).toEqual([1, 1, 1]);
    expect(hexToRgb01('#000000')).toEqual([0, 0, 0]);
    const [r, g, b] = hexToRgb01('3B82F6');
    expect(r).toBeCloseTo(59 / 255, 12);
    expect(g).toBeCloseTo(130 / 255, 12);
    expect(b).toBeCloseTo(246 / 255, 12);
    expect(hexToRgb01('  #F59E0B  ')[0]).toBeCloseTo(245 / 255, 12);
  });

  it('falls back to obsidian defaults for invalid input', () => {
    expect(hexToRgb01('not-a-color')).toEqual([0.05, 0.06, 0.08]);
    expect(hexToRgb01('#fff')).toEqual([0.05, 0.06, 0.08]);
    expect(hexToRgb01('')).toEqual([0.05, 0.06, 0.08]);
  });
});

describe('cssMeshPreview', () => {
  it('builds a layered CSS preview string from the preset colors and blob anchors', () => {
    const css = cssMeshPreview(meshPreset('obsidian'));
    expect(css).toContain('radial-gradient(circle at 12% 16%, #29466B 0%, transparent 58%)');
    expect(css).toContain('radial-gradient(circle at 86% 84%, #0E7490 0%, transparent 58%)');
    expect(css).toContain('linear-gradient(135deg, #0B0D12, #1B2433)');
    expect(css.split('radial-gradient')).toHaveLength(3);
    expect(css).toBe(cssMeshPreview(MESH_PRESETS[0]));
    for (const p of MESH_PRESETS) {
      const s = cssMeshPreview(p);
      expect(s).toContain(p.colors[0]);
      expect(s).toContain(p.colors[1]);
      expect(s).toContain(p.colors[2]);
      expect(s).toContain(p.colors[3]);
    }
  });
});
