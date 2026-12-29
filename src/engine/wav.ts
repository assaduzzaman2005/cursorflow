// PCM WAV helpers used by the capture controller, demo generator, waveform display and tests.

export function encodeWav(samples: Float32Array, sampleRate = 48000): Uint8Array {
  const numFrames = samples.length;
  const dataSize = numFrames * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  let off = 44;
  for (let i = 0; i < numFrames; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), true);
    off += 2;
  }
  return new Uint8Array(buffer);
}

export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  duration: number;
  frames: number;
}

export function parseWavInfo(buffer: ArrayBuffer): WavInfo {
  const view = new DataView(buffer);
  const tag = (off: number) => String.fromCharCode(view.getUint8(off), view.getUint8(off + 1), view.getUint8(off + 2), view.getUint8(off + 3));
  if (buffer.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a RIFF/WAVE file');
  let off = 12;
  let channels = 1;
  let sampleRate = 48000;
  let bitsPerSample = 16;
  let audioFormat = 1;
  let dataSize = 0;
  while (off + 8 <= buffer.byteLength) {
    const id = tag(off);
    const size = view.getUint32(off + 4, true);
    const body = off + 8;
    if (id === 'fmt ') {
      audioFormat = view.getUint16(body, true);
      channels = Math.max(1, view.getUint16(body + 2, true));
      sampleRate = view.getUint32(body + 4, true);
      bitsPerSample = view.getUint16(body + 14, true);
    } else if (id === 'data') {
      dataSize = Math.min(size, buffer.byteLength - body);
      break;
    }
    off = body + size + (size % 2);
  }
  if (audioFormat !== 1) throw new Error(`Unsupported WAV format ${audioFormat}`);
  const bytesPerFrame = channels * (bitsPerSample / 8);
  const frames = Math.floor(dataSize / Math.max(1, bytesPerFrame));
  return { sampleRate, channels, bitsPerSample, duration: frames / sampleRate, frames };
}

/** Computes normalized peak buckets for waveform painting. */
export function computePeaksFromFloat(samples: Float32Array, buckets: number): Float32Array {
  const peaks = new Float32Array(buckets);
  if (!samples.length) return peaks;
  const step = samples.length / buckets;
  for (let b = 0; b < buckets; b++) {
    const start = Math.floor(b * step);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((b + 1) * step)));
    let peak = 0;
    for (let i = start; i < end; i++) {
      const a = Math.abs(samples[i]);
      if (a > peak) peak = a;
    }
    peaks[b] = Math.min(1, peak);
  }
  return peaks;
}

export function parseWavPeaks(buffer: ArrayBuffer, buckets = 1400): WavInfo & { peaks: Float32Array } {
  const info = parseWavInfo(buffer);
  const view = new DataView(buffer);
  const tag = (off: number) => String.fromCharCode(view.getUint8(off), view.getUint8(off + 1), view.getUint8(off + 2), view.getUint8(off + 3));
  let off = 12;
  let dataOff = 44;
  let dataSize = 0;
  while (off + 8 <= buffer.byteLength) {
    const id = tag(off);
    const size = view.getUint32(off + 4, true);
    if (id === 'data') { dataOff = off + 8; dataSize = Math.min(size, buffer.byteLength - dataOff); break; }
    off = off + 8 + size + (size % 2);
  }
  const bytesPerSample = info.bitsPerSample / 8;
  const bytesPerFrame = Math.max(1, info.channels * bytesPerSample);
  const frames = Math.floor(dataSize / bytesPerFrame);
  const peaks = new Float32Array(buckets);
  if (frames <= 0) return { ...info, peaks };
  for (let b = 0; b < buckets; b++) {
    const f0 = Math.floor((b * frames) / buckets);
    const f1 = Math.min(frames, Math.max(f0 + 1, Math.floor(((b + 1) * frames) / buckets)));
    let peak = 0;
    for (let f = f0; f < f1; f++) {
      const base = dataOff + f * bytesPerFrame;
      for (let c = 0; c < info.channels; c++) {
        const p = base + c * bytesPerSample;
        let v = 0;
        if (info.bitsPerSample === 16) v = view.getInt16(p, true) / 32768;
        else if (info.bitsPerSample === 8) v = (view.getUint8(p) - 128) / 128;
        else if (info.bitsPerSample === 32) v = view.getInt32(p, true) / 2147483648;
        const a = Math.abs(v);
        if (a > peak) peak = a;
      }
    }
    peaks[b] = Math.min(1, peak);
  }
  return { ...info, peaks };
}
