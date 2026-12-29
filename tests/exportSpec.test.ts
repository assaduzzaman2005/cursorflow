import { describe, expect, it } from 'vitest';
import {
  QSV_PROBE_ARGS, X264_PROBE_ARGS, buildAudioGraph, buildGifInvocations, buildRemuxInvocation, buildStreamEncodeInvocation,
  inputArgsRaw, resolveEncoderLabel, type EncodePlanInput, type ExportAudioTrackSpec, type ExportClipSpec,
} from '../src/shared/exportSpec';

const clip: ExportClipSpec = { sourceIn: 0, sourceOut: 6, speed: 1 };

function plan(overrides: Partial<EncodePlanInput> = {}): EncodePlanInput {
  return {
    format: 'mp4', width: 1920, height: 1080, fps: 60, frameCount: 360, duration: 6, outputPath: 'out.mp4',
    encoder: 'libx264', quality: 'standard', audioTracks: [], clips: [clip], ...overrides,
  };
}

function argValue(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

/** Last occurrence — output-side flags like `-pix_fmt` also appear earlier in the rawvideo input args. */
function lastArgValue(args: string[], flag: string): string | undefined {
  const i = args.lastIndexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

function filterGraph(args: string[]): string {
  return argValue(args, '-filter_complex') || '';
}

describe('encoder probes', () => {
  it('QSV probe runs a real 1 s 1280×720@30 testsrc encode and is non-interactive', () => {
    expect(QSV_PROBE_ARGS).toEqual([
      '-nostdin', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=30',
      '-t', '1', '-c:v', 'h264_qsv', '-f', 'null', '-',
    ]);
    expect(QSV_PROBE_ARGS.filter((a) => a === 'testsrc=size=1280x720:rate=30')).toHaveLength(1);
    expect(argValue(QSV_PROBE_ARGS, '-t')).toBe('1');
    expect(argValue(QSV_PROBE_ARGS, '-c:v')).toBe('h264_qsv');
  });

  it('x264 probe is also a real 1 s encode with -nostdin', () => {
    expect(X264_PROBE_ARGS[0]).toBe('-nostdin');
    expect(argValue(X264_PROBE_ARGS, '-c:v')).toBe('libx264');
    expect(argValue(X264_PROBE_ARGS, '-i')).toBe('testsrc=size=1280x720:rate=30');
    expect(argValue(X264_PROBE_ARGS, '-t')).toBe('1');
  });
});

describe('inputArgsRaw', () => {
  it('describes raw RGBA stdin', () => {
    expect(inputArgsRaw(1920, 1080, 60)).toEqual([
      '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '1920x1080', '-r', '60', '-i', 'pipe:0',
    ]);
    expect(inputArgsRaw(1080, 1920, 30, 'raw.rgba').slice(-2)).toEqual(['-i', 'raw.rgba']);
  });
});

describe('buildAudioGraph', () => {
  it('returns nothing when there are no audio tracks', () => {
    expect(buildAudioGraph([], [clip], 6)).toEqual({ parts: [], outputLabel: null });
  });

  it('trims, speed-maps, gates/volumes and pads a single track', () => {
    const tracks: ExportAudioTrackSpec[] = [{ path: 'a.wav', kind: 'system', volume: 0.75 }];
    const g = buildAudioGraph(tracks, [{ sourceIn: 1, sourceOut: 4, speed: 2 }], 1.5);
    expect(g.outputLabel).toBe('aout');
    expect(g.parts).toEqual([
      '[1:a]atrim=start=1.0:end=4.0,asetpts=PTS-STARTPTS,atempo=2.0[a0seq]',
      '[a0seq]volume=0.75[amix_t0]',
      '[amix_t0]apad,atrim=0:1.5[aout]',
    ]);
  });

  it('applies the noise gate to the mic track only, clamped to [0.0005, 0.5]', () => {
    const tracks: ExportAudioTrackSpec[] = [
      { path: 's.wav', kind: 'system', volume: 1, noiseGate: true, gateThreshold: 0.01 },
      { path: 'm.wav', kind: 'mic', volume: 0.5, noiseGate: true, gateThreshold: 5 },
      { path: 'm2.wav', kind: 'mic', volume: 0.25, noiseGate: false, gateThreshold: 0.01 },
      { path: 'm3.wav', kind: 'mic', volume: 0.1, noiseGate: true, gateThreshold: 0 },
    ];
    const g = buildAudioGraph(tracks, [clip], 6);
    const text = g.parts.join(';');
    expect(g.parts[1]).toBe('[a0seq]volume=1.0[amix_t0]'); // system track never gated
    expect(g.parts[3]).toContain('agate=threshold=0.5:ratio=2:attack=5:release=80,volume=0.5[amix_t1]');
    expect(g.parts[5]).toBe('[a2seq]volume=0.25[amix_t2]'); // gate disabled for this mic
    expect(g.parts[7]).toContain('agate=threshold=0.0005:ratio=2:attack=5:release=80,volume=0.1[amix_t3]');
    expect(g.parts[g.parts.length - 1]).toBe('[amix_t0][amix_t1][amix_t2][amix_t3]amix=inputs=4:normalize=0:duration=longest,apad,atrim=0:6.0[aout]');
    expect(text).toContain('[2:a]atrim=start=0.0:end=6.0');
    expect(text).toContain('[3:a]atrim=start=0.0:end=6.0');
    expect(text).toContain('[4:a]atrim=start=0.0:end=6.0');
  });

  it('concatenates trimmed clip segments with per-clip atempo when a project is split', () => {
    const clips: ExportClipSpec[] = [
      { sourceIn: 0, sourceOut: 2, speed: 1 },
      { sourceIn: 3.5, sourceOut: 5, speed: 2 },
      { sourceIn: 1, sourceOut: 2, speed: 0.25 },
      { sourceIn: 2, sourceOut: 3, speed: 9 },
    ];
    const g = buildAudioGraph([{ path: 's.wav', kind: 'system', volume: 1 }], clips, 4);
    expect(g.parts[0]).toBe('[1:a]atrim=start=0.0:end=2.0,asetpts=PTS-STARTPTS,atempo=1.0[a0c0]');
    expect(g.parts[1]).toBe('[1:a]atrim=start=3.5:end=5.0,asetpts=PTS-STARTPTS,atempo=2.0[a0c1]');
    // atempo is clamped to the 0.5–2.0 range FFmpeg's single-stage atempo accepts.
    expect(g.parts[2]).toContain('atempo=0.5[a0c2]');
    expect(g.parts[3]).toContain('atempo=2.0[a0c3]');
    expect(g.parts[4]).toBe('[a0c0][a0c1][a0c2][a0c3]concat=n=4:v=0:a=1[a0seq]');
    expect(g.parts[5]).toBe('[a0seq]volume=1.0[amix_t0]');
  });

  it('passes through untouched when a track has no clips', () => {
    const g = buildAudioGraph([{ path: 's.wav', kind: 'system', volume: 0.3 }], [], 6);
    expect(g.parts[0]).toBe('[1:a]volume=0.3[amix_t0]');
  });

  it('guards against inverted clip ranges and zero duration', () => {
    const g = buildAudioGraph([{ path: 's.wav', kind: 'mic', volume: 1 }], [{ sourceIn: 5, sourceOut: 2, speed: 1 }], 0);
    expect(g.parts[0]).toContain('atrim=start=5.0:end=5.01');
    expect(g.parts[g.parts.length - 1]).toContain('atrim=0:0.001');
  });
});

describe('buildStreamEncodeInvocation — MP4', () => {
  it('QSV standard plan', () => {
    const inv = buildStreamEncodeInvocation(plan({ encoder: 'h264_qsv' }));
    expect(inv.tempFiles).toEqual([]);
    expect(inv.args[0]).toBe('-y');
    expect(inv.args[1]).toBe('-nostdin');
    expect(inv.args.slice(2, 4)).toEqual(['-hide_banner', '-loglevel']);
    // Raw RGBA input from stdin, flipped vertically + converted to nv12 for QSV.
    expect(inv.args.join(' ')).toContain('-f rawvideo -pix_fmt rgba -s 1920x1080 -r 60 -i pipe:0');
    expect(inv.filter).toBe('[0:v]vflip,format=nv12[v]');
    expect(argValue(inv.args, '-filter_complex')).toBe(inv.filter);
    expect(inv.args).toContain('-an');
    expect(argValue(inv.args, '-map')).toBe('[v]');
    expect(argValue(inv.args, '-c:v')).toBe('h264_qsv');
    expect(argValue(inv.args, '-preset')).toBe('veryfast');
    expect(argValue(inv.args, '-global_quality')).toBe('20');
    expect(lastArgValue(inv.args, '-pix_fmt')).toBe('yuv420p');
    expect(argValue(inv.args, '-r')).toBe('60');
    expect(argValue(inv.args, '-t')).toBe('6.0');
    expect(inv.args.slice(-3)).toEqual(['-f', 'mp4', 'out.mp4']);
    expect(inv.args.join(' ')).toContain('-color_primaries bt709 -color_trc bt709 -colorspace bt709 -f mp4 out.mp4');
  });

  it('maps quality presets to QSV global_quality 18/20/24', () => {
    expect(argValue(buildStreamEncodeInvocation(plan({ encoder: 'h264_qsv', quality: 'high' })).args, '-global_quality')).toBe('18');
    expect(argValue(buildStreamEncodeInvocation(plan({ encoder: 'h264_qsv', quality: 'standard' })).args, '-global_quality')).toBe('20');
    expect(argValue(buildStreamEncodeInvocation(plan({ encoder: 'h264_qsv', quality: 'small' })).args, '-global_quality')).toBe('24');
  });

  it('libx264 plan uses CRF 18, veryfast, high profile and faststart', () => {
    for (const [quality, crf] of [['high', '16'], ['standard', '18'], ['small', '23']] as const) {
      const inv = buildStreamEncodeInvocation(plan({ encoder: 'libx264', quality }));
      expect(inv.filter).toBe('[0:v]vflip,format=yuv420p[v]');
      expect(argValue(inv.args, '-c:v')).toBe('libx264');
      expect(argValue(inv.args, '-crf')).toBe(crf);
      expect(argValue(inv.args, '-preset')).toBe('veryfast');
      expect(argValue(inv.args, '-profile:v')).toBe('high');
      expect(argValue(inv.args, '-movflags')).toBe('+faststart');
      expect(inv.args).not.toContain('-global_quality');
      expect(inv.args.join(' ')).not.toContain('h264_qsv');
    }
  });

  it('defaults to libx264 when encoder is missing, and passes -y -nostdin first', () => {
    const inv = buildStreamEncodeInvocation(plan({ encoder: undefined }));
    expect(argValue(inv.args, '-c:v')).toBe('libx264');
    expect(inv.args.slice(0, 2)).toEqual(['-y', '-nostdin']);
    expect(inv.args.slice(-3)).toEqual(['-f', 'mp4', 'out.mp4']);
  });

  it('weaves audio inputs, maps and AAC settings into MP4', () => {
    const tracks: ExportAudioTrackSpec[] = [
      { path: 'C:/p/system.wav', kind: 'system', volume: 0.75 },
      { path: 'C:/p/mic.wav', kind: 'mic', volume: 0.7, noiseGate: true, gateThreshold: 0.018 },
    ];
    const inv = buildStreamEncodeInvocation(plan({ encoder: 'h264_qsv', audioTracks: tracks }));
    const i0 = inv.args.indexOf('-i');
    expect(inv.args[i0 + 1]).toBe('pipe:0');
    expect(inv.args[i0 + 3]).toBe('C:/p/system.wav');
    expect(inv.args[i0 + 5]).toBe('C:/p/mic.wav');
    expect(inv.filter).toBe(
      '[0:v]vflip,format=nv12[v];'
      + '[1:a]atrim=start=0.0:end=6.0,asetpts=PTS-STARTPTS,atempo=1.0[a0seq];[a0seq]volume=0.75[amix_t0];'
      + '[2:a]atrim=start=0.0:end=6.0,asetpts=PTS-STARTPTS,atempo=1.0[a1seq];[a1seq]agate=threshold=0.018:ratio=2:attack=5:release=80,volume=0.7[amix_t1];'
      + '[amix_t0][amix_t1]amix=inputs=2:normalize=0:duration=longest,apad,atrim=0:6.0[aout]',
    );
    expect(inv.args).not.toContain('-an');
    const maps = inv.args.reduce<string[]>((acc, a, i) => (a === '-map' ? [...acc, inv.args[i + 1]] : acc), []);
    expect(maps).toEqual(['[v]', '[aout]']);
    expect(argValue(inv.args, '-c:a')).toBe('aac');
    expect(argValue(inv.args, '-b:a')).toBe('192k');
    expect(argValue(inv.args, '-ar')).toBe('48000');
  });
});

describe('buildStreamEncodeInvocation — WebM', () => {
  it('always uses libvpx-vp9 and ignores the MP4 encoder choice', () => {
    const inv = buildStreamEncodeInvocation(plan({ format: 'webm', encoder: 'h264_qsv', outputPath: 'out.webm' }));
    expect(inv.filter).toBe('[0:v]vflip,format=yuv420p[v]');
    expect(argValue(inv.args, '-c:v')).toBe('libvpx-vp9');
    expect(argValue(inv.args, '-b:v')).toBe('0');
    expect(argValue(inv.args, '-crf')).toBe('30');
    expect(argValue(inv.args, '-deadline')).toBe('good');
    expect(argValue(inv.args, '-cpu-used')).toBe('4');
    expect(argValue(inv.args, '-row-mt')).toBe('1');
    expect(inv.args.join(' ')).not.toContain('h264_qsv');
    expect(inv.args.join(' ')).not.toContain('-color_primaries');
    expect(inv.args.slice(-3)).toEqual(['-f', 'webm', 'out.webm']);
  });

  it('maps quality presets to VP9 CRF 26/30/36', () => {
    expect(argValue(buildStreamEncodeInvocation(plan({ format: 'webm', quality: 'high' })).args, '-crf')).toBe('26');
    expect(argValue(buildStreamEncodeInvocation(plan({ format: 'webm', quality: 'standard' })).args, '-crf')).toBe('30');
    expect(argValue(buildStreamEncodeInvocation(plan({ format: 'webm', quality: 'small' })).args, '-crf')).toBe('36');
  });

  it('encodes WebM audio as libopus (AAC is not a valid WebM codec)', () => {
    const tracks: ExportAudioTrackSpec[] = [
      { path: 'C:/p/system.wav', kind: 'system', volume: 0.75 },
      { path: 'C:/p/mic.wav', kind: 'mic', volume: 0.7, noiseGate: true, gateThreshold: 0.018 },
    ];
    const inv = buildStreamEncodeInvocation(plan({ format: 'webm', audioTracks: tracks, outputPath: 'out.webm' }));
    const maps = inv.args.reduce<string[]>((acc, a, i) => (a === '-map' ? [...acc, inv.args[i + 1]] : acc), []);
    expect(maps).toEqual(['[v]', '[aout]']);
    expect(argValue(inv.args, '-c:a')).toBe('libopus');
    expect(argValue(inv.args, '-b:a')).toBe('160k');
    expect(argValue(inv.args, '-ar')).toBe('48000');
    expect(inv.args).not.toContain('aac');
  });
});

describe('buildGifInvocations', () => {
  it('requires raw and palette paths', () => {
    expect(() => buildGifInvocations(plan({ format: 'gif' }))).toThrow(/rawPath/);
    expect(() => buildGifInvocations(plan({ format: 'gif', rawPath: 'r.rgba' }))).toThrow(/palettePath/);
  });

  it('builds a two-pass palettegen → paletteuse pipeline from the raw precache', () => {
    const { pass1, pass2 } = buildGifInvocations(plan({
      format: 'gif', width: 1920, height: 1080, outputPath: 'out.gif', rawPath: 'frames.rgba', palettePath: 'palette.png',
    }));
    for (const inv of [pass1, pass2]) {
      expect(inv.args[0]).toBe('-y');
      expect(inv.args[1]).toBe('-nostdin');
      expect(inv.args.join(' ')).toContain('-f rawvideo -pix_fmt rgba -s 1920x1080 -r 60 -i frames.rgba');
      expect(inv.tempFiles).toEqual(['frames.rgba', 'palette.png']);
    }
    expect(argValue(pass1.args, '-vf')).toBe('vflip,scale=960:-2:flags=lanczos,palettegen=max_colors=256:stats_mode=diff:reserve_transparent=0');
    expect(pass1.args[pass1.args.length - 1]).toBe('palette.png');
    expect(pass2.args.join(' ')).toContain('-i palette.png');
    expect(argValue(pass2.args, '-lavfi')).toBe('[0:v]vflip,scale=960:-2:flags=lanczos[x];[x][1:v]paletteuse=dither=sierra2_4a:diff_mode=rectangle');
    const loopIdx = pass2.args.indexOf('-loop');
    expect(pass2.args[loopIdx + 1]).toBe('0');
    expect(pass2.args[pass2.args.length - 1]).toBe('out.gif');
  });

  it('never upscales GIFs wider than the 960 px cap', () => {
    const { pass1 } = buildGifInvocations(plan({
      format: 'gif', width: 640, height: 360, rawPath: 'r.rgba', palettePath: 'p.png',
    }));
    expect(argValue(pass1.args, '-vf')).toContain('scale=640:-2');
    const portrait = buildGifInvocations(plan({
      format: 'gif', width: 1080, height: 1920, rawPath: 'r.rgba', palettePath: 'p.png',
    }));
    expect(argValue(portrait.pass1.args, '-vf')).toContain('scale=960:-2');
  });
});

describe('buildRemuxInvocation (WebCodecs fast path)', () => {
  const tracks: ExportAudioTrackSpec[] = [
    { path: 'system.wav', kind: 'system', volume: 0.8 },
    { path: 'mic.wav', kind: 'mic', volume: 1, noiseGate: true, gateThreshold: 0.03 },
  ];

  it('copies the encoded H.264 video and adds AAC-LC audio from the project graph', () => {
    const inv = buildRemuxInvocation({
      videoPath: 'video-only.mp4', outputPath: 'out.mp4', duration: 6, audioTracks: tracks,
      clips: [{ sourceIn: 0.5, sourceOut: 6.5, speed: 1 }],
    });
    expect(inv.args[0]).toBe('-y');
    expect(inv.args[1]).toBe('-nostdin');
    // Input 0 is the WebCodecs video-only MP4; audio inputs follow.
    expect(inv.args.indexOf('-i')).toBe(5);
    expect(inv.args[6]).toBe('video-only.mp4');
    expect(inv.args[7]).toBe('-i');
    expect(inv.args[8]).toBe('system.wav');
    expect(inv.args[9]).toBe('-i');
    expect(inv.args[10]).toBe('mic.wav');
    expect(lastArgValue(inv.args, '-c:v')).toBe('copy');
    expect(argValue(inv.args, '-map')).toBe('0:v:0');
    expect(inv.args).toContain('[aout]');
    expect(lastArgValue(inv.args, '-c:a')).toBe('aac');
    expect(lastArgValue(inv.args, '-b:a')).toBe('192k');
    expect(lastArgValue(inv.args, '-ar')).toBe('48000');
    expect(lastArgValue(inv.args, '-movflags')).toBe('+faststart');
    expect(lastArgValue(inv.args, '-t')).toBe('6.0');
    expect(lastArgValue(inv.args, '-f')).toBe('mp4');
    expect(inv.args[inv.args.length - 1]).toBe('out.mp4');
    // Audio graph uses inputs 1 and 2 and gates the mic track.
    expect(inv.filter).toContain('[1:a]atrim=start=0.5:end=6.5,asetpts=PTS-STARTPTS,atempo=1.0[a0seq]');
    expect(inv.filter).toContain('[2:a]atrim=start=0.5:end=6.5,asetpts=PTS-STARTPTS,atempo=1.0[a1seq]');
    expect(inv.filter).toContain('agate=threshold=0.03:ratio=2:attack=5:release=80');
    expect(inv.filter).toContain('amix=inputs=2:normalize=0:duration=longest');
    expect(inv.args.join(' ')).not.toContain('rawvideo');
  });

  it('omits audio options when there are no tracks (video-only MP4)', () => {
    const inv = buildRemuxInvocation({
      videoPath: 'video-only.mp4', outputPath: 'out.mp4', duration: 3.5, audioTracks: [], clips: [],
    });
    expect(inv.filter).toBe('');
    expect(inv.args).not.toContain('-filter_complex');
    expect(inv.args).toEqual(expect.arrayContaining(['-map', '0:v:0', '-c:v', 'copy', '-an']));
    expect(inv.args).not.toContain('aac');
    expect(lastArgValue(inv.args, '-t')).toBe('3.5');
    expect(lastArgValue(inv.args, '-movflags')).toBe('+faststart');
  });
});

describe('resolveEncoderLabel', () => {
  it('labels each format/encoder combination', () => {
    expect(resolveEncoderLabel({ format: 'mp4', encoder: 'h264_qsv' })).toBe('h264_qsv');
    expect(resolveEncoderLabel({ format: 'mp4', encoder: 'libx264' })).toBe('libx264');
    expect(resolveEncoderLabel({ format: 'mp4' })).toBe('libx264');
    expect(resolveEncoderLabel({ format: 'webm', encoder: 'h264_qsv' })).toBe('libvpx-vp9');
    expect(resolveEncoderLabel({ format: 'gif' })).toBe('gif');
  });
});
