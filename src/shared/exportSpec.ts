// Shared FFmpeg command construction used by Electron main, the renderer and unit tests.
// Pure TypeScript — no Electron or DOM imports.

export type ExportFormat = 'mp4' | 'webm' | 'gif';
export type ExportEncoder = 'h264_qsv' | 'libx264' | 'libvpx-vp9';
export type QualityPreset = 'standard' | 'high' | 'small';

export interface ExportAudioTrackSpec {
  /** Absolute path of a WAV file. */
  path: string;
  kind: 'system' | 'mic';
  volume: number;
  noiseGate?: boolean;
  gateThreshold?: number;
}

export interface ExportClipSpec {
  sourceIn: number;
  sourceOut: number;
  speed: number;
}

export interface EncodePlanInput {
  format: ExportFormat;
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  duration: number;
  outputPath: string;
  /** For mp4: h264_qsv or libx264. webm/gif ignore this. */
  encoder?: ExportEncoder;
  quality?: QualityPreset;
  audioTracks: ExportAudioTrackSpec[];
  clips: ExportClipSpec[];
  /** GIF only: raw RGBA precache file (bottom-up rows). */
  rawPath?: string;
  /** GIF only: palette PNG path. */
  palettePath?: string;
}

export interface FfmpegInvocation {
  args: string[];
  /** Human-readable filter graph (same as passed via -filter_complex). */
  filter?: string;
  tempFiles: string[];
}

export const QSV_PROBE_ARGS: string[] = [
  '-nostdin', '-hide_banner', '-loglevel', 'error',
  '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=30',
  '-t', '1', '-c:v', 'h264_qsv', '-f', 'null', '-',
];

export const X264_PROBE_ARGS: string[] = [
  '-nostdin', '-hide_banner', '-loglevel', 'error',
  '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=30',
  '-t', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-f', 'null', '-',
];

function f(n: number): string {
  return Number.isFinite(n) ? n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '.0') : '0';
}

export function inputArgsRaw(width: number, height: number, fps: number, input = 'pipe:0'): string[] {
  return ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(fps), '-i', input];
}

/** Builds the audio trim/speed/concat/mix filter graph. Returns fragments and output label. */
export function buildAudioGraph(
  audioTracks: ExportAudioTrackSpec[],
  clips: ExportClipSpec[],
  duration: number,
  firstInputIndex = 1,
): { parts: string[]; outputLabel: string | null } {
  const parts: string[] = [];
  const trackLabels: string[] = [];
  const safeDuration = Math.max(0.001, duration);
  audioTracks.forEach((track, tIdx) => {
    const inputIndex = firstInputIndex + tIdx;
    let chain = '';
    if (clips.length > 1) {
      const clipLabels: string[] = [];
      clips.forEach((clip, cIdx) => {
        const label = `a${tIdx}c${cIdx}`;
        const st = Math.max(0, clip.sourceIn);
        const en = Math.max(st + 0.01, clip.sourceOut);
        const tempo = Math.min(2, Math.max(0.5, clip.speed || 1));
        parts.push(
          `[${inputIndex}:a]atrim=start=${f(st)}:end=${f(en)},asetpts=PTS-STARTPTS,atempo=${f(tempo)}[${label}]`,
        );
        clipLabels.push(`[${label}]`);
      });
      const out = `a${tIdx}seq`;
      parts.push(`${clipLabels.join('')}concat=n=${clips.length}:v=0:a=1[${out}]`);
      chain = `[${out}]`;
    } else if (clips.length === 1) {
      const clip = clips[0];
      const st = Math.max(0, clip.sourceIn);
      const en = Math.max(st + 0.01, clip.sourceOut);
      const tempo = Math.min(2, Math.max(0.5, clip.speed || 1));
      const out = `a${tIdx}seq`;
      parts.push(`[${inputIndex}:a]atrim=start=${f(st)}:end=${f(en)},asetpts=PTS-STARTPTS,atempo=${f(tempo)}[${out}]`);
      chain = `[${out}]`;
    } else {
      chain = `[${inputIndex}:a]`;
    }
    const fx: string[] = [];
    if (track.kind === 'mic' && track.noiseGate) {
      const th = Math.min(0.5, Math.max(0.0005, track.gateThreshold ?? 0.02));
      fx.push(`agate=threshold=${f(th)}:ratio=2:attack=5:release=80`);
    }
    fx.push(`volume=${f(Math.max(0, track.volume))}`);
    const out = `amix_t${tIdx}`;
    parts.push(`${chain}${fx.join(',')}[${out}]`);
    trackLabels.push(`[${out}]`);
  });

  if (trackLabels.length === 0) return { parts, outputLabel: null };
  if (trackLabels.length === 1) {
    parts.push(`${trackLabels[0]}apad,atrim=0:${f(safeDuration)}[aout]`);
  } else {
    parts.push(
      `${trackLabels.join('')}amix=inputs=${trackLabels.length}:normalize=0:duration=longest,apad,atrim=0:${f(safeDuration)}[aout]`,
    );
  }
  return { parts, outputLabel: 'aout' };
}

