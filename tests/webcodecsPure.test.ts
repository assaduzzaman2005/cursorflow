import { describe, expect, it } from 'vitest';
import {
  chooseH264CodecStrings, isFastCodecFrameKeyframe, keyframeIndexBefore, parseIvf, pickFrameIndexForTime,
  sourceWebCodecsCodec, vp8IsKeyframe, vp9IsKeyframe, vp9Profile, vp9WebCodecsString, webcodecsBitrate,
  webcodecsKeyframeInterval,
} from '../src/engine/webcodecsPure';

/** Builds a minimal IVF file with the given VP9/VP8 payloads and timestamps. */
function makeIvf(opts: { fourcc?: string; width?: number; height?: number; rate?: number; scale?: number; frames?: Array<{ pts: number; data: number[] }> } = {}): Uint8Array {
  const { fourcc = 'VP90', width = 1920, height = 1080, rate = 1000, scale = 1 } = opts;
  const frames = opts.frames ?? [
    { pts: 0, data: [0x82, 0x49, 0x83, 0x42] },
    { pts: 14, data: [0x86, 0x11, 0x22] },
  ];
  const header = new Uint8Array(32);
  const dv = new DataView(header.buffer);
  header.set([0x44, 0x4b, 0x49, 0x46], 0); // DKIF
  dv.setUint16(4, 0, true);
  dv.setUint16(6, 32, true);
  header.set(Buffer.from(fourcc, 'ascii'), 8);
  dv.setUint16(12, width, true);
  dv.setUint16(14, height, true);
  dv.setUint32(16, rate, true);
  dv.setUint32(20, scale, true);
  dv.setUint32(24, frames.length, true);
  const chunks: Uint8Array[] = [header];
  for (const f of frames) {
    const rec = new Uint8Array(12 + f.data.length);
    const rdv = new DataView(rec.buffer);
    rdv.setUint32(0, f.data.length, true);
    rdv.setBigInt64(4, BigInt(f.pts), true);
    rec.set(f.data, 12);
    chunks.push(rec);
  }
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

describe('VP9 / VP8 keyframe parsing', () => {
  it('classifies VP9 key and inter frames from the uncompressed header byte', () => {
    // 0x82 = profile 0, show_existing_frame 0, frame_type 0 (KEY_FRAME) — as emitted by MediaRecorder.
    expect(vp9IsKeyframe(new Uint8Array([0x82]))).toBe(true);
    expect(vp9Profile(new Uint8Array([0x82]))).toBe(0);
    // 0x86 = profile 0, show_existing_frame 0, frame_type 1 (INTER_FRAME).
    expect(vp9IsKeyframe(new Uint8Array([0x86]))).toBe(false);
    expect(vp9IsKeyframe(new Uint8Array([0x80]))).toBe(true);
    expect(vp9IsKeyframe(new Uint8Array([]))).toBe(false);
  });

  it('uses the profile-3 bit layout for profile 3 streams', () => {
    // 0xB0 = marker 10, profile_low 1, profile_high 1 (profile 3), reserved 0, show_existing 0, frame_type 0.
    expect(vp9Profile(new Uint8Array([0xb0]))).toBe(3);
    expect(vp9IsKeyframe(new Uint8Array([0xb0]))).toBe(true);
    // show_existing_frame = 1 → not a keyframe.
    expect(vp9IsKeyframe(new Uint8Array([0xb4]))).toBe(false);
    // frame_type = 1 → inter frame.
    expect(vp9IsKeyframe(new Uint8Array([0xb2]))).toBe(false);
    expect(vp9WebCodecsString(3)).toBe('vp09.03.10.08');
  });

  it('detects VP8 keyframes via frame tag bit 0 and the 9d 01 2a start code', () => {
    const key = new Uint8Array([0x10, 0x00, 0x00, 0x9d, 0x01, 0x2a, 0, 0, 0, 0]);
    expect(vp8IsKeyframe(key)).toBe(true);
    expect(vp8IsKeyframe(new Uint8Array([0x11, 0x00, 0x00, 0x9d, 0x01, 0x2a, 0, 0, 0, 0]))).toBe(false);
    expect(vp8IsKeyframe(new Uint8Array([0x10, 0x00, 0x00, 0x9d, 0x01, 0x2b, 0, 0, 0, 0]))).toBe(false);
    expect(vp8IsKeyframe(key.subarray(0, 6))).toBe(false);
    expect(isFastCodecFrameKeyframe('vp8', key)).toBe(true);
    expect(isFastCodecFrameKeyframe('vp9', new Uint8Array([0x82]))).toBe(true);
  });
});

describe('parseIvf', () => {
  it('parses header fields, timestamps and keyframe flags', () => {
    const ivf = parseIvf(makeIvf());
    expect(ivf).toMatchObject({ fourcc: 'VP90', codec: 'vp9', width: 1920, height: 1080, timeScale: 1000, timebase: 1, declaredFrames: 2 });
    expect(ivf.frames).toHaveLength(2);
    expect(ivf.frames[0]).toMatchObject({ size: 4, key: true, ptsUs: 0 });
    expect(ivf.frames[1]).toMatchObject({ size: 3, key: false, ptsUs: 14000 });
    expect(Array.from(ivf.frames[0].data)).toEqual([0x82, 0x49, 0x83, 0x42]);
  });

  it('applies the IVF timebase (seconds = pts * scale / rate)', () => {
    const ivf = parseIvf(makeIvf({
      fourcc: 'VP80', rate: 90000, scale: 1, width: 640, height: 360,
      frames: [{ pts: 0, data: [0x10, 0, 0, 0x9d, 0x01, 0x2a, 0, 0] }, { pts: 900, data: [0x11, 0, 0, 0, 0, 0, 0, 0] }],
    }));
    expect(ivf.codec).toBe('vp8');
    expect(ivf.frames[1].key).toBe(false);
    expect(ivf.frames[1].ptsUs).toBe(10_000); // 900 ticks * 1 / 90000 s = 0.01 s
  });

  it('maps unknown fourccs to codec "unknown" and rejects malformed input', () => {
    const unknown = parseIvf(makeIvf({ fourcc: 'H264' }));
    expect(unknown.codec).toBe('unknown');
    expect(unknown.frames.every((f) => !f.key)).toBe(true);
    expect(sourceWebCodecsCodec(unknown)).toBeNull();
    expect(() => parseIvf(new Uint8Array(8))).toThrow(/too small/);
    expect(() => parseIvf(makeIvf().fill(0, 0, 4))).toThrow(/signature/);
    expect(() => parseIvf(makeIvf({ frames: [] }))).toThrow(/no frames/);
  });

  it('stops cleanly at a truncated trailing frame instead of throwing', () => {
    const full = makeIvf();
    const truncated = full.subarray(0, full.length - 3); // second frame payload is cut short
    const parsed = parseIvf(truncated);
    expect(parsed.frames).toHaveLength(1);
    expect(parsed.declaredFrames).toBe(2);
  });

  it('derives the WebCodecs codec string from the codec and first keyframe profile', () => {
    expect(sourceWebCodecsCodec(parseIvf(makeIvf()))).toBe('vp09.00.10.08');
    const p2 = makeIvf({ frames: [{ pts: 0, data: [0x92, 0, 0] }] }); // profile bits 0b10 → profile 2
    expect(sourceWebCodecsCodec(parseIvf(p2))).toBe('vp09.02.10.08');
    expect(sourceWebCodecsCodec({ codec: 'vp8', frames: [] })).toBe('vp8');
    expect(vp9WebCodecsString(7)).toBe('vp09.03.10.08');
    expect(vp9WebCodecsString(-1)).toBe('vp09.00.10.08');
  });
});

describe('chooseH264CodecStrings', () => {
  it('picks the lowest sufficient level and lists higher levels as fallbacks', () => {
    expect(chooseH264CodecStrings(1280, 720, 30).candidates[0]).toBe('avc1.64001f'); // 3.1
    expect(chooseH264CodecStrings(1920, 1080, 30).candidates[0]).toBe('avc1.640028'); // 4.0
    expect(chooseH264CodecStrings(1920, 1080, 60).candidates[0]).toBe('avc1.64002a'); // 4.2
    expect(chooseH264CodecStrings(2560, 1440, 60).candidates[0]).toBe('avc1.640033'); // 5.1
    expect(chooseH264CodecStrings(3840, 2160, 60).candidates[0]).toBe('avc1.640034'); // 5.2
  });

  it('always emits high-profile strings in ascending level order', () => {
    const { candidates } = chooseH264CodecStrings(1920, 1080, 60);
    expect(candidates.every((c) => c.startsWith('avc1.6400'))).toBe(true);
    expect(candidates[0]).toBe('avc1.64002a');
    expect(candidates).toContain('avc1.640033');
    expect(candidates[candidates.length - 1]).toBe('avc1.640034');
  });
});

describe('rate-control helpers', () => {
  it('maps quality presets to sane bitrates and clamps extremes', () => {
    expect(webcodecsBitrate(1920, 1080, 60, 'standard')).toBe(7_962_624);
    expect(webcodecsBitrate(1920, 1080, 60, 'high')).toBe(13_685_760);
    expect(webcodecsBitrate(1920, 1080, 60, 'small')).toBe(4_478_976);
    expect(webcodecsBitrate(64, 64, 30, 'small')).toBe(1_500_000);
    expect(webcodecsBitrate(7680, 4320, 60, 'high')).toBe(80_000_000);
    expect(webcodecsBitrate(1280, 720, 30, 'high')).toBeGreaterThan(webcodecsBitrate(1280, 720, 30, 'standard'));
    expect(webcodecsBitrate(1280, 720, 30, 'standard')).toBeGreaterThan(webcodecsBitrate(1280, 720, 30, 'small'));
  });

  it('uses a 2-second keyframe cadence', () => {
    expect(webcodecsKeyframeInterval(60)).toBe(120);
    expect(webcodecsKeyframeInterval(30)).toBe(60);
    expect(webcodecsKeyframeInterval(1)).toBe(2);
  });
});

describe('frame selection helpers', () => {
  it('picks the newest frame at or before the requested time', () => {
    const ts = [0, 33_000, 66_000, 250_000];
    expect(pickFrameIndexForTime(ts, -10)).toBe(0);
    expect(pickFrameIndexForTime(ts, 0)).toBe(0);
    expect(pickFrameIndexForTime(ts, 32_999)).toBe(0);
    expect(pickFrameIndexForTime(ts, 33_000)).toBe(1);
    expect(pickFrameIndexForTime(ts, 100_000)).toBe(2);
    expect(pickFrameIndexForTime(ts, 250_000)).toBe(3);
    expect(pickFrameIndexForTime(ts, 9_999_999)).toBe(3);
    expect(pickFrameIndexForTime([], 0)).toBe(-1);
  });

  it('finds the preceding keyframe for decoder restarts', () => {
    const frames = [true, false, false, true, false, true, false].map((key) => ({ key }));
    expect(keyframeIndexBefore(frames, 0)).toBe(0);
    expect(keyframeIndexBefore(frames, 2)).toBe(0);
    expect(keyframeIndexBefore(frames, 3)).toBe(3);
    expect(keyframeIndexBefore(frames, 4)).toBe(3);
    expect(keyframeIndexBefore(frames, 6)).toBe(5);
    expect(keyframeIndexBefore(frames, 99)).toBe(5);
    expect(keyframeIndexBefore(frames, -5)).toBe(0);
    expect(keyframeIndexBefore([{ key: false }, { key: false }], 1)).toBe(1);
  });
});
