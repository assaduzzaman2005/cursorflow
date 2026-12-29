import type { ExportAudioTrackSpec, ExportClipSpec, ExportEncoder, ExportFormat, QualityPreset } from './exportSpec';

export type CapturedSourceKind = 'screen' | 'window';

export interface SourceInfo {
  id: string;
  name: string;
  kind: CapturedSourceKind;
  displayId: string;
  thumbnailDataUrl: string;
  appIconDataUrl?: string | null;
}

export interface PhysicalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EncoderStatus {
  encoder: 'h264_qsv' | 'libx264';
  qsvOk: boolean;
  cached: boolean;
  probedAt: string;
  probeMs: number;
  detail?: string;
}

export interface AppInfo {
  version: string;
  platform: NodeJS.Platform | string;
  electron: string;
  chrome: string;
  node: string;
  ffmpegPath: string;
  ffprobePath: string;
  telemetryPath: string;
  telemetryAvailable: boolean;
  ffmpegAvailable: boolean;
  encoder: EncoderStatus;
  configPath: string;
  appPath: string;
  userData: string;
  gpu: { vendor?: string; renderer?: string; software?: boolean };
}

export interface ConfigureCaptureRequest {
  sourceId: string;
  displayId?: string;
  hwnd?: number;
  bounds?: PhysicalRect;
  systemAudio: boolean;
  fps: number;
}

export interface ConfigureCaptureResult {
  sourceId: string;
  bounds?: PhysicalRect;
  hwnd?: number;
  systemAudio: boolean;
}

export interface TelemetryStartRequest {
  bounds?: PhysicalRect;
  hwnd?: number;
  pollHz?: number;
  outputPath?: string;
}

export interface TelemetryStartResult {
  started: boolean;
  helper: boolean;
  startedAt: number;
  path?: string;
  error?: string;
}

export interface TelemetryStopResult {
  eventCount: number;
  path: string;
  helper: boolean;
}

export interface TelemetryLineEvent {
  t: number;
  x?: number;
  y?: number;
  e: 'move' | 'down' | 'up' | 'key' | 'wheel';
  btn?: 'left' | 'right' | 'middle';
  shape?: string;
  combo?: string;
}

export interface ProjectBundle {
  dir: string;
  project: unknown;
  assetPaths: Record<string, string | undefined>;
  assetUrls: Record<string, string | undefined>;
  missing: string[];
}

export interface ProjectCreateResult {
  dir: string;
  name: string;
}

export interface SaveProjectRequest {
  dir: string;
  project: unknown;
}

export interface WriteAssetRequest {
  dir: string;
  /** Relative file name inside the bundle, e.g. "screen.webm" or "assets/bg.png". */
  name: string;
  data: Uint8Array | ArrayBuffer;
}

export interface WriteAssetResult {
  path: string;
  url: string;
  name: string;
}

export type ExportEncoderUsed = 'h264_qsv' | 'libx264' | 'h264_webcodecs' | 'libvpx-vp9' | 'gif';

export interface PreparedVideoSource {
  ok: boolean;
  codec?: 'vp9' | 'vp8';
  width?: number;
  height?: number;
  frames?: number;
  /** Temp IVF bitstream produced by FFmpeg (`-c:v copy -f ivf`). */
  ivfPath?: string;
  /** cflow:// URL that serves the IVF file to the renderer. */
  url?: string;
  error?: string;
}

export interface WcBeginResult {
  jobId: string;
  videoPath: string;
}

export interface WcWriteRequest {
  jobId: string;
  position: number;
  data: Uint8Array;
}

export interface WcProgressRequest {
  jobId: string;
  frames: number;
  totalFrames: number;
}

export interface WcFinishRequest {
  jobId: string;
  outputPath: string;
  duration: number;
  frames: number;
  audioTracks: ExportAudioTrackSpec[];
  clips: ExportClipSpec[];
}

export interface ExportStartRequest {
  outputPath: string;
  format: ExportFormat;
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  duration: number;
  preferEncoder?: ExportEncoder;
  quality: QualityPreset;
  audioTracks: ExportAudioTrackSpec[];
  clips: ExportClipSpec[];
  gifRawPath?: string;
  gifPalettePath?: string;
  /** If true, ffmpeg is probed for QSV when cache is empty. */
  allowQsv?: boolean;
}

