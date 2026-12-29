// Pure helpers for the WebCodecs fast export path (no DOM / Electron imports so Vitest can cover them).
// Screen captures are demuxed by FFmpeg into an IVF container (`-c:v copy`), parsed here into
// keyframe-annotated EncodedVideoChunk descriptors for WebCodecs VideoDecoder.

export type FastCodec = 'vp9' | 'vp8';

export interface IvfFrame {
  /** Byte length of the compressed frame payload. */
  size: number;
  /** Presentation timestamp in microseconds. */
  ptsUs: number;
  /** Raw IVF timestamp in timebase units. */
  pts: number;
  key: boolean;
  data: Uint8Array;
}

export interface ParsedIvf {
  fourcc: string;
  codec: FastCodec | 'unknown';
  width: number;
  height: number;
  /** IVF rate field (ticks per second). */
  timeScale: number;
  /** IVF scale field (seconds per tick numerator): seconds = pts * scale / rate. */
  timebase: number;
  /** Frame count declared in the header (may disagree with actual frames in truncated files). */
  declaredFrames: number;
  frames: IvfFrame[];
}

export class WebCodecsUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebCodecsUnavailableError';
  }
}

/**
 * VP9 keyframe detection from the uncompressed frame header.
 * Bits (MSB first): frame_marker(2)=2, profile_low(1), profile_high(1),
 * [reserved_zero(1) if profile==3], show_existing_frame(1), frame_type(1) where 0 = KEY_FRAME.
 */
export function vp9IsKeyframe(data: Uint8Array): boolean {
  if (!data.length) return false;
  const b = data[0];
  const profile = vp9Profile(data);
  if (profile === 3) {
    const showExisting = (b >> 2) & 1;
    const frameType = (b >> 1) & 1;
    return showExisting === 0 && frameType === 0;
  }
  const showExisting = (b >> 3) & 1;
  const frameType = (b >> 2) & 1;
  return showExisting === 0 && frameType === 0;
}

/** VP9 profile (0..3) from the first byte of a frame. */
export function vp9Profile(data: Uint8Array): number {
  if (!data.length) return 0;
  const b = data[0];
  return (((b >> 4) & 1) << 1) | ((b >> 5) & 1);
}

/** VP8 keyframe detection: frame tag bit 0 == 0 and the 3-byte keyframe start code 9d 01 2a. */
export function vp8IsKeyframe(data: Uint8Array): boolean {
  if (data.length < 10) return false;
  if ((data[0] & 1) !== 0) return false;
  return data[3] === 0x9d && data[4] === 0x01 && data[5] === 0x2a;
}

export function isFastCodecFrameKeyframe(codec: FastCodec, data: Uint8Array): boolean {
  return codec === 'vp9' ? vp9IsKeyframe(data) : vp8IsKeyframe(data);
}

function fourccToCodec(fourcc: string): FastCodec | 'unknown' {
  const f = fourcc.replace(/\0/g, '').trim().toUpperCase();
  if (f === 'VP90') return 'vp9';
  if (f === 'VP80') return 'vp8';
  return 'unknown';
}

/** Parses an IVF stream (as produced by `ffmpeg -c:v copy -f ivf`) into frame chunks. */
export function parseIvf(input: ArrayBuffer | Uint8Array): ParsedIvf {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 32) throw new Error('IVF data is too small');
  const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (sig !== 'DKIF') throw new Error(`Invalid IVF signature: ${JSON.stringify(sig)}`);
  const headerLen = dv.getUint16(6, true);
  if (headerLen < 32 || headerLen > bytes.byteLength) throw new Error(`Invalid IVF header length: ${headerLen}`);
  const fourcc = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  const codec = fourccToCodec(fourcc);
  const width = dv.getUint16(12, true);
  const height = dv.getUint16(14, true);
  const timeScale = Math.max(1, dv.getUint32(16, true));
  const timebase = Math.max(1, dv.getUint32(20, true));
  const declaredFrames = dv.getUint32(24, true);
  const frames: IvfFrame[] = [];
  let off = headerLen;
  while (off + 12 <= bytes.byteLength) {
    const size = dv.getUint32(off, true);
    const pts = Number(dv.getBigInt64(off + 4, true));
    const start = off + 12;
    const end = start + size;
    if (size <= 0 || end > bytes.byteLength) break;
    const data = bytes.subarray(start, end);
    const key = codec === 'unknown' ? false : isFastCodecFrameKeyframe(codec, data);
    frames.push({ size, pts, ptsUs: Math.round((pts * timebase * 1e6) / timeScale), key, data });
    off = end;
  }
  if (!frames.length) throw new Error('IVF container has no frames');
  return { fourcc, codec, width, height, timeScale, timebase, declaredFrames, frames };
}

