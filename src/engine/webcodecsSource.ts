// Sequential VP8/VP9 frame source backed by a WebCodecs VideoDecoder.
// MediaRecorder WebM captures have very sparse keyframes (often one every ~2 s), so seeking an
// HTMLVideoElement per output frame forces a re-decode from the nearest keyframe every time.
// A decoder fed monotonically from the IVF-demuxed bitstream decodes in O(frames) instead.
import {
  keyframeIndexBefore, pickFrameIndexForTime, sourceWebCodecsCodec,
  type FastCodec, type IvfFrame, type ParsedIvf,
} from './webcodecsPure';

export type HwAccel = 'no-preference' | 'prefer-hardware' | 'prefer-software';

export interface SequentialSourceOptions {
  hardwareAcceleration?: HwAccel;
  maxDecodeQueue?: number;
  maxQueuedFrames?: number;
}

export class SequentialVideoSource {
  readonly codec: FastCodec;
  readonly width: number;
  readonly height: number;
  readonly codecString: string;
  private readonly frames: IvfFrame[];
  private readonly timestamps: number[];
  private readonly frameDurationUs: number;
  private readonly hardwareAcceleration: HwAccel;
  private readonly maxDecodeQueue: number;
  private readonly maxQueuedFrames: number;
  private decoder: VideoDecoder | null = null;
  private queue: VideoFrame[] = [];
  private current: VideoFrame | null = null;
  private nextIndex = 0;
  private flushing = false;
  private flushed = false;
  private error: string | null = null;
  private waiters: Array<() => void> = [];
  private closed = false;

  private constructor(parsed: ParsedIvf, codec: FastCodec, codecString: string, opts: SequentialSourceOptions) {
    this.frames = parsed.frames;
    this.timestamps = parsed.frames.map((f) => f.ptsUs);
    this.codec = codec;
    this.width = parsed.width;
    this.height = parsed.height;
    this.codecString = codecString;
    this.hardwareAcceleration = opts.hardwareAcceleration || 'prefer-hardware';
    this.maxDecodeQueue = Math.max(1, opts.maxDecodeQueue ?? 6);
    this.maxQueuedFrames = Math.max(2, opts.maxQueuedFrames ?? 16);
    // Median inter-frame duration, used only as a hint for the EncodedVideoChunk constructor.
    if (parsed.frames.length > 1) {
      const ds = parsed.frames.slice(1, 13).map((f, i) => Math.max(0, f.ptsUs - parsed.frames[i].ptsUs)).sort((a, b) => a - b);
      this.frameDurationUs = ds[Math.floor(ds.length / 2)] || 16667;
    } else {
      this.frameDurationUs = 16667;
    }
  }

  /** Returns null when the decoder cannot handle the bitstream in this environment. */
  static async create(parsed: ParsedIvf, opts: SequentialSourceOptions = {}): Promise<SequentialVideoSource | null> {
    if (parsed.codec === 'unknown') return null;
    const codecString = sourceWebCodecsCodec(parsed);
    if (!codecString) return null;
    if (typeof VideoDecoder === 'undefined' || typeof VideoFrame === 'undefined' || typeof EncodedVideoChunk === 'undefined') return null;
    const firstKey = parsed.frames.findIndex((f) => f.key);
    if (firstKey < 0) return null;
    const hw: HwAccel[] = [opts.hardwareAcceleration || 'prefer-hardware', 'no-preference'];
    let chosen: HwAccel | null = null;
    for (const candidate of hw) {
      try {
        const config: VideoDecoderConfig = {
          codec: codecString, codedWidth: parsed.width, codedHeight: parsed.height, hardwareAcceleration: candidate,
        };
        const sup = await VideoDecoder.isConfigSupported(config);
        if (sup.supported) { chosen = candidate; break; }
      } catch { /* try next */ }
    }
    if (!chosen) return null;
    const src = new SequentialVideoSource(parsed, parsed.codec, codecString, { ...opts, hardwareAcceleration: chosen });
    src.startDecoder(firstKey);
    return src;
  }

  private closeDecoder(): void {
    if (this.current) { try { this.current.close(); } catch { /* ignore */ } this.current = null; }
    for (const f of this.queue) { try { f.close(); } catch { /* ignore */ } }
    this.queue = [];
    if (this.decoder) {
      try { if (this.decoder.state !== 'closed') this.decoder.close(); } catch { /* ignore */ }
      this.decoder = null;
    }
  }

