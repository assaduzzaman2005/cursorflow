import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Download, ExternalLink, Film, FolderOpen, Loader2, Volume2, X,
} from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';
import {
  ENCODER_OPTIONS, EXPORT_FORMATS, EXPORT_FPS_OPTIONS, QUALITY_OPTIONS, RESOLUTION_KEYS,
  computeExportDimensions, defaultExportFileName, formatClock, type ResolutionKey,
} from '../engine/exportOptions';
import { collectAudioTracks, runProjectExport } from '../engine/exportPipeline';
import type { ExportEncoder, ExportFormat, QualityPreset } from '../shared/exportSpec';
import type { ExportProgress, ExportResult } from '../shared/ipc';
import { ASPECT_RATIOS, clamp, timelineDuration, type AspectRatio } from '../types/project';
import { Segmented } from './ui';

function joinPath(dir: string, name: string): string {
  if (!dir) return name;
  const sep = dir.includes('\\') ? '\\' : '/';
  return dir.endsWith(sep) ? `${dir}${name}` : `${dir}${sep}${name}`;
}

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 KB';
  if (n >= 1024 * 1024) return `${(n / 1048576).toFixed(2)} MB`;
  return `${(n / 1024).toFixed(1)} KB`;
}

function formatSecs(s: number): string {
  if (!Number.isFinite(s)) return '—';
  if (s < 60) return `${s.toFixed(1)} s`;
  const m = Math.floor(s / 60);
  const r = Math.round(s - m * 60);
  return `${m}m ${String(r).padStart(2, '0')}s`;
}

const FORMAT_FILTERS: Record<ExportFormat, Array<{ name: string; extensions: string[] }>> = {
  mp4: [{ name: 'MP4 Video', extensions: ['mp4'] }],
  webm: [{ name: 'WebM Video', extensions: ['webm'] }],
  gif: [{ name: 'Animated GIF', extensions: ['gif'] }],
};

export function ExportModal() {
  const open = useEditorStore((s) => s.exportModalOpen);
  const setExportModalOpen = useEditorStore((s) => s.setExportModalOpen);
  if (!open) return null;
  return <ExportDialog onClose={() => setExportModalOpen(false)} />;
}

type Phase = 'idle' | 'running' | 'cancelling' | 'done' | 'error';