/** WebCodecs codec string for a VP9 stream (8-bit 4:2:0 assumed; profile read from the first keyframe). */
export function vp9WebCodecsString(profile: number): string {
  const p = Math.max(0, Math.min(3, Math.trunc(profile)));
  return `vp09.${String(p).padStart(2, '0')}.10.08`;
}

/** WebCodecs codec string for the demuxed source, or null when unsupported. */
export function sourceWebCodecsCodec(parsed: Pick<ParsedIvf, 'codec' | 'frames'>): string | null {
  if (parsed.codec === 'vp8') return 'vp8';
  if (parsed.codec === 'vp9') {
    const firstKey = parsed.frames.find((f) => f.key);
    return vp9WebCodecsString(firstKey ? vp9Profile(firstKey.data) : 0);
  }
  return null;
}

/** Index of the last keyframe at or before `index` (used when restarting a decoder for backward jumps). */
export function keyframeIndexBefore(frames: Array<{ key: boolean }>, index: number): number {
  const capped = Math.max(0, Math.min(frames.length - 1, Math.trunc(index)));
  for (let i = capped; i >= 0; i--) if (frames[i].key) return i;
  return capped;
}

export interface H264CodecChoice {
  /** Candidate `avc1.*` codec strings, most appropriate first (all valid for the dimensions). */
  candidates: string[];
  /** The level chosen for the first candidate (e.g. "2a" for 4.2). */
  level: string;
}

interface H264Level { code: string; maxFs: number; maxMbps: number; }

// ITU-T H.264 Annex A Table A-1 (frame size in macroblocks, macroblocks per second).
const H264_LEVELS: H264Level[] = [
  { code: '1e', maxFs: 1620, maxMbps: 40500 },   // 3.0
  { code: '1f', maxFs: 3600, maxMbps: 108000 },  // 3.1
  { code: '20', maxFs: 5120, maxMbps: 216000 },  // 3.2
  { code: '28', maxFs: 8192, maxMbps: 245760 },  // 4.0
  { code: '29', maxFs: 8192, maxMbps: 245760 },  // 4.1 (same limits as 4.0)
  { code: '2a', maxFs: 8704, maxMbps: 522240 },  // 4.2 (1080p60)
  { code: '32', maxFs: 22080, maxMbps: 589824 }, // 5.0
  { code: '33', maxFs: 36864, maxMbps: 983040 }, // 5.1 (1440p60 / 4K30)
  { code: '34', maxFs: 36864, maxMbps: 2073600 },// 5.2 (4K60)
];

/** High-profile H.264 codec strings (`avc1.6400LL`) suitable for the given output geometry. */
export function chooseH264CodecStrings(width: number, height: number, fps: number): H264CodecChoice {
  const mbW = Math.ceil(Math.max(16, width) / 16);
  const mbH = Math.ceil(Math.max(16, height) / 16);
  const frameMbs = mbW * mbH;
  const mbPerSec = frameMbs * Math.max(1, fps);
  let start = H264_LEVELS.findIndex((l) => frameMbs <= l.maxFs && mbPerSec <= l.maxMbps);
  if (start < 0) start = H264_LEVELS.length - 1;
  const ordered = H264_LEVELS.slice(start);
  // Prefer the minimal level, then progressively higher levels as fallbacks.
  const candidates = ordered.map((l) => `avc1.6400${l.code}`);
  return { candidates, level: ordered[0].code };
}

/** Target video bitrate (bits/s) mapped from the Standard/High/Small quality presets. */
export function webcodecsBitrate(width: number, height: number, fps: number, quality: 'standard' | 'high' | 'small'): number {
  const bitsPerPixel = quality === 'high' ? 0.11 : quality === 'small' ? 0.036 : 0.064;
  const raw = Math.round(width * height * fps * bitsPerPixel);
  return Math.max(1_500_000, Math.min(80_000_000, raw));
}

/** Keyframe cadence for WebCodecs H.264: every 2 seconds (at least one keyframe at frame 0). */
export function webcodecsKeyframeInterval(fps: number): number {
  return Math.max(1, Math.round(fps * 2));
}

/**
 * Picks the decoded frame on screen at `targetUs` from frames sorted by presentation time:
 * the frame with the greatest timestamp <= targetUs (or the first frame when targetUs precedes all).
 * Returns the index into `timestamps`, or -1 if none.
 */
export function pickFrameIndexForTime(timestamps: number[], targetUs: number): number {
  if (!timestamps.length) return -1;
  if (targetUs < timestamps[0]) return 0;
  let lo = 0;
  let hi = timestamps.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (timestamps[mid] <= targetUs) lo = mid; else hi = mid - 1;
  }
  return lo;
}