  private startDecoder(startIndex: number): void {
    this.closeDecoder();
    this.nextIndex = Math.max(0, Math.min(this.frames.length - 1, startIndex));
    this.flushing = false;
    this.flushed = false;
    this.error = null;
    const decoder = new VideoDecoder({
      output: (frame) => this.onDecoded(frame),
      error: (e) => { this.error = e.message || String(e); this.wake(); },
    });
    this.decoder = decoder;
    try {
      decoder.configure({
        codec: this.codecString, codedWidth: this.width, codedHeight: this.height, hardwareAcceleration: this.hardwareAcceleration,
      });
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
      return;
    }
    this.pump();
  }

  private onDecoded(frame: VideoFrame): void {
    if (this.closed) { try { frame.close(); } catch { /* ignore */ } return; }
    this.queue.push(frame);
    this.pump();
    this.wake();
  }

  /** Feeds bounded chunks to the decoder and schedules flush once the tail of the stream is queued. */
  private pump(): void {
    const dec = this.decoder;
    if (!dec || this.closed || this.error) return;
    if (dec.state !== 'configured') return;
    while (this.nextIndex < this.frames.length && dec.decodeQueueSize < this.maxDecodeQueue && this.queue.length < this.maxQueuedFrames) {
      const f = this.frames[this.nextIndex++];
      try {
        dec.decode(new EncodedVideoChunk({
          type: f.key ? 'key' : 'delta', timestamp: f.ptsUs, duration: this.frameDurationUs, data: f.data as BufferSource,
        }));
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err);
        this.wake();
        return;
      }
    }
    if (this.nextIndex >= this.frames.length && !this.flushing && !this.flushed) {
      this.flushing = true;
      dec.flush().then(() => {
        this.flushed = true;
        this.flushing = false;
        this.wake();
      }).catch((err) => {
        this.error = err instanceof Error ? err.message : String(err);
        this.wake();
      });
    }
  }

  private wake(): void {
    const ws = this.waiters;
    this.waiters = [];
    for (const w of ws) w();
  }

  private waitForOutput(): Promise<void> {
    return new Promise<void>((resolve) => {
      let done = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        if (done) return;
        done = true;
        if (timer !== undefined) clearTimeout(timer);
        const i = this.waiters.indexOf(finish);
        if (i >= 0) this.waiters.splice(i, 1);
        resolve();
      };
      this.waiters.push(finish);
      timer = setTimeout(finish, 4);
    });
  }

  private setCurrent(frame: VideoFrame): void {
    if (this.current && this.current !== frame) { try { this.current.close(); } catch { /* ignore */ } }
    this.current = frame;
  }

  private restartFor(targetUs: number): void {
    const idx = pickFrameIndexForTime(this.timestamps, targetUs);
    const key = keyframeIndexBefore(this.frames, Math.max(0, idx));
    this.startDecoder(key);
  }

  /**
   * Returns the decoded frame visible at `timeSec` (the newest frame whose timestamp is <= target).
   * The returned VideoFrame stays owned by this source; callers must not close it. Sequential calls
   * with non-decreasing times never rewind the decoder.
   */
  async frameAt(timeSec: number): Promise<VideoFrame | null> {
    if (this.closed) throw new Error('Video source is closed');
    const targetUs = Math.round(Math.max(0, timeSec) * 1e6);
    if (this.current && targetUs < this.current.timestamp - 1000) this.restartFor(targetUs);
    for (;;) {
      if (this.error) throw new Error(`Video decode failed: ${this.error}`);
      while (this.queue.length > 0 && this.queue[0].timestamp <= targetUs) {
        this.setCurrent(this.queue.shift()!);
      }
      if (this.current && this.current.timestamp <= targetUs) {
        // Correct newest frame is held. Done once a later frame is queued or the stream is drained.
        if (this.queue.length > 0 || this.flushed) break;
      } else if (!this.current && this.queue.length > 0) {
        // Target precedes the first decoded frame: hold the first frame.
        this.setCurrent(this.queue.shift()!);
        break;
      } else if (this.flushed) {
        break;
      }
      this.pump();
      await this.waitForOutput();
    }
    this.pump();
    return this.current;
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.wake();
    this.closeDecoder();
  }
}
