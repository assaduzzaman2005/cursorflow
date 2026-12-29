import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Circle, FolderOpen, Sparkles } from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';
import { useRecorderStore } from '../store/useRecorderStore';
import { getSimulation } from '../store/simulationCache';
import { loadSampleProject } from '../store/actions';
import { CursorFlowRenderer } from '../engine/webglRenderer';
import { computeLayout, outputPointToVideo, videoPointToOutput } from '../engine/layout';
import { sampleSimulation } from '../engine/simulation';
import { aspectValue, clamp, timelineDuration } from '../types/project';

interface PixelSize { w: number; h: number; }

/** Preview internal resolution: short edge 720, aspect-matched and even. */
function previewPixelSize(aspect: number): PixelSize {
  if (aspect >= 1) {
    const h = 720;
    const w = Math.round((h * aspect) / 2) * 2;
    return { w, h };
  }
  const w = 720;
  const h = Math.round((w / aspect) / 2) * 2;
  return { w, h };
}

export function CanvasViewport() {
  const project = useEditorStore((s) => s.project);
  const assetUrls = useEditorStore((s) => s.assetUrls);
  const selectedZoomId = useEditorStore((s) => s.selectedZoomId);
  const busy = useEditorStore((s) => s.busy);
  const setZoomTarget = useEditorStore((s) => s.setZoomTarget);
  const showToast = useEditorStore((s) => s.showToast);
  const openProjectDialog = useEditorStore((s) => s.openProjectDialog);
  const setExportModalOpen = useEditorStore((s) => s.setExportModalOpen);
  const openRecorder = useRecorderStore((s) => s.openPanel);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const webcamRef = useRef<HTMLVideoElement | null>(null);
  const rendererRef = useRef<CursorFlowRenderer | null>(null);
  const renderedDimsRef = useRef<PixelSize>({ w: 1280, h: 720 });
  const screenReadyRef = useRef(false);
  const [stageSize, setStageSize] = useState<PixelSize>({ w: 0, h: 0 });
  const [glError, setGlError] = useState<string | null>(null);
  const [rendererReady, setRendererReady] = useState(false);
  // The canvas only mounts after the stage has been measured (one render after the project
  // opens). Track the element in state so the WebGL renderer lifecycle effect re-runs when
  // it appears — otherwise the first opened project would stay on a blank canvas.
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null);
  const attachCanvas = useCallback((el: HTMLCanvasElement | null) => {
    canvasRef.current = el;
    setCanvasEl(el);
  }, []);

  const aspect = project ? aspectValue(project.style.frame.aspectRatio) : 16 / 9;

  // Box that fits the available stage while preserving the project aspect ratio.
  const box = useMemo(() => {
    if (stageSize.w < 10 || stageSize.h < 10) return { w: 0, h: 0 };
    const availW = Math.max(40, stageSize.w - 40);
    const availH = Math.max(40, stageSize.h - 40);
    if (availW / availH > aspect) return { w: Math.floor(availH * aspect), h: Math.floor(availH) };
    return { w: Math.floor(availW), h: Math.floor(availW / aspect) };
  }, [stageSize.w, stageSize.h, aspect]);

  // Stage resize observer.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      setStageSize((prev) => (Math.abs(prev.w - r.width) < 0.5 && Math.abs(prev.h - r.height) < 0.5 ? prev : { w: r.width, h: r.height }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [project !== null]);

  // WebGL2 renderer lifecycle.
  useEffect(() => {
    if (!project) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let renderer: CursorFlowRenderer | null = null;
    try {
      renderer = new CursorFlowRenderer(canvas, { preserveDrawingBuffer: false });
    } catch (err) {
      console.error('[preview] WebGL2 init failed', err);
      setGlError(err instanceof Error ? err.message : String(err));
      return;
    }
    rendererRef.current = renderer;
    setGlError(null);
    setRendererReady(true);
    return () => {
      setRendererReady(false);
      rendererRef.current = null;
      try { renderer?.dispose(); } catch { /* ignore */ }
    };
  }, [project !== null, canvasEl]);

  // Project → renderer (size, project ref, cursor atlas).
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || !project) return;
    const dims = previewPixelSize(aspectValue(project.style.frame.aspectRatio));
    renderedDimsRef.current = dims;
    renderer.setProject(project);
    renderer.resize(dims.w, dims.h);
    void renderer.prepare(project.cursor.pack).catch((err) => console.warn('[preview] cursor atlas failed', err));
  }, [project, rendererReady, canvasEl]);

  // Background image texture.
  const bgImageUrl = project && project.style.background.mode === 'image'
    ? (assetUrls.backgroundImage || project.style.background.imageUrl) : undefined;
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    if (!bgImageUrl) { renderer.setBackgroundImage(null); return; }
    let cancelled = false;
    const img = new Image();
    img.onload = () => { if (!cancelled) renderer.setBackgroundImage(img); };
    img.onerror = () => { if (!cancelled) renderer.setBackgroundImage(null); };
    img.src = bgImageUrl;
    return () => { cancelled = true; };
  }, [bgImageUrl, rendererReady]);

  // Screen video source.
  const screenUrl = assetUrls.screen;
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    screenReadyRef.current = false;
    if (!screenUrl) { v.removeAttribute('src'); try { v.load(); } catch { /* ignore */ } return; }
    const onReady = () => { screenReadyRef.current = true; };
    v.addEventListener('loadeddata', onReady);
    v.src = screenUrl;
    v.load();
    return () => { v.removeEventListener('loadeddata', onReady); };
  }, [screenUrl]);

  // Webcam video source.
  const webcamUrl = assetUrls.webcam;
  useEffect(() => {
    const v = webcamRef.current;
    if (!v) return;
    if (!webcamUrl) { v.removeAttribute('src'); try { v.load(); } catch { /* ignore */ } return; }
    v.src = webcamUrl;
    v.load();
  }, [webcamUrl]);

  // Preview audio elements (system + mic) kept in refs.
  const audioRefs = useRef<{ system: HTMLAudioElement | null; mic: HTMLAudioElement | null }>({ system: null, mic: null });
  useEffect(() => {
    const make = (url?: string) => {
      if (!url) return null;
      const a = new Audio(url);
      a.preload = 'auto';
      return a;
    };
    audioRefs.current.system = make(assetUrls.system);
    audioRefs.current.mic = make(assetUrls.mic);
    return () => {
      for (const key of ['system', 'mic'] as const) {
        const a = audioRefs.current[key];
        if (a) { try { a.pause(); a.removeAttribute('src'); a.load(); } catch { /* ignore */ } }
        audioRefs.current[key] = null;
      }
    };
  }, [assetUrls.system, assetUrls.mic]);

  // Main rAF loop: playback clock + preview rendering + DOM overlays.
  useEffect(() => {
    if (!project || !rendererReady) return;
    let raf = 0;
    let lastTs: number | null = null;
    const badge = document.getElementById('cf-zoom-badge');
    const reticle = document.getElementById('cf-zoom-reticle');
    const safeBox = document.getElementById('cf-zoom-safebox');

    const tick = (ts: number) => {
      raf = requestAnimationFrame(tick);
      const renderer = rendererRef.current;
      if (!renderer) return;
      const st = useEditorStore.getState();
      const prj = st.project;
      if (!prj) return;
      const dt = lastTs === null ? 0 : Math.min(0.1, Math.max(0, (ts - lastTs) / 1000));
      lastTs = ts;

      const total = timelineDuration(prj);
      let t = st.currentTime;
      if (st.isPlaying) {
        t = t + dt;
        if (t >= total) {
          t = total;
          st.setCurrentTime(t);
          st.setPlaying(false);
        } else {
          st.setCurrentTime(t);
        }
      }

      const sim = getSimulation(prj);
      const frame = sampleSimulation(sim, t);
      const prev = sampleSimulation(sim, Math.max(0, t - 1 / 60));
      const playing = st.isPlaying;

      // Screen video sync.
      const video = videoRef.current;
      const videoReady = Boolean(video && screenReadyRef.current && video.readyState >= 2);
      if (video && videoReady) {
        const target = Math.max(0, frame.sourceTime);
        const maxT = Number.isFinite(video.duration) && video.duration > 0.05 ? Math.max(0, video.duration - 0.03) : target;
        const clamped = Math.min(target, maxT);
        if (playing) {
          if (video.paused) { void video.play().catch(() => { /* blocked until gesture */ }); }
          if (!video.seeking && Math.abs(video.currentTime - target) > 0.14) video.currentTime = clamped;
        } else {
          if (!video.paused) video.pause();
          if (!video.seeking && Math.abs(video.currentTime - target) > 0.012) video.currentTime = clamped;
        }
      }

      // Webcam sync.
      const wcv = webcamRef.current;
      let wcReady = false;
      if (wcv && wcv.src && wcv.readyState >= 2 && wcv.videoWidth > 0) {
        wcReady = true;
        const wcDur = Number.isFinite(wcv.duration) && wcv.duration > 0.1 ? wcv.duration : total;
        const target = clamp(t, 0, Math.max(0, wcDur - 0.04));
        if (playing) {
          if (wcv.paused) { void wcv.play().catch(() => { /* ignore */ }); }
          if (!wcv.seeking && Math.abs(wcv.currentTime - target) > 0.22) wcv.currentTime = target;
        } else {
          if (!wcv.paused) wcv.pause();
          if (!wcv.seeking && Math.abs(wcv.currentTime - target) > 0.05) wcv.currentTime = target;
        }
      }
      renderer.setWebcamFrame(wcReady && wcv ? wcv : null, wcReady && wcv ? wcv.videoWidth : 0, wcReady && wcv ? wcv.videoHeight : 0);

      // Preview audio sync.
      const srcT = Math.max(0, frame.sourceTime);
      for (const kind of ['system', 'mic'] as const) {
        const a = audioRefs.current[kind];
        if (!a) continue;
        const cfg = prj.audio[kind];
        const audible = !cfg.mute && cfg.volume > 0.001;
        a.muted = cfg.mute;
        a.volume = clamp(cfg.volume, 0, 1);
        if (!audible) { if (!a.paused) a.pause(); continue; }
        const aDur = Number.isFinite(a.duration) && a.duration > 0.1 ? a.duration : total;
        const target = clamp(srcT, 0, Math.max(0, aDur - 0.04));
        if (playing) {
          if (a.paused) { void a.play().catch(() => { /* ignore */ }); }
          if (!a.seeking && Math.abs(a.currentTime - target) > 0.2) a.currentTime = target;
        } else {
          if (!a.paused) a.pause();
          if (!a.seeking && Math.abs(a.currentTime - target) > 0.04) a.currentTime = target;
        }
      }

      // Render.
      renderer.renderFrame({
        sim, frame, prevCamera: prev.camera, fps: 60,
        source: videoReady ? video : null,
        sourceWidth: video && video.videoWidth ? video.videoWidth : prj.source.width,
        sourceHeight: video && video.videoHeight ? video.videoHeight : prj.source.height,
      });

      // ── DOM overlays (updated imperatively to avoid React renders at 60 fps) ──
      if (badge) {
        const seg = frame.activeZoomId ? prj.zooms.find((z) => z.id === frame.activeZoomId) : null;
        if (seg && frame.camera.scale > 1.04) {
          badge.style.display = 'flex';
          badge.textContent = `${seg.scale.toFixed(2)}× Zoom · ${seg.origin === 'auto' ? 'Auto' : 'Manual'}`;
        } else {
          badge.style.display = 'none';
        }
      }
      const dims = renderedDimsRef.current;
      const srcAspect = video && video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : prj.source.width / Math.max(1, prj.source.height);
      const layout = computeLayout(dims.w, dims.h, srcAspect, 1, prj.style.frame.padding);
      const toCss = (x: number, y: number) => ({ x: (x / dims.w) * 100, y: (y / dims.h) * 100 });
      const seg = st.selectedZoomId ? prj.zooms.find((z) => z.id === st.selectedZoomId) : null;
      if (seg && reticle) {
        const p = videoPointToOutput(layout, frame.camera, seg.target);
        const visible = p.x >= 0 && p.x <= dims.w && p.y >= 0 && p.y <= dims.h;
        if (visible) {
          const c = toCss(p.x, p.y);
          reticle.style.display = 'block';
          reticle.style.left = `${c.x}%`;
          reticle.style.top = `${c.y}%`;
        } else {
          reticle.style.display = 'none';
        }
      } else if (reticle) {
        reticle.style.display = 'none';
      }
      if (safeBox) {
        if (seg && frame.activeZoomId === seg.id && frame.camera.scale > 1.05) {
          const dz = clamp(seg.followDeadzone, 0.15, 0.8);
          const x0 = (layout.rect.x + layout.rect.w * (0.5 - dz / 2)) / dims.w * 100;
          const y0 = (layout.rect.y + layout.rect.h * (0.5 - dz / 2)) / dims.h * 100;
          safeBox.style.display = 'block';
          safeBox.style.left = `${x0}%`;
          safeBox.style.top = `${y0}%`;
          safeBox.style.width = `${(layout.rect.w * dz) / dims.w * 100}%`;
          safeBox.style.height = `${(layout.rect.h * dz) / dims.h * 100}%`;
        } else {
          safeBox.style.display = 'none';
        }
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      // Pause media when leaving the project view.
      try { videoRef.current?.pause(); } catch { /* ignore */ }
      try { webcamRef.current?.pause(); } catch { /* ignore */ }
      audioRefs.current.system?.pause();
      audioRefs.current.mic?.pause();
    };
  }, [project !== null, rendererReady, project?.id]);

  const handleOverlayClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const st = useEditorStore.getState();
    const prj = st.project;
    const zoomId = st.selectedZoomId;
    if (!prj || !zoomId) return;
    const seg = prj.zooms.find((z) => z.id === zoomId);
    if (!seg) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const rx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const ry = clamp((e.clientY - rect.top) / rect.height, 0, 1);
    const dims = renderedDimsRef.current;
    const video = videoRef.current;
    const srcAspect = video && video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : prj.source.width / Math.max(1, prj.source.height);
    const layout = computeLayout(dims.w, dims.h, srcAspect, 1, prj.style.frame.padding);
    const sim = getSimulation(prj);
    const frame = sampleSimulation(sim, st.currentTime);
    const point = outputPointToVideo(layout, frame.camera, rx * dims.w, ry * dims.h);
    setZoomTarget(zoomId, point);
    showToast('info', `Zoom target locked at ${(point.x * 100).toFixed(0)}% · ${(point.y * 100).toFixed(0)}%`);
  }, [setZoomTarget, showToast]);

  if (!project) {
    return (
      <div className="stage-bg relative flex-1 min-h-0 flex items-center justify-center overflow-hidden">
        <div className="anim-fade w-full max-w-[560px] px-8 text-center">
          <div className="mx-auto mb-5 w-[52px] h-[52px] rounded-[15px] bg-gradient-to-br from-[#3B82F6] to-[#1D4ED8] grid place-items-center shadow-[0_0_0_1px_rgba(255,255,255,0.1),0_18px_40px_rgba(37,99,235,0.35)]">
            <svg width="26" height="26" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2.1 1.1 L2.1 9.2 L4.5 7.1 L6 10.4 L7.6 9.7 L6 6.4 L9.2 6.4 Z" fill="#fff" />
              <circle cx="9.3" cy="2.6" r="1.2" fill="#FBBF24" />
            </svg>
          </div>
          <h1 className="text-[28px] font-semibold tracking-[-0.025em] text-slate-100 leading-tight">
            Record once. Publish something polished.
          </h1>
          <p className="mt-2.5 text-[13.5px] leading-relaxed text-slate-400 max-w-[440px] mx-auto">
            CursorFlow captures cursor-free screen video and rebuilds smooth auto-zooms, spring-physics cursors, ripples and keystroke callouts — entirely on your machine.
          </p>
          <div className="mt-7 flex items-center justify-center gap-2.5">
            <button className="btn btn-primary h-[36px] px-4 text-[13px]" disabled={Boolean(busy)} onClick={() => { void loadSampleProject(); }}>
              <Sparkles size={15} />
              Load Sample Project
            </button>
            <button className="btn h-[36px] px-4 text-[13px]" disabled={Boolean(busy)} onClick={() => { void openProjectDialog(); }}>
              <FolderOpen size={15} />
              Open Project
            </button>
            <button className="btn btn-ghost h-[36px] px-3 text-[13px]" disabled={Boolean(busy)} onClick={openRecorder}>
              <Circle size={11} className="fill-[#EF4444] text-[#EF4444]" />
              Record
            </button>
          </div>
          <div className="mt-9 grid grid-cols-3 gap-2.5 text-left">
            {[
              ['01', 'Capture or open', 'Record a display or window, or open a .cflow bundle with telemetry.'],
              ['02', 'Shape the motion', 'Auto-zoom click clusters, tune spring physics, cursor packs and framing.'],
              ['03', 'Export locally', 'MP4 via Quick Sync or x264, WebM VP9, or two-pass GIF — with audio.'],
            ].map(([n, title, body]) => (
              <div key={n} className="card px-3.5 py-3">
                <div className="font-mono text-[10.5px] font-semibold text-[#60A5FA]">{n}</div>
                <div className="mt-1.5 text-[12.5px] font-semibold text-slate-200">{title}</div>
                <div className="mt-1 text-[11px] leading-relaxed text-slate-500">{body}</div>
              </div>
            ))}
          </div>
          <div className="mt-6 flex items-center justify-center gap-2 text-[11.5px] text-slate-500">
            <span className="kbd">Ctrl</span><span className="kbd">Shift</span><span className="kbd">R</span>
            <span className="ml-1">starts and stops recording from anywhere</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div ref={stageRef} className="stage-bg relative flex-1 min-h-0 min-w-0 overflow-hidden flex items-center justify-center">
      {glError ? (
        <div className="max-w-[420px] text-center px-6">
          <div className="text-[14px] font-semibold text-red-300">WebGL2 could not start</div>
          <div className="mt-1.5 text-[12px] text-slate-400 font-mono break-words">{glError}</div>
        </div>
      ) : null}
      {box.w > 0 && box.h > 0 && !glError ? (
        <div
          className="relative rounded-[10px] overflow-hidden bg-black shadow-[0_24px_70px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.07)]"
          style={{ width: box.w, height: box.h }}
        >
          <canvas ref={attachCanvas} data-testid="preview-canvas" className="absolute inset-0 w-full h-full block" />

          {/* Active zoom badge */}
          <div
            id="cf-zoom-badge"
            className="pointer-events-none absolute top-3 left-3 hidden items-center gap-1.5 h-[26px] px-2.5 rounded-lg bg-[#0B0C0F]/80 backdrop-blur border border-[#F59E0B]/40 text-[#FBBF24] text-[11.5px] font-semibold tnum tracking-tight"
          />

          {/* Safe-box overlay for the selected zoom */}
          <div
            id="cf-zoom-safebox"
            className="pointer-events-none absolute hidden border border-dashed border-[#F59E0B]/55 rounded-[6px]"
            style={{ display: 'none' }}
          />

          {/* Target reticle for the selected zoom */}
          <div id="cf-zoom-reticle" className="pointer-events-none absolute hidden" style={{ display: 'none', transform: 'translate(-50%, -50%)' }}>
            <div className="relative w-[34px] h-[34px]">
              <div className="absolute inset-0 rounded-full border border-[#F59E0B]" />
              <div className="absolute left-1/2 top-1/2 w-[42px] h-px bg-[#F59E0B] -translate-x-1/2 -translate-y-1/2" />
              <div className="absolute left-1/2 top-1/2 w-px h-[42px] bg-[#F59E0B] -translate-x-1/2 -translate-y-1/2" />
              <div className="absolute left-1/2 top-1/2 w-[5px] h-[5px] rounded-full bg-[#FBBF24] -translate-x-1/2 -translate-y-1/2 shadow-[0_0_0_2px_rgba(11,12,15,0.7)]" />
            </div>
          </div>

          {/* Click layer: while a zoom block is selected, clicking places the zoom target */}
          <div
            className={`absolute inset-0 ${selectedZoomId ? 'cursor-crosshair' : 'pointer-events-none'}`}
            onMouseDown={selectedZoomId ? handleOverlayClick : undefined}
            title={selectedZoomId ? 'Click to lock the zoom target to this point' : undefined}
          />

          {/* Format chip */}
          <div className="pointer-events-none absolute bottom-3 right-3 flex items-center gap-1.5">
            {selectedZoomId && project.zooms.some((z) => z.id === selectedZoomId) ? (
              <div className="h-[24px] px-2 rounded-md bg-[#0B0C0F]/75 backdrop-blur border border-white/[0.08] text-[10.5px] font-medium text-slate-300 flex items-center gap-1.5">
                <span className="w-[6px] h-[6px] rounded-full bg-[#F59E0B]" />
                Click preview to place target
              </div>
            ) : null}
            <div className="h-[24px] px-2 rounded-md bg-[#0B0C0F]/75 backdrop-blur border border-white/[0.07] text-[10.5px] font-medium text-slate-400 font-mono tnum flex items-center">
              {project.source.width}×{project.source.height} · {project.style.frame.aspectRatio}
            </div>
          </div>
        </div>
      ) : null}

      {/* Hidden media elements used as WebGL textures / preview audio sources */}
      <video ref={videoRef} muted playsInline preload="auto" className="absolute left-0 top-0 w-px h-px opacity-0 pointer-events-none" aria-hidden="true" />
      <video ref={webcamRef} muted playsInline preload="auto" className="absolute left-0 top-0 w-px h-px opacity-0 pointer-events-none" aria-hidden="true" />
    </div>
  );
}