function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useEditorStore((s) => s.project);
  const assetUrls = useEditorStore((s) => s.assetUrls);
  const assetPaths = useEditorStore((s) => s.assetPaths);
  const appInfo = useEditorStore((s) => s.appInfo);
  const showToast = useEditorStore((s) => s.showToast);

  const [format, setFormat] = useState<ExportFormat>('mp4');
  const [resolution, setResolution] = useState<ResolutionKey>('1080p');
  const [fps, setFps] = useState<30 | 60>(project && project.source.fps >= 55 ? 60 : 30);
  const [aspect, setAspect] = useState<AspectRatio>(project ? project.style.frame.aspectRatio : '16:9');
  const [quality, setQuality] = useState<QualityPreset>('standard');
  const [encoder, setEncoder] = useState<'auto' | ExportEncoder>('auto');
  const [dir, setDir] = useState('');
  const [outputPath, setOutputPath] = useState('');
  const [pathCustom, setPathCustom] = useState(false);

  const [phase, setPhase] = useState<Phase>('idle');
  const [phaseText, setPhaseText] = useState('');
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [retried, setRetried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [log, setLog] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const formatRef = useRef(format);
  formatRef.current = format;
  const pathCustomRef = useRef(pathCustom);
  pathCustomRef.current = pathCustom;
  const dirRef = useRef(dir);
  dirRef.current = dir;

  const duration = project ? Math.max(0.05, timelineDuration(project)) : 0;
  const dims = useMemo(() => computeExportDimensions(aspect, resolution), [aspect, resolution]);
  const frameCount = Math.max(1, Math.round(duration * fps));
  const qsvOk = Boolean(appInfo?.encoder.qsvOk);
  const busy = phase === 'running' || phase === 'cancelling';
  const audioTracks = useMemo(() => (project ? collectAudioTracks(project, assetPaths) : []), [project, assetPaths]);

  // Initial output path in Documents/CursorFlow/Exports.
  useEffect(() => {
    let cancelled = false;
    const initial = defaultExportFileName(project?.name || 'CursorFlow Export', formatRef.current);
    void window.cursorflow.exportDir().then((r) => {
      if (cancelled) return;
      setDir(r.dir);
      setOutputPath((prev) => prev || joinPath(r.dir, initial));
    }).catch(() => {
      if (!cancelled) setOutputPath((prev) => prev || initial);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Encoder progress from the main process.
  useEffect(() => window.cursorflow.onExportProgress((p) => { setProgress(p); }), []);

  useEffect(() => {
    if (encoder === 'h264_qsv' && !qsvOk) setEncoder('auto');
  }, [encoder, qsvOk]);

  const changeFormat = (next: ExportFormat) => {
    if (busy) return;
    setFormat(next);
    const baseName = project?.name || 'CursorFlow Export';
    if (!pathCustomRef.current) {
      const d = dirRef.current;
      setOutputPath(d ? joinPath(d, defaultExportFileName(baseName, next)) : defaultExportFileName(baseName, next));
    } else {
      setOutputPath((prev) => prev.replace(/\.[a-z0-9]+$/i, `.${next}`));
    }
  };

  const choosePath = async () => {
    if (busy) return;
    try {
      const picked = await window.cursorflow.saveDialog({
        title: 'Export to…',
        defaultPath: outputPath || defaultExportFileName(project?.name || 'CursorFlow Export', format),
        filters: FORMAT_FILTERS[format],
      });
      if (!picked) return;
      const withExt = picked.toLowerCase().endsWith(`.${format}`) ? picked : `${picked}.${format}`;
      setOutputPath(withExt);
      setPathCustom(true);
    } catch (err) {
      showToast('error', `Could not open save dialog: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleStart = async () => {
    if (!project || busy) return;
    if (!outputPath.trim()) {
      setError('Choose an output file first.');
      setPhase('error');
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase('running');
    setPhaseText('Preparing export…');
    setProgress(null);
    setResult(null);
    setRetried(false);
    setError(null);
    setLog('');
    try {
      const run = await runProjectExport({
        project, assetUrls, assetPaths, format, width: dims.width, height: dims.height, fps, quality, outputPath, encoder,
        signal: controller.signal,
        onPhase: (text) => setPhaseText(text),
      });
      if (run.outcome.ok) {
        setResult(run.outcome);
        setRetried(run.retriedWithX264);
        setPhase('done');
        showToast('success', `Export complete · ${run.outcome.framesWritten} frames in ${run.outcome.elapsedSec.toFixed(1)} s`);
      } else if (controller.signal.aborted || /cancelled/i.test(run.outcome.message)) {
        setPhase('error');
        setError('Export cancelled. No output file was kept.');
      } else {
        setPhase('error');
        setError(run.outcome.message || 'Export failed.');
        setLog(run.outcome.logTail || '');
      }
    } catch (err) {
      setPhase('error');
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    if (phase !== 'running') return;
    setPhase('cancelling');
    setPhaseText('Cancelling export…');
    abortRef.current?.abort();
  };

  const requestClose = () => {
    if (phase === 'running') { handleCancel(); return; }
    if (phase === 'cancelling') return;
    onClose();
  };

  // Esc closes (or cancels a running export).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      requestClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!project) return null;

  const frames = progress?.frames ?? 0;
  const totalFrames = progress?.totalFrames ?? frameCount;
  const pct = busy ? clamp(totalFrames > 0 ? frames / totalFrames : 0, 0, 1) * 100 : 0;

  const stageText = (() => {
    if (phase === 'cancelling') return 'Cancelling export…';
    if (progress) {
      if (progress.stage === 'palettegen') return 'Generating optimal 256-color palette (pass 1 of 2)…';
      if (progress.stage === 'paletteuse') return 'Applying palette and dithering (pass 2 of 2)…';
      if (progress.stage === 'finalizing') return 'Finalizing file…';
    }
    if (phase === 'running' && progress && frames >= totalFrames) return 'Flushing encoder and finalizing…';
    return phaseText || 'Preparing export…';
  })();

  const encoderMeta = ENCODER_OPTIONS.find((o) => o.id === encoder);

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-5 anim-fade"
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
      role="dialog"
      aria-modal="true"
      aria-label="Export project"
    >
      <div data-testid="export-dialog" className="w-[580px] max-w-full max-h-[calc(100vh-40px)] overflow-y-auto rounded-[15px] bg-[#13151A] border border-white/[0.1] shadow-[0_28px_90px_rgba(0,0,0,0.65)] anim-pop">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 h-[56px] border-b border-white/[0.06] bg-[#101217] sticky top-0 z-10">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-[28px] h-[28px] rounded-[8px] bg-[#3B82F6]/15 border border-[#3B82F6]/30 grid place-items-center shrink-0">
              <Download size={14} className="text-[#93C5FD]" />
            </div>
            <div className="min-w-0">
              <div className="text-[13.5px] font-semibold text-slate-100 leading-tight truncate">
                {phase === 'done' ? 'Export complete' : 'Export project'}
              </div>
              <div className="text-[10.5px] text-slate-500 truncate">
                {project.name} · {formatClock(duration)} · {project.source.width}×{project.source.height}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            aria-label="Close export dialog"
            title={busy ? 'Cancel export first' : 'Close (Esc)'}
            disabled={phase === 'cancelling'}
            onClick={requestClose}
          >
            <X size={16} />
          </button>
        </div>

        {/* ───────── Form (idle / error) ───────── */}
        {phase === 'idle' || phase === 'error' ? (
          <div className="px-5 py-4 space-y-4">
            {/* Format */}
            <section>
              <div className="field-label mb-2">Format</div>
              <div className="grid grid-cols-3 gap-2">
                {EXPORT_FORMATS.map((f) => {
                  const active = format === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => changeFormat(f.id)}
                      className={`text-left rounded-[10px] border px-3 py-2.5 transition-all ${
                        active
                          ? 'border-[#3B82F6] bg-[#3B82F6]/12 shadow-[0_0_0_1px_rgba(59,130,246,0.3)]'
                          : 'border-white/[0.07] bg-[#0F1116] hover:border-white/[0.16]'
                      }`}
                      aria-pressed={active}
                    >
                      <div className={`text-[12.5px] font-semibold ${active ? 'text-blue-100' : 'text-slate-200'}`}>{f.label}</div>
                      <div className="mt-0.5 text-[10.5px] text-slate-500 leading-snug">{f.hint}</div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Resolution */}
            <section>
              <div className="flex items-baseline justify-between mb-2">
                <span className="field-label">Resolution</span>
                <span className="font-mono text-[10.5px] text-slate-500 tnum">{dims.width} × {dims.height}</span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {RESOLUTION_KEYS.map((r) => {
                  const d = computeExportDimensions(aspect, r);
                  const active = resolution === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setResolution(r)}
                      className={`rounded-[9px] border h-[46px] px-2 transition-all text-center ${
                        active
                          ? 'border-[#3B82F6] bg-[#3B82F6]/12 text-blue-100'
                          : 'border-white/[0.07] bg-[#0F1116] text-slate-300 hover:border-white/[0.16]'
                      }`}
                      aria-pressed={active}
                    >
                      <div className="text-[12.5px] font-semibold leading-tight">{r}</div>
                      <div className="mt-0.5 font-mono text-[9.5px] text-slate-500 tnum">{d.width}×{d.height}</div>
                    </button>
                  );
                })}
              </div>
            </section>

            <div className="grid grid-cols-2 gap-4">
              <section>
                <div className="field-label mb-2">Frame rate</div>
                <Segmented<30 | 60>
                  ariaLabel="Export frame rate"
                  value={fps}
                  onChange={setFps}
                  options={EXPORT_FPS_OPTIONS.map((f) => ({ value: f, label: `${f} fps` }))}
                />
              </section>
              <section>
                <div className="field-label mb-2">Aspect ratio</div>
                <Segmented<AspectRatio>
                  ariaLabel="Export aspect ratio"
                  value={aspect}
                  onChange={setAspect}
                  options={ASPECT_RATIOS.map((r) => ({ value: r, label: r }))}
                />
              </section>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <section>
                <div className="field-label mb-2">Quality</div>
                <Segmented<QualityPreset>
                  ariaLabel="Export quality"
                  value={quality}
                  onChange={setQuality}
                  options={QUALITY_OPTIONS.map((q) => ({ value: q.id, label: q.label, title: q.hint }))}
                />
              </section>
              <section>
                <div className="field-label mb-2">Encoder</div>
                <Segmented<'auto' | ExportEncoder>
                  ariaLabel="Video encoder"
                  value={encoder}
                  onChange={setEncoder}
                  disabled={format !== 'mp4'}
                  options={ENCODER_OPTIONS.map((o) => ({
                    value: o.id,
                    label: o.id === 'auto' ? 'Auto' : o.id === 'h264_qsv' ? 'QSV' : 'x264',
                    title: o.id === 'h264_qsv' && !qsvOk ? 'Quick Sync probe failed on this machine' : o.label,
                    disabled: o.id === 'h264_qsv' && !qsvOk,
                  }))}
                />
              </section>
            </div>

            {/* Audio summary */}
            <div className="flex items-start gap-2.5 rounded-[9px] border border-white/[0.06] bg-[#0F1116] px-3 py-2.5">
              <Volume2 size={14} className="text-slate-400 mt-[1px] shrink-0" />
              <div className="text-[11.5px] leading-relaxed text-slate-400 min-w-0">
                {audioTracks.length === 0 ? (
                  <span>No audio will be embedded — both tracks are muted, at zero volume, or missing.</span>
                ) : (
                  <>
                    <span className="text-slate-200 font-medium">Audio:</span>{' '}
                    {audioTracks.map((t, i) => (
                      <span key={t.kind}>
                        {i > 0 ? ' + ' : ''}
                        {t.kind === 'system' ? 'System' : 'Microphone'} {Math.round(t.volume * 100)}%
                        {t.kind === 'mic' && t.noiseGate ? ` (gate ${(t.gateThreshold ?? 0.02).toFixed(3)})` : ''}
                      </span>
                    ))}
                    <span className="text-slate-600"> · mixed to {format === 'webm' ? 'Opus' : 'AAC'} 48 kHz at export (trimmed/scaled to the timeline)</span>
                  </>
                )}
              </div>
            </div>

            {/* Output file */}
            <section>
              <div className="field-label mb-2">Output file</div>
              <div className="flex items-center gap-2 rounded-[9px] border border-white/[0.07] bg-[#0D0F14] pl-3 pr-1.5 py-1.5">
                <div data-testid="export-output-path" className="flex-1 min-w-0 font-mono text-[11px] text-slate-300 leading-snug break-all" title={outputPath}>
                  {outputPath || 'Preparing output folder…'}
                </div>
                <button type="button" className="btn h-[28px] px-2.5 shrink-0 text-[11.5px]" onClick={() => { void choosePath(); }}>
                  Change…
                </button>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-slate-500">
                <span className="inline-flex items-center gap-1.5"><Film size={11} /> {dims.width}×{dims.height} · {fps} fps · {frameCount} frames · {formatClock(duration)}</span>
                {format === 'mp4' ? (
                  <span>
                    {encoder === 'auto'
                      ? (qsvOk ? 'Auto: hardware H.264 (WebCodecs) with automatic libx264 fallback' : 'Auto: WebCodecs H.264 when available, otherwise libx264')
                      : encoder === 'h264_qsv' ? 'Quick Sync hardware encoder (auto-retries with libx264 if it fails)' : 'libx264 software encoder (FFmpeg)'}
                  </span>
                ) : null}
                {format === 'gif' ? <span>Renders at up to 960 px wide · two-pass palettegen/paletteuse · no audio</span> : null}
                {aspect !== project.style.frame.aspectRatio ? (
                  <span>Output aspect {aspect} differs from the preview ({project.style.frame.aspectRatio}); the screen is re-fitted automatically.</span>
                ) : null}
              </div>
            </section>

            {error ? (
              <div className="rounded-[9px] border border-red-500/30 bg-red-500/10 px-3 py-2.5">
                <div className="flex items-start gap-2 text-[12px] text-red-100">
                  <AlertTriangle size={14} className="shrink-0 mt-[1px] text-red-300" />
                  <div className="min-w-0">
                    <div className="font-semibold">Export did not complete</div>
                    <div className="mt-0.5 text-red-200/90 break-words whitespace-pre-wrap">{error}</div>
                  </div>
                </div>
                {log ? (
                  <pre className="mt-2 max-h-[96px] overflow-auto rounded-[6px] bg-black/35 border border-white/[0.05] p-2 font-mono text-[10px] text-red-200/80 whitespace-pre-wrap break-all select-text">{log}</pre>
                ) : null}
              </div>
            ) : null}

            {/* Footer */}
            <div className="flex items-center justify-end gap-2 pt-1">
              <button type="button" className="btn h-[34px] px-4" onClick={onClose}>Cancel</button>
              <button type="button" className="btn btn-primary h-[34px] px-4 gap-2" onClick={() => { void handleStart(); }}>
                <Download size={14} />
                Export {format.toUpperCase()}
              </button>
            </div>
          </div>
        ) : null}

        {/* ───────── Running / cancelling ───────── */}
        {busy ? (
          <div className="px-5 py-6 space-y-5">
            <div>
              <div className="flex items-baseline justify-between gap-3">
                <div className="text-[13px] font-semibold text-slate-100">
                  Exporting {format.toUpperCase()} · {dims.width}×{dims.height} @ {fps} fps
                </div>
                <div className="font-mono text-[15px] font-semibold text-blue-200 tnum">{pct.toFixed(0)}%</div>
              </div>
              <div className="mt-3 h-[8px] rounded-full bg-[#0B0D12] border border-white/[0.06] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#3B82F6] transition-[width] duration-200 ease-out relative overflow-hidden"
                  style={{ width: `${Math.max(2, pct)}%` }}
                >
                  {phase === 'running' ? <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/25 to-transparent animate-pulse" /> : null}
                </div>
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-3 text-[11.5px]">
                <span className="text-slate-400 truncate">{stageText}</span>
                <span className="font-mono text-slate-300 tnum shrink-0">{frames} / {totalFrames} frames</span>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              {[
                ['Render speed', progress && progress.fps > 0 ? `${progress.fps.toFixed(1)} fps` : '—'],
                ['Elapsed', progress ? formatSecs(progress.elapsedSec) : '0.0 s'],
                ['ETA', progress && progress.fps > 0 && frames < totalFrames ? formatSecs(progress.etaSec) : (frames >= totalFrames ? 'finishing' : '—')],
                ['Frames', `${frames} / ${totalFrames}`],
              ].map(([label, value]) => (
                <div key={label} className="rounded-[9px] border border-white/[0.06] bg-[#0F1116] px-2.5 py-2">
                  <div className="text-[9.5px] font-semibold uppercase tracking-[0.08em] text-slate-500">{label}</div>
                  <div className="mt-1 font-mono text-[12px] font-medium text-slate-200 tnum truncate">{value}</div>
                </div>
              ))}
            </div>

            <div className="rounded-[9px] border border-white/[0.06] bg-[#0D0F14] px-3 py-2.5">
              <div className="field-label mb-1">Output</div>
              <div className="font-mono text-[11px] text-slate-300 break-all leading-snug">{outputPath}</div>
              <div className="hint mt-2">
                {format === 'mp4'
                  ? `${encoder === 'auto' ? (qsvOk ? 'Auto: WebCodecs hardware H.264 → libx264 fallback' : 'Auto: WebCodecs H.264 when available, else libx264') : encoderMeta?.label}${retried ? '' : ' · frames are composited by the same WebGL2 engine as the preview'}`
                  : format === 'gif' ? 'Frames are rendered to a precache, then palettegen and paletteuse run in FFmpeg.' : 'Frames are piped straight into libvpx-vp9.'}
                {format !== 'gif' && audioTracks.length > 0 ? ' Audio is mixed and trimmed to the timeline length.' : ''}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="text-[10.5px] text-slate-600 font-mono">ffmpeg -nostdin · progress logged every second</div>
              <button type="button" className="btn btn-danger h-[34px] px-4 gap-2" disabled={phase === 'cancelling'} onClick={handleCancel}>
                {phase === 'cancelling' ? <Loader2 size={13} className="anim-spin" /> : <X size={13} />}
                {phase === 'cancelling' ? 'Cancelling…' : 'Cancel export'}
              </button>
            </div>
          </div>
        ) : null}

        {/* ───────── Done ───────── */}
        {phase === 'done' && result ? (
          <div className="px-5 py-6 space-y-5">
            <div className="flex flex-col items-center text-center pt-1">
              <div className="w-[46px] h-[46px] rounded-full bg-emerald-500/12 border border-emerald-500/30 grid place-items-center">
                <CheckCircle2 size={23} className="text-emerald-400" />
              </div>
              <div className="mt-3 text-[15px] font-semibold text-slate-100">Your video is ready</div>
              <div className="mt-1 text-[11.5px] text-slate-400">
                {format.toUpperCase()} · {dims.width}×{dims.height} @ {fps} fps · {frameCount} frames
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              {[
                ['File size', formatBytes(result.fileSize)],
                ['Render time', formatSecs(result.elapsedSec)],
                ['Avg speed', result.elapsedSec > 0 ? `${(result.framesWritten / result.elapsedSec).toFixed(1)} fps` : '—'],
                ['Encoder', result.encoderUsed],
              ].map(([label, value]) => (
                <div key={label} className="rounded-[9px] border border-white/[0.06] bg-[#0F1116] px-2.5 py-2.5 text-center">
                  <div className="text-[9.5px] font-semibold uppercase tracking-[0.08em] text-slate-500">{label}</div>
                  <div className="mt-1 font-mono text-[12px] font-medium text-slate-200 tnum truncate" title={value}>{value}</div>
                </div>
              ))}
            </div>

            {retried ? (
              <div className="rounded-[9px] border border-amber-500/25 bg-amber-500/[0.08] px-3 py-2.5 text-[11.5px] text-amber-100/90 leading-relaxed">
The hardware H.264 encoder failed mid-export, so CursorFlow automatically retried with libx264. The encoder cache was updated to prefer libx264 next time.
              </div>
            ) : null}

            <div className="rounded-[9px] border border-white/[0.06] bg-[#0D0F14] px-3 py-2.5">
              <div className="field-label mb-1">Saved to</div>
              <div data-testid="export-saved-path" className="font-mono text-[11px] text-emerald-200/90 break-all leading-snug select-text">{result.outputPath}</div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button type="button" className="btn h-[34px] px-3" onClick={() => { setPhase('idle'); setResult(null); setProgress(null); setError(null); }}>
                Export another
              </button>
              <button type="button" className="btn h-[34px] px-3 gap-1.5" onClick={() => { void window.cursorflow.reveal(result.outputPath); }}>
                <FolderOpen size={14} /> Show in folder
              </button>
              <button type="button" className="btn btn-primary h-[34px] px-3.5 gap-1.5" onClick={() => { void window.cursorflow.openPath(result.outputPath); }}>
                <ExternalLink size={14} /> Open file
              </button>
              <button type="button" className="btn btn-ghost h-[34px] px-3" onClick={onClose}>Done</button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