export interface ExportStartResult {
  jobId: string;
  encoderUsed: ExportEncoderUsed;
  ffmpegPath: string;
}

export interface ExportProgress {
  jobId: string;
  stage: 'encoding' | 'palettegen' | 'paletteuse' | 'finalizing';
  frames: number;
  totalFrames: number;
  fps: number;
  elapsedSec: number;
  etaSec: number;
  outputPath: string;
}

export interface ExportResult {
  ok: true;
  outputPath: string;
  framesWritten: number;
  elapsedSec: number;
  encoderUsed: string;
  fileSize: number;
  logTail?: string;
}

export interface ExportFailure {
  ok: false;
  message: string;
  encoderUsed?: string;
  qsvFailed?: boolean;
  logTail?: string;
}

export type ExportOutcome = ExportResult | ExportFailure;

export interface SaveDialogOptions {
  title?: string;
  defaultPath?: string;
  filters?: Array<{ name: string; extensions: string[] }>;
}

export interface CursorFlowAPI {
  appInfo(): Promise<AppInfo>;
  listSources(types?: CapturedSourceKind[]): Promise<SourceInfo[]>;
  configureCapture(req: ConfigureCaptureRequest): Promise<ConfigureCaptureResult>;
  telemetryStart(req: TelemetryStartRequest): Promise<TelemetryStartResult>;
  telemetryMarkMediaStart(): Promise<{ offsetMs: number }>;
  telemetryStop(): Promise<TelemetryStopResult>;
  onTelemetryEvents(cb: (events: TelemetryLineEvent[]) => void): () => void;
  onRecorderToggle(cb: () => void): () => void;
  projectCreate(opts: { name: string; parentDir?: string }): Promise<ProjectCreateResult>;
  projectLoad(dir: string): Promise<ProjectBundle>;
  projectOpenDialog(): Promise<ProjectBundle | null>;
  projectSave(req: SaveProjectRequest): Promise<{ dir: string; savedAt: string }>;
  projectSaveAs(opts: { project: unknown; suggestedName?: string; sourceDir?: string }): Promise<ProjectBundle | null>;
  projectWriteAsset(req: WriteAssetRequest): Promise<WriteAssetResult>;
  projectReadAsset(req: { path: string }): Promise<Uint8Array>;
  projectImportFile(opts: { dir: string; filters?: Array<{ name: string; extensions: string[] }> }): Promise<WriteAssetResult | null>;
  demoDir(): Promise<{ dir: string }>;
  exportDir(): Promise<{ dir: string }>;
  saveDialog(opts: SaveDialogOptions): Promise<string | null>;
  probeEncoder(force?: boolean): Promise<EncoderStatus>;
  exportStart(req: ExportStartRequest): Promise<ExportStartResult>;
  exportFrame(frame: ArrayBuffer): Promise<void>;
  exportEnd(): Promise<ExportOutcome>;
  exportCancel(): Promise<void>;
  /** Demuxes a VP8/VP9 screen/webcam recording to IVF for the WebCodecs fast path. */
  prepareVideoSource(path: string): Promise<PreparedVideoSource>;
  /** Deletes a temp file created by prepareVideoSource (restricted to cursorflow-* files in tmpdir). */
  releaseTempFile(path: string): Promise<void>;
  exportWcBegin(outputPath: string): Promise<WcBeginResult>;
  exportWcWrite(req: WcWriteRequest): Promise<void>;
  exportWcReportProgress(req: WcProgressRequest): void;
  exportWcFinish(req: WcFinishRequest): Promise<ExportOutcome>;
  exportWcAbort(jobId: string): Promise<void>;
  onExportProgress(cb: (p: ExportProgress) => void): () => void;
  reveal(path: string): Promise<void>;
  openPath(path: string): Promise<void>;
  smokeComplete(result: { ok: boolean; kind: string; data?: unknown; message?: string }): Promise<void>;
}

export function makeAssetUrl(absPath: string): string {
  const b64 = typeof Buffer !== 'undefined'
    ? Buffer.from(absPath, 'utf8').toString('base64url')
    : btoa(unescape(encodeURIComponent(absPath))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `cflow://asset/${b64}`;
}
