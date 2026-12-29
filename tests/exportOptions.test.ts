import { describe, expect, it } from 'vitest';
import {
  ENCODER_OPTIONS, EXPORT_FORMATS, EXPORT_FPS_OPTIONS, QUALITY_OPTIONS, RESOLUTION_KEYS,
  RESOLUTION_LABELS, RESOLUTION_SHORT_EDGE, computeExportDimensions, defaultExportFileName,
  formatClock, formatCompactTimestamp, sanitizeFileBase,
} from '../src/engine/exportOptions';

describe('export option catalogs', () => {
  it('lists the four resolution buckets with 720/1080/1440/2160 short edges', () => {
    expect(RESOLUTION_KEYS).toEqual(['720p', '1080p', '1440p', '4K']);
    expect(RESOLUTION_SHORT_EDGE).toEqual({ '720p': 720, '1080p': 1080, '1440p': 1440, '4K': 2160 });
    expect(RESOLUTION_LABELS['4K']).toBe('4K');
  });

  it('lists 30/60 fps, three formats, three qualities and three encoder choices', () => {
    expect(EXPORT_FPS_OPTIONS).toEqual([30, 60]);
    expect(EXPORT_FORMATS.map((f) => f.id)).toEqual(['mp4', 'webm', 'gif']);
    expect(QUALITY_OPTIONS.map((q) => q.id)).toEqual(['standard', 'high', 'small']);
    expect(ENCODER_OPTIONS.map((e) => e.id)).toEqual(['auto', 'h264_qsv', 'libx264']);
  });
});

describe('computeExportDimensions', () => {
  const expected: Record<string, Record<string, [number, number]>> = {
    '16:9': { '720p': [1280, 720], '1080p': [1920, 1080], '1440p': [2560, 1440], '4K': [3840, 2160] },
    '9:16': { '720p': [720, 1280], '1080p': [1080, 1920], '1440p': [1440, 2560], '4K': [2160, 3840] },
    '1:1': { '720p': [720, 720], '1080p': [1080, 1080], '1440p': [1440, 1440], '4K': [2160, 2160] },
    '4:3': { '720p': [960, 720], '1080p': [1440, 1080], '1440p': [1920, 1440], '4K': [2880, 2160] },
  };

  it('computes even landscape/portrait/square/classic dimensions for every bucket', () => {
    for (const [aspect, byRes] of Object.entries(expected)) {
      for (const res of RESOLUTION_KEYS) {
        const dims = computeExportDimensions(aspect as '16:9', res);
        expect([dims.width, dims.height], `${aspect} ${res}`).toEqual(byRes[res]);
        expect(dims.width % 2).toBe(0);
        expect(dims.height % 2).toBe(0);
      }
    }
  });

  it('keeps the short edge equal to the bucket size', () => {
    for (const res of RESOLUTION_KEYS) {
      for (const aspect of ['16:9', '9:16', '1:1', '4:3'] as const) {
        const d = computeExportDimensions(aspect, res);
        expect(Math.min(d.width, d.height)).toBe(RESOLUTION_SHORT_EDGE[res]);
      }
    }
  });
});

describe('file naming', () => {
  it('sanitizes characters Windows forbids and collapses whitespace', () => {
    expect(sanitizeFileBase('My: Demo / "Hero" <v2>?')).toBe('My Demo Hero v2');
    expect(sanitizeFileBase('  lots   of   space  ')).toBe('lots of space');
    expect(sanitizeFileBase('')).toBe('CursorFlow Export');
    expect(sanitizeFileBase('bad\\name|with*chars\u0001')).toBe('badnamewithchars');
    expect(sanitizeFileBase('   ')).toBe('CursorFlow Export');
  });

  it('formats compact timestamps', () => {
    expect(formatCompactTimestamp(new Date(2026, 11, 29, 19, 5, 9))).toBe('20261229-190509');
    expect(formatCompactTimestamp(new Date(2027, 0, 1, 0, 0, 0))).toBe('20270101-000000');
  });

  it('builds default export filenames with format extension', () => {
    const d = new Date(2026, 11, 29, 19, 5, 9);
    expect(defaultExportFileName('Sample Demo', 'mp4', d)).toBe('Sample Demo-20261229-190509.mp4');
    expect(defaultExportFileName('A/B: Test', 'webm', d)).toBe('AB Test-20261229-190509.webm');
    expect(defaultExportFileName('', 'gif', d)).toBe('CursorFlow Export-20261229-190509.gif');
  });
});

describe('formatClock', () => {
  it('formats mm:ss.cc with flooring on centiseconds', () => {
    expect(formatClock(0)).toBe('00:00.00');
    expect(formatClock(6)).toBe('00:06.00');
    expect(formatClock(6.5)).toBe('00:06.50');
    expect(formatClock(1.239)).toBe('00:01.23');
    expect(formatClock(65.5)).toBe('01:05.50');
    expect(formatClock(61.234)).toBe('01:01.23');
    expect(formatClock(3599.99)).toBe('59:59.99');
  });

  it('clamps negative and non-finite values to zero', () => {
    expect(formatClock(-4)).toBe('00:00.00');
    expect(formatClock(Number.NaN)).toBe('00:00.00');
    expect(formatClock(Number.POSITIVE_INFINITY)).toBe('00:00.00');
  });
});
