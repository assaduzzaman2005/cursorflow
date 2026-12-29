import { describe, expect, it } from 'vitest';
import { computePeaksFromFloat, encodeWav, parseWavInfo, parseWavPeaks } from '../src/engine/wav';

function ascii(bytes: Uint8Array, start: number, len: number): string {
  return String.fromCharCode(...Array.from(bytes.slice(start, start + len)));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe('encodeWav', () => {
  it('writes a canonical 16-bit mono PCM RIFF header', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1]);
    const wav = encodeWav(samples, 48000);
    expect(wav.byteLength).toBe(44 + samples.length * 2);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    expect(ascii(wav, 0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + samples.length * 2);
    expect(ascii(wav, 8, 4)).toBe('WAVE');
    expect(ascii(wav, 12, 4)).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(48000);
    expect(view.getUint32(28, true)).toBe(96000); // byte rate
    expect(view.getUint16(32, true)).toBe(2); // block align
    expect(view.getUint16(34, true)).toBe(16); // bits
    expect(ascii(wav, 36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(samples.length * 2);
  });

  it('scales and clamps float samples to int16', () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 0.5, -0.5, 2, -2]), 48000);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    const at = (i: number) => view.getInt16(44 + i * 2, true);
    expect(at(0)).toBe(0);
    expect(at(1)).toBe(32767);
    expect(at(2)).toBe(-32768);
    expect(at(3)).toBe(16384);
    expect(at(4)).toBe(-16384);
    expect(at(5)).toBe(32767);
    expect(at(6)).toBe(-32768);
  });

  it('defaults to 48 kHz and handles an empty buffer', () => {
    const empty = encodeWav(new Float32Array(0));
    expect(empty.byteLength).toBe(44);
    expect(parseWavInfo(toArrayBuffer(empty))).toEqual({
      sampleRate: 48000, channels: 1, bitsPerSample: 16, duration: 0, frames: 0,
    });
  });
});

describe('parseWavInfo', () => {
  it('round-trips encoded audio', () => {
    const samples = new Float32Array(4800);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.sin((i / 48000) * 2 * Math.PI * 440) * 0.4;
    const info = parseWavInfo(toArrayBuffer(encodeWav(samples, 48000)));
    expect(info.sampleRate).toBe(48000);
    expect(info.channels).toBe(1);
    expect(info.bitsPerSample).toBe(16);
    expect(info.frames).toBe(4800);
    expect(info.duration).toBeCloseTo(0.1, 12);
  });

  it('supports custom sample rates', () => {
    const info = parseWavInfo(toArrayBuffer(encodeWav(new Float32Array(22050), 22050)));
    expect(info.sampleRate).toBe(22050);
    expect(info.duration).toBeCloseTo(1.0, 6);
  });

  it('rejects non-WAV buffers', () => {
    expect(() => parseWavInfo(new ArrayBuffer(10))).toThrow(/RIFF\/WAVE/);
    const garbage = new Uint8Array(80);
    expect(() => parseWavInfo(toArrayBuffer(garbage))).toThrow();
  });

  it('rejects non-PCM formats', () => {
    const wav = encodeWav(new Float32Array(16), 48000);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    view.setUint16(20, 3, true); // IEEE float
    expect(() => parseWavInfo(toArrayBuffer(wav))).toThrow(/Unsupported WAV format 3/);
  });
});

describe('computePeaksFromFloat', () => {
  it('returns zeros for empty input', () => {
    expect(Array.from(computePeaksFromFloat(new Float32Array(0), 8))).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('buckets by peak absolute amplitude and clamps to 1', () => {
    const samples = new Float32Array([0, 0.25, -0.5, 0.1, 0.9, -0.2, 1.5, -0.3]);
    const peaks = computePeaksFromFloat(samples, 4);
    // Two samples per bucket: [0, .25] → .25, [-.5, .1] → .5, [.9, -.2] → .9, [1.5, -.3] → clamped 1.
    const got = Array.from(peaks);
    expect(got).toHaveLength(4);
    [0.25, 0.5, 0.9, 1].forEach((v, i) => expect(got[i]).toBeCloseTo(v, 6));
  });

  it('handles fewer samples than buckets', () => {
    const peaks = computePeaksFromFloat(new Float32Array([0.5, -0.25, 0.75]), 5);
    expect(peaks).toHaveLength(5);
    expect(Math.max(...Array.from(peaks))).toBeCloseTo(0.75, 6);
    for (const p of Array.from(peaks)) expect(p).toBeGreaterThanOrEqual(0);
  });
});

describe('parseWavPeaks', () => {
  it('extracts normalized peaks from an encoded full-scale sine', () => {
    const n = 4800;
    const samples = new Float32Array(n);
    for (let i = 0; i < n; i++) samples[i] = Math.sin((i / 48000) * 2 * Math.PI * 440);
    const parsed = parseWavPeaks(toArrayBuffer(encodeWav(samples, 48000)), 100);
    expect(parsed.frames).toBe(n);
    expect(parsed.sampleRate).toBe(48000);
    expect(parsed.peaks).toHaveLength(100);
    expect(Math.max(...Array.from(parsed.peaks))).toBeGreaterThan(0.98);
    expect(Math.min(...Array.from(parsed.peaks))).toBeGreaterThan(0.05); // 44.1 samples per bucket in a pure tone
    for (const p of Array.from(parsed.peaks)) expect(p).toBeLessThanOrEqual(1);
  });

  it('returns all zeros for an empty data chunk', () => {
    const parsed = parseWavPeaks(toArrayBuffer(encodeWav(new Float32Array(0), 48000)), 16);
    expect(Array.from(parsed.peaks)).toEqual(new Array(16).fill(0));
    expect(parsed.frames).toBe(0);
  });

  it('peaks track a known amplitude envelope', () => {
    const n = 8000;
    const samples = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const amp = i < n / 2 ? 0.25 : 0.75;
      samples[i] = (i % 2 === 0 ? 1 : -1) * amp;
    }
    const parsed = parseWavPeaks(toArrayBuffer(encodeWav(samples, 48000)), 10);
    for (let b = 0; b < 5; b++) expect(parsed.peaks[b]).toBeCloseTo(0.25, 2);
    for (let b = 5; b < 10; b++) expect(parsed.peaks[b]).toBeCloseTo(0.75, 2);
  });
});