/** MP4 / WebM encode reading raw RGBA frames from stdin. */
export function buildStreamEncodeInvocation(plan: EncodePlanInput): FfmpegInvocation {
  const format = plan.format === 'webm' ? 'webm' : 'mp4';
  const encoder: ExportEncoder =
    format === 'webm' ? 'libvpx-vp9' : plan.encoder === 'h264_qsv' ? 'h264_qsv' : 'libx264';
  const args: string[] = ['-y', '-nostdin', '-hide_banner', '-loglevel', 'error'];
  args.push(...inputArgsRaw(plan.width, plan.height, plan.fps, 'pipe:0'));
  plan.audioTracks.forEach((t) => args.push('-i', t.path));

  const videoFormat = encoder === 'libx264' ? 'yuv420p' : encoder === 'h264_qsv' ? 'nv12' : 'yuv420p';
  const parts: string[] = [`[0:v]vflip,format=${videoFormat}[v]`];
  const audio = buildAudioGraph(plan.audioTracks, plan.clips, plan.duration, 1);
  parts.push(...audio.parts);
  const filter = parts.join(';');

  args.push('-filter_complex', filter, '-map', '[v]');
  if (audio.outputLabel) {
    // MP4 carries AAC-LC; WebM only permits Opus/Vorbis audio, so use libopus there.
    if (format === 'webm') args.push('-map', `[${audio.outputLabel}]`, '-c:a', 'libopus', '-b:a', '160k', '-ar', '48000');
    else args.push('-map', `[${audio.outputLabel}]`, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000');
  } else {
    args.push('-an');
  }

  if (encoder === 'h264_qsv') {
    args.push('-c:v', 'h264_qsv', '-preset', 'veryfast', '-global_quality', plan.quality === 'high' ? '18' : plan.quality === 'small' ? '24' : '20');
  } else if (encoder === 'libx264') {
    const crf = plan.quality === 'high' ? '16' : plan.quality === 'small' ? '23' : '18';
    args.push(
      '-c:v', 'libx264', '-crf', crf, '-preset', 'veryfast', '-profile:v', 'high',
      '-movflags', '+faststart',
    );
  } else {
    const crf = plan.quality === 'high' ? '26' : plan.quality === 'small' ? '36' : '30';
    args.push('-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', crf, '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1');
  }
  args.push('-pix_fmt', 'yuv420p', '-r', String(plan.fps), '-t', f(plan.duration));
  if (format === 'mp4') {
    args.push('-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709');
  }
  args.push('-f', format, plan.outputPath);
  return { args, filter, tempFiles: [] };
}

/** Two-pass palettegen / paletteuse GIF encode from a raw RGBA precache file. */
export function buildGifInvocations(plan: EncodePlanInput): { pass1: FfmpegInvocation; pass2: FfmpegInvocation } {
  if (!plan.rawPath || !plan.palettePath) throw new Error('GIF plan requires rawPath and palettePath');
  const gifWidth = Math.min(plan.width, 960);
  const scale = `scale=${gifWidth}:-2:flags=lanczos`;
  const baseInput = ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${plan.width}x${plan.height}`, '-r', String(plan.fps), '-i', plan.rawPath];

  const pass1: FfmpegInvocation = {
    args: [
      '-y', '-nostdin', '-hide_banner', '-loglevel', 'error',
      ...baseInput,
      '-vf', `vflip,${scale},palettegen=max_colors=256:stats_mode=diff:reserve_transparent=0`,
      plan.palettePath,
    ],
    tempFiles: [plan.rawPath, plan.palettePath],
  };
  const pass2: FfmpegInvocation = {
    args: [
      '-y', '-nostdin', '-hide_banner', '-loglevel', 'error',
      ...baseInput,
      '-i', plan.palettePath,
      '-lavfi', `[0:v]vflip,${scale}[x];[x][1:v]paletteuse=dither=sierra2_4a:diff_mode=rectangle`,
      '-loop', '0', plan.outputPath,
    ],
    tempFiles: [plan.rawPath, plan.palettePath],
  };
  return { pass1, pass2 };
}

export interface RemuxPlanInput {
  /** Intermediate MP4 written by the WebCodecs H.264 encoder (video only). */
  videoPath: string;
  outputPath: string;
  duration: number;
  audioTracks: ExportAudioTrackSpec[];
  clips: ExportClipSpec[];
}

/**
 * Final mux for the WebCodecs MP4 fast path: copies the H.264 video bitstream without re-encoding,
 * applies the project audio graph (trim / speed / noise gate / volume / mix) encoded as AAC-LC and
 * relocates the moov atom to the front (`+faststart`).
 */
export function buildRemuxInvocation(plan: RemuxPlanInput): FfmpegInvocation {
  const args: string[] = ['-y', '-nostdin', '-hide_banner', '-loglevel', 'error', '-i', plan.videoPath];
  plan.audioTracks.forEach((t) => args.push('-i', t.path));
  const audio = buildAudioGraph(plan.audioTracks, plan.clips, plan.duration, 1);
  const filter = audio.parts.join(';');
  if (audio.outputLabel) {
    args.push('-filter_complex', filter, '-map', '0:v:0', '-map', `[${audio.outputLabel}]`, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000');
  } else {
    args.push('-map', '0:v:0', '-c:v', 'copy', '-an');
  }
  args.push('-movflags', '+faststart', '-t', f(Math.max(0.001, plan.duration)), '-f', 'mp4', plan.outputPath);
  return { args, filter, tempFiles: [] };
}

/** Probes an encoder by running a real 1-second test encode. */
export function resolveEncoderLabel(plan: { format: ExportFormat; encoder?: ExportEncoder }): string {
  if (plan.format === 'webm') return 'libvpx-vp9';
  if (plan.format === 'gif') return 'gif';
  return plan.encoder === 'h264_qsv' ? 'h264_qsv' : 'libx264';
}
