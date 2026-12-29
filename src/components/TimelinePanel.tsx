import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft, ChevronRight, Film, Maximize2, Pause, Play, Scissors, SkipBack, SkipForward, Trash2,
  Volume2, VolumeX, ZoomIn, ZoomOut,
} from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';
import { useSimulation } from '../store/simulationCache';
import {
  CLIP_SPEEDS, clamp, clipDuration, timelineDuration,
  type CursorFlowProject, type VideoClip, type ZoomSegment,
} from '../types/project';
import { formatClock } from '../engine/exportOptions';
import { RIPPLE_DURATION } from '../engine/cursorSmooth';

const PAD = 18;
const RULER_H = 26;
const ZOOM_H = 38;
const VIDEO_H = 54;
const KEYS_H = 28;
const AUDIO_H = 46;
const LANES_H = RULER_H + ZOOM_H + VIDEO_H + KEYS_H + AUDIO_H * 2; // 238
const PANEL_H = 42 + LANES_H + 14;

const RULER_STEPS = [0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

function pickRulerStep(pxPerSec: number): number {
  for (const s of RULER_STEPS) if (s * pxPerSec >= 64) return s;
  return 900;
}

function formatRulerTime(t: number, step: number): string {
  const m = Math.floor(t / 60 + 1e-9);
  const s = Math.max(0, t - m * 60);
  if (step < 1) {
    const decimals = step < 0.25 ? 2 : 1;
    return `${m}:${s.toFixed(decimals).padStart(decimals + 3, '0')}`;
  }
  return `${m}:${String(Math.round(s)).padStart(2, '0')}`;
}

function startWindowDrag(e: React.MouseEvent, onMove: (ev: MouseEvent) => void, onUp?: () => void): void {
  e.preventDefault();
  e.stopPropagation();
  const move = (ev: MouseEvent) => onMove(ev);
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    onUp?.();
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

export function TimelinePanel() {
  const project = useEditorStore((s) => s.project);
  if (!project) return null;
  return <Timeline key={project.id} project={project} />;
}

function Timeline({ project }: { project: CursorFlowProject }) {
  const sim = useSimulation();
  const currentTime = useEditorStore((s) => s.currentTime);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const pxPerSec = useEditorStore((s) => s.timelineZoom);
  const selectedZoomId = useEditorStore((s) => s.selectedZoomId);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);

  const setCurrentTime = useEditorStore((s) => s.setCurrentTime);
  const togglePlay = useEditorStore((s) => s.togglePlay);
  const setPlaying = useEditorStore((s) => s.setPlaying);
  const stepFrame = useEditorStore((s) => s.stepFrame);
  const splitClipAtPlayhead = useEditorStore((s) => s.splitClipAtPlayhead);
  const setClipSpeed = useEditorStore((s) => s.setClipSpeed);
  const deleteSelection = useEditorStore((s) => s.deleteSelection);
  const selectZoom = useEditorStore((s) => s.selectZoom);
  const selectClip = useEditorStore((s) => s.selectClip);
  const updateZoom = useEditorStore((s) => s.updateZoom);
  const trimClip = useEditorStore((s) => s.trimClip);
  const addZoomAtPlayhead = useEditorStore((s) => s.addZoomAtPlayhead);
  const setTimelineZoom = useEditorStore((s) => s.setTimelineZoom);
  const setTimelineScroll = useEditorStore((s) => s.setTimelineScroll);
  const showToast = useEditorStore((s) => s.showToast);

  const total = Math.max(0.05, timelineDuration(project));
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lanesRef = useRef<HTMLDivElement | null>(null);
  const [viewW, setViewW] = useState(0);
  const pxPerSecRef = useRef(pxPerSec);
  pxPerSecRef.current = pxPerSec;
  const pendingScrollRef = useRef<number | null>(null);
  const lastTimeRef = useRef(currentTime);
  const [dragTip, setDragTip] = useState<{ x: number; y: number; label: string; value: string } | null>(null);

  const contentW = Math.max(viewW, Math.ceil(PAD * 2 + total * pxPerSec + 24));
  const playheadX = PAD + currentTime * pxPerSec;
  const selectedClip = selectedClipId ? project.clips.find((c) => c.id === selectedClipId) : undefined;
  const selectedZoom = selectedZoomId ? project.zooms.find((z) => z.id === selectedZoomId) : undefined;

  // ── Viewport measurement ──
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setViewW((prev) => (Math.abs(prev - el.clientWidth) < 1 ? prev : el.clientWidth));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Restore horizontal scroll on mount.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = useEditorStore.getState().timelineScroll;
  }, []);

  // Apply programmatic scroll after zoom changes (anchored under cursor / viewport center).
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && pendingScrollRef.current !== null) {
      const max = Math.max(0, el.scrollWidth - el.clientWidth);
      el.scrollLeft = clamp(pendingScrollRef.current, 0, max);
      pendingScrollRef.current = null;
      setTimelineScroll(el.scrollLeft);
    }
  }, [pxPerSec, contentW, setTimelineScroll]);

  // Keep playhead in view while playing / scrubbing.
  useEffect(() => {
    if (lastTimeRef.current === currentTime) return;
    lastTimeRef.current = currentTime;
    const el = scrollRef.current;
    if (!el) return;
    const x = PAD + currentTime * pxPerSecRef.current;
    const left = el.scrollLeft;
    const right = left + el.clientWidth;
    if (x < left + 28) el.scrollLeft = Math.max(0, x - 28);
    else if (x > right - 36) el.scrollLeft = Math.max(0, x - el.clientWidth + 110);
  }, [currentTime]);

  // Native wheel handling (non-passive): ctrl/meta + wheel zooms timeline around cursor; wheel scrolls horizontally.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const cursorX = e.clientX - rect.left;
        const ps = pxPerSecRef.current;
        const next = clamp(ps * Math.exp(-e.deltaY * 0.0018), 36, 480);
        if (Math.abs(next - ps) < 0.01) return;
        const tAt = (el.scrollLeft + cursorX - PAD) / ps;
        pendingScrollRef.current = PAD + tAt * next - cursorX;
        setTimelineZoom(next);
      } else {
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (delta !== 0) {
          e.preventDefault();
          el.scrollLeft += delta;
        }
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [setTimelineZoom]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (el) setTimelineScroll(el.scrollLeft);
  };

  // ── Time helpers ──
  const timeFromClientX = (clientX: number): number => {
    const rect = lanesRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    const x = clientX - rect.left;
    return clamp((x - PAD) / pxPerSec, 0, total);
  };

  const beginScrub = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    setPlaying(false);
    selectZoom(null);
    setCurrentTime(timeFromClientX(e.clientX));
    startWindowDrag(e, (ev) => setCurrentTime(timeFromClientX(ev.clientX)));
  };

  const zoomAroundCenter = (factor: number) => {
    const el = scrollRef.current;
    const ps = pxPerSec;
    const next = clamp(ps * factor, 36, 480);
    if (next === ps) return;
    if (el) {
      const tAt = (el.scrollLeft + el.clientWidth / 2 - PAD) / ps;
      pendingScrollRef.current = PAD + clamp(tAt, 0, total) * next - el.clientWidth / 2;
    }
    setTimelineZoom(next);
  };

  const fitTimeline = () => {
    const el = scrollRef.current;
    const w = el ? el.clientWidth : viewW;
    if (w <= 0) return;
    const fit = clamp((w - PAD * 2 - 16) / total, 36, 480);
    pendingScrollRef.current = 0;
    setTimelineZoom(fit);
  };

  // ── Zoom block drag / resize ──
  const beginZoomDrag = (e: React.MouseEvent, seg: ZoomSegment, mode: 'move' | 'left' | 'right') => {
    if (e.button !== 0) return;
    selectZoom(seg.id);
    setPlaying(false);
    const startX = e.clientX;
    const ps = pxPerSec;
    const origStart = seg.start;
    const origEnd = seg.end;
    const len = origEnd - origStart;
    const tipLabel = mode === 'move' ? 'Move zoom' : mode === 'left' ? 'Zoom start' : 'Zoom end';
    startWindowDrag(e, (ev) => {
      const dt = (ev.clientX - startX) / ps;
      let ns = origStart;
      let ne = origEnd;
      if (mode === 'move') {
        ns = clamp(origStart + dt, 0, Math.max(0, total - len));
        ne = ns + len;
        updateZoom(seg.id, { start: ns, end: ne }, `zoom-move:${seg.id}`);
      } else if (mode === 'left') {
        ns = clamp(origStart + dt, 0, origEnd - 0.2);
        updateZoom(seg.id, { start: ns }, `zoom-resize-l:${seg.id}`);
      } else {
        ne = clamp(origEnd + dt, origStart + 0.2, total);
        updateZoom(seg.id, { end: ne }, `zoom-resize-r:${seg.id}`);
      }
      setDragTip({
        x: ev.clientX, y: ev.clientY, label: tipLabel,
        value: `${ns.toFixed(2)} – ${ne.toFixed(2)} s · ${Math.max(0.2, ne - ns).toFixed(2)} s`,
      });
    }, () => setDragTip(null));
  };

  // ── Clip trim ──
  const beginTrim = (e: React.MouseEvent, clip: VideoClip, edge: 'start' | 'end') => {
    if (e.button !== 0) return;
    selectClip(clip.id);
    setPlaying(false);
    const startX = e.clientX;
    const ps = pxPerSec;
    const sourcePerPx = (clip.speed || 1) / ps;
    const orig = edge === 'start' ? clip.sourceIn : clip.sourceOut;
    startWindowDrag(e, (ev) => {
      const dx = ev.clientX - startX;
      const next = orig + dx * sourcePerPx;
      trimClip(clip.id, edge, next);
      const lo = edge === 'start' ? clamp(next, 0, clip.sourceOut - 0.12) : clip.sourceIn;
      const hi = edge === 'start' ? clip.sourceOut : clamp(next, clip.sourceIn + 0.12, Math.max(project.source.duration, clip.sourceOut));
      setDragTip({
        x: ev.clientX, y: ev.clientY, label: edge === 'start' ? 'Trim in' : 'Trim out',
        value: `source ${lo.toFixed(2)} – ${hi.toFixed(2)} s · ${((hi - lo) / Math.max(0.5, clip.speed || 1)).toFixed(2)} s`,
      });
    }, () => setDragTip(null));
  };

  // ── Derived lane data ──
  const rulerStep = pickRulerStep(pxPerSec);
  const rulerTicks = useMemo(() => {
    const majors: number[] = [];
    const minors: number[] = [];
    for (let t = 0; t <= total + 1e-6; t += rulerStep) majors.push(Math.round(t * 1000) / 1000);
    const minorStep = rulerStep / 4;
    if (minorStep * pxPerSec >= 7) {
      for (let t = minorStep; t < total - 1e-6; t += rulerStep) minors.push(Math.round(t * 1000) / 1000);
    }
    return { majors, minors };
  }, [rulerStep, total, pxPerSec]);

  const clipLayout = useMemo(() => {
    let cursor = 0;
    return project.clips.map((c) => {
      const dur = clipDuration(c);
      const item = { clip: c, start: cursor, dur };
      cursor += dur;
      return item;
    });
  }, [project.clips]);

  const clicks = sim?.clicks ?? [];
  const keys = sim?.keys ?? [];
  const audioSystem = project.audio.system;
  const audioMic = project.audio.mic;
  const waveforms = useEditorStore((s) => s.waveforms);
  const assetUrls = useEditorStore((s) => s.assetUrls);
  const sysAvailable = Boolean(project.assets.system && assetUrls.system);
  const micAvailable = Boolean(project.assets.mic && assetUrls.mic);

  return (
    <section
      className="shrink-0 relative z-20 bg-[#101217] border-t border-white/[0.07] select-none"
      style={{ height: PANEL_H }}
      aria-label="Timeline"
    >
      {/* ───────── Toolbar ───────── */}
      <div className="h-[42px] flex items-center gap-1.5 px-3 bg-[#0E1014] border-b border-white/[0.055]">
        <button className="btn btn-ghost btn-icon" title="Go to start (Home)" aria-label="Go to start" onClick={() => { setPlaying(false); setCurrentTime(0); }}>
          <SkipBack size={14} />
        </button>
        <button className="btn btn-ghost btn-icon" title="Previous frame (←)" aria-label="Previous frame" onClick={() => { setPlaying(false); stepFrame(-1); }}>
          <ChevronLeft size={16} />
        </button>
        <button
          className={`w-[32px] h-[32px] rounded-full grid place-items-center transition-colors ${isPlaying ? 'bg-[#3B82F6] text-white hover:bg-[#2F73E6]' : 'bg-[#E8EBF1] text-[#0B0C0F] hover:bg-white'}`}
          title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          onClick={togglePlay}
        >
          {isPlaying ? <Pause size={15} className="fill-current" /> : <Play size={15} className="fill-current ml-[1.5px]" />}
        </button>
        <button className="btn btn-ghost btn-icon" title="Next frame (→)" aria-label="Next frame" onClick={() => { setPlaying(false); stepFrame(1); }}>
          <ChevronRight size={16} />
        </button>
        <button className="btn btn-ghost btn-icon" title="Go to end (End)" aria-label="Go to end" onClick={() => { setPlaying(false); setCurrentTime(total); }}>
          <SkipForward size={14} />
        </button>

        <div className="ml-2 flex items-baseline gap-1.5 font-mono tnum">
          <span data-testid="timeline-current-time" className="text-[13px] font-semibold text-slate-100">{formatClock(currentTime)}</span>
          <span className="text-[11px] text-slate-600">/</span>
          <span className="text-[11.5px] text-slate-400">{formatClock(total)}</span>
        </div>

        <div className="h-5 w-px bg-white/[0.07] mx-1.5" />

        <button
          className="btn btn-ghost h-[28px] px-2 text-[12px] gap-1.5"
          title="Split clip at playhead (S)"
          disabled={!selectedClip && project.clips.length === 0}
          onClick={() => {
            if (splitClipAtPlayhead()) showToast('info', 'Clip split at playhead');
          }}
        >
          <Scissors size={13} />
          <span>Split</span>
        </button>

        {selectedClip ? (
          <div className="flex items-center gap-1.5 ml-1">
            <span className="field-label">Speed</span>
            <div className="flex p-[2px] gap-[2px] rounded-[8px] bg-[#0B0D12] border border-white/[0.06]">
              {CLIP_SPEEDS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setClipSpeed(selectedClip.id, sp)}
                  className={`h-[22px] px-2 rounded-[6px] text-[11px] font-mono font-medium tnum transition-colors ${
                    Math.abs(selectedClip.speed - sp) < 0.01
                      ? 'bg-[#3B82F6]/25 text-blue-100 shadow-[inset_0_0_0_1px_rgba(59,130,246,0.45)]'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.05]'
                  }`}
                  aria-pressed={Math.abs(selectedClip.speed - sp) < 0.01}
                  title={`Set clip speed to ${sp}×`}
                >
                  {sp}×
                </button>
              ))}
            </div>
            <span className="font-mono text-[10.5px] text-slate-500 tnum ml-0.5">
              {formatClock(clipDuration(selectedClip))}
            </span>
          </div>
        ) : selectedZoom ? (
          <span className="chip chip-amber h-[24px] ml-1">
            Zoom · {selectedZoom.scale.toFixed(2)}× · {(selectedZoom.end - selectedZoom.start).toFixed(2)} s
          </span>
        ) : (
          <span className="text-[11px] text-slate-600 hidden xl:inline ml-1">
            Click a zoom block or clip to edit · double-click the zoom lane to add
          </span>
        )}

        <button
          className="btn btn-ghost btn-icon"
          title="Delete selection (Delete)"
          aria-label="Delete selection"
          disabled={!selectedZoom && !selectedClip}
          onClick={deleteSelection}
        >
          <Trash2 size={14} />
        </button>

        <div className="flex-1" />

        <span className="hidden lg:flex items-center gap-1.5 text-[10.5px] text-slate-600 mr-2">
          <span className="kbd">Space</span> play
          <span className="kbd ml-1.5">S</span> split
          <span className="kbd ml-1.5">Z</span> zoom
          <span className="kbd ml-1.5">Del</span> remove
        </span>

        <button className="btn btn-ghost btn-icon" title="Zoom timeline out (Ctrl + wheel)" aria-label="Zoom timeline out" onClick={() => zoomAroundCenter(1 / 1.3)}>
          <ZoomOut size={14} />
        </button>
        <input
          type="range"
          aria-label="Timeline zoom"
          className="cf-range w-[84px] slate"
          min={36}
          max={480}
          step={1}
          value={pxPerSec}
          style={{ ['--range-pct' as string]: `${((pxPerSec - 36) / (480 - 36)) * 100}%` }}
          onChange={(e) => setTimelineZoom(Number(e.target.value))}
        />
        <button className="btn btn-ghost btn-icon" title="Zoom timeline in (Ctrl + wheel)" aria-label="Zoom timeline in" onClick={() => zoomAroundCenter(1.3)}>
          <ZoomIn size={14} />
        </button>
        <button className="btn btn-ghost btn-sm h-[26px] px-2 text-[11px] gap-1" title="Fit timeline to window" onClick={fitTimeline}>
          <Maximize2 size={12} />
          Fit
        </button>
      </div>

      {/* ───────── Body: lane headers + scrollable lanes ───────── */}
      <div className="flex" style={{ height: LANES_H + 14 }}>
        {/* Gutter */}
        <div className="w-[136px] shrink-0 border-r border-white/[0.06] bg-[#0F1116] flex flex-col" style={{ height: LANES_H }}>
          <div className="flex items-center px-3 text-[9.5px] font-semibold uppercase tracking-[0.1em] text-slate-600" style={{ height: RULER_H }}>
            Timeline
          </div>
          <div className="flex items-center justify-between px-3 border-t border-white/[0.04]" style={{ height: ZOOM_H }}>
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-amber-300/90">
              <span className="w-[7px] h-[7px] rounded-[2px] bg-[#F59E0B]" />
              Zooms
            </span>
            <span className="font-mono text-[10px] text-slate-500 tnum">{project.zooms.length}</span>
          </div>
          <div className="flex items-center justify-between px-3 border-t border-white/[0.04]" style={{ height: VIDEO_H }}>
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
              <Film size={12} className="text-[#60A5FA]" />
              Video
            </span>
            <span className="font-mono text-[10px] text-slate-500 tnum">{project.source.fps}fps</span>
          </div>
          <div className="flex items-center justify-between px-3 border-t border-white/[0.04]" style={{ height: KEYS_H }}>
            <span className="text-[11px] font-medium text-slate-400">Keys</span>
            <span className="font-mono text-[10px] text-slate-500 tnum">{keys.length}</span>
          </div>
          <AudioGutter
            label="System"
            available={sysAvailable}
            mute={audioSystem.mute}
            volume={audioSystem.volume}
            color="#3B82F6"
            onToggleMute={() => useEditorStore.getState().updateAudio('system', { mute: !audioSystem.mute })}
            onVolume={(v) => useEditorStore.getState().updateAudio('system', { volume: v }, 'audio-system-volume')}
          />
          <AudioGutter
            label="Mic"
            available={micAvailable}
            mute={audioMic.mute}
            volume={audioMic.volume}
            color="#93C5FD"
            onToggleMute={() => useEditorStore.getState().updateAudio('mic', { mute: !audioMic.mute })}
            onVolume={(v) => useEditorStore.getState().updateAudio('mic', { volume: v }, 'audio-mic-volume')}
          />
        </div>

        {/* Scrollable lanes */}
        <div ref={scrollRef} onScroll={onScroll} data-testid="timeline-scroll" className="flex-1 min-w-0 overflow-x-auto overflow-y-hidden relative bg-[#0D0F13] tl-scroll">
          <div ref={lanesRef} data-testid="timeline-lanes" className="relative" style={{ width: contentW, height: LANES_H }}>
            {/* ── Ruler ── */}
            <div
              data-testid="timeline-ruler"
              className="absolute left-0 top-0 right-0 cursor-pointer bg-[#0E1014] border-b border-white/[0.055]"
              style={{ height: RULER_H }}
              onMouseDown={beginScrub}
              title="Click or drag to scrub"
            >
              {rulerTicks.minors.map((t) => (
                <div key={`n${t}`} className="absolute bottom-0 w-px bg-white/[0.09]" style={{ left: PAD + t * pxPerSec, height: 5 }} />
              ))}
              {rulerTicks.majors.map((t) => (
                <div key={`m${t}`} className="absolute top-0 bottom-0" style={{ left: PAD + t * pxPerSec }}>
                  <div className="absolute bottom-0 w-px bg-white/[0.2]" style={{ height: t === 0 ? RULER_H : 9 }} />
                  {t !== 0 ? (
                    <span className="absolute top-[4px] left-[5px] font-mono text-[9.5px] text-slate-500 tnum whitespace-nowrap">
                      {formatRulerTime(t, rulerStep)}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>

            {/* ── Zoom lane ── */}
            <div
              className="absolute left-0 right-0 border-b border-white/[0.04]"
              style={{ top: RULER_H, height: ZOOM_H }}
              onMouseDown={(e) => { if (e.target === e.currentTarget) beginScrub(e); }}
              onDoubleClick={(e) => {
                if (e.target !== e.currentTarget) return;
                const t = timeFromClientX(e.clientX);
                setCurrentTime(t);
                const id = addZoomAtPlayhead();
                if (id) showToast('success', `Zoom block added at ${t.toFixed(2)} s`);
              }}
              title="Double-click empty space to add a zoom block"
            >
              <div className="absolute inset-0 pointer-events-none opacity-[0.35]" style={{ backgroundImage: 'repeating-linear-gradient(90deg, rgba(255,255,255,0.04) 0 1px, transparent 1px 100%)', backgroundSize: `${pxPerSec}px 100%` }} />
              {project.zooms.map((seg) => {
                const left = PAD + seg.start * pxPerSec;
                const width = Math.max(20, (seg.end - seg.start) * pxPerSec);
                const selected = seg.id === selectedZoomId;
                return (
                  <div
                    key={seg.id}
                    data-testid="zoom-block"
                    data-zoom-id={seg.id}
                    className={`tl-block group rounded-[6px] border cursor-grab active:cursor-grabbing transition-shadow ${
                      selected ? 'z-10' : 'hover:brightness-110'
                    }`}
                    style={{
                      left, top: 5, height: ZOOM_H - 10, width,
                      background: selected ? 'rgba(245,158,11,0.26)' : 'rgba(245,158,11,0.13)',
                      borderColor: selected ? '#F59E0B' : 'rgba(245,158,11,0.42)',
                      boxShadow: selected ? '0 0 0 1px rgba(245,158,11,0.35), 0 2px 10px rgba(0,0,0,0.35)' : undefined,
                    }}
                    title={`Zoom ${seg.scale.toFixed(2)}× · ${seg.start.toFixed(2)}–${seg.end.toFixed(2)} s · ${seg.origin === 'auto' ? 'Auto' : 'Manual'} · drag to move, edges to resize`}
                    onMouseDown={(e) => beginZoomDrag(e, seg, 'move')}
                  >
                    <span
                      className="tl-grip absolute left-0 top-0 bottom-0 w-[8px] flex items-center justify-center rounded-l-[5px] hover:bg-amber-400/20"
                      onMouseDown={(e) => { e.stopPropagation(); beginZoomDrag(e, seg, 'left'); }}
                      title="Resize zoom start"
                    >
                      <span className={`w-[2px] h-[12px] rounded-full ${selected ? 'bg-[#FBBF24]' : 'bg-amber-400/50 group-hover:bg-amber-300'}`} />
                    </span>
                    <span className="absolute inset-0 px-[11px] flex items-center gap-1.5 overflow-hidden pointer-events-none">
                      <span className="font-mono text-[10px] font-semibold text-amber-200 tnum whitespace-nowrap">{seg.scale.toFixed(2)}×</span>
                      {width > 96 ? (
                        <span className="font-mono text-[9.5px] text-amber-200/60 tnum whitespace-nowrap truncate">
                          {seg.origin === 'auto' ? 'AUTO' : 'MANUAL'} · {(seg.end - seg.start).toFixed(2)}s
                        </span>
                      ) : null}
                    </span>
                    <span
                      className="tl-grip absolute right-0 top-0 bottom-0 w-[8px] flex items-center justify-center rounded-r-[5px] hover:bg-amber-400/20"
                      onMouseDown={(e) => { e.stopPropagation(); beginZoomDrag(e, seg, 'right'); }}
                      title="Resize zoom end"
                    >
                      <span className={`w-[2px] h-[12px] rounded-full ${selected ? 'bg-[#FBBF24]' : 'bg-amber-400/50 group-hover:bg-amber-300'}`} />
                    </span>
                  </div>
                );
              })}
              {/* Click markers */}
              {clicks.map((c, i) => {
                const active = currentTime >= c.t && currentTime <= c.t + RIPPLE_DURATION;
                const color = c.btn === 'left' ? '#FBBF24' : c.btn === 'right' ? '#94A3B8' : '#60A5FA';
                return (
                  <button
                    key={`click-${i}-${c.t}`}
                    type="button"
                    className="absolute w-[9px] h-[9px] rotate-45 rounded-[1.5px] border border-[#0B0C0F] z-[12] transition-transform hover:scale-125"
                    style={{ left: PAD + c.t * pxPerSec - 4.5, bottom: 2, background: color, boxShadow: active ? `0 0 0 2px ${color}55` : undefined }}
                    title={`${c.btn} click · ${c.t.toFixed(2)} s · (${(c.x * 100).toFixed(0)}%, ${(c.y * 100).toFixed(0)}%)`}
                    aria-label={`${c.btn} click at ${c.t.toFixed(2)} seconds`}
                    onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); setPlaying(false); setCurrentTime(c.t); }}
                  />
                );
              })}
            </div>

            {/* ── Video lane ── */}
            <div
              className="absolute left-0 right-0 border-b border-white/[0.04]"
              style={{ top: RULER_H + ZOOM_H, height: VIDEO_H }}
              onMouseDown={(e) => { if (e.target === e.currentTarget) beginScrub(e); }}
            >
              {clipLayout.map(({ clip, start, dur }, idx) => {
                const left = PAD + start * pxPerSec;
                const width = Math.max(24, dur * pxPerSec - 2);
                const selected = clip.id === selectedClipId;
                return (
                  <div
                    key={clip.id}
                    data-testid="clip-block"
                    className={`tl-block rounded-[7px] border overflow-hidden cursor-default ${selected ? 'z-10' : ''}`}
                    style={{
                      left, top: 6, height: VIDEO_H - 12, width,
                      background: selected ? '#1A2C4A' : '#162238',
                      borderColor: selected ? '#3B82F6' : 'rgba(59,130,246,0.38)',
                      boxShadow: selected ? '0 0 0 1px rgba(59,130,246,0.4), 0 2px 10px rgba(0,0,0,0.35)' : undefined,
                    }}
                    title={`${clip.asset} · clip ${idx + 1} · ${dur.toFixed(2)} s at ${clip.speed}× · source ${clip.sourceIn.toFixed(2)}–${clip.sourceOut.toFixed(2)} s`}
                    onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); selectClip(clip.id); }}
                  >
                    <span
                      className="tl-grip absolute left-0 top-0 bottom-0 w-[7px] z-10 bg-[#3B82F6]/25 hover:bg-[#3B82F6]/60 flex items-center justify-center"
                      onMouseDown={(e) => { e.stopPropagation(); beginTrim(e, clip, 'start'); }}
                      title="Trim clip start"
                    >
                      <span className="w-[2px] h-[14px] rounded-full bg-blue-200/80" />
                    </span>
                    <span
                      className="tl-grip absolute right-0 top-0 bottom-0 w-[7px] z-10 bg-[#3B82F6]/25 hover:bg-[#3B82F6]/60 flex items-center justify-center"
                      onMouseDown={(e) => { e.stopPropagation(); beginTrim(e, clip, 'end'); }}
                      title="Trim clip end"
                    >
                      <span className="w-[2px] h-[14px] rounded-full bg-blue-200/80" />
                    </span>
                    <div className="absolute inset-0 px-[14px] flex flex-col justify-center gap-[3px] pointer-events-none overflow-hidden">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Film size={11} className="text-[#93C5FD] shrink-0" />
                        <span className="text-[11px] font-medium text-blue-50 truncate">{clip.asset}</span>
                        {project.clips.length > 1 ? (
                          <span className="font-mono text-[9.5px] text-blue-200/50 tnum shrink-0">#{idx + 1}</span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5 text-[9.5px] font-mono text-blue-200/65 tnum whitespace-nowrap">
                        <span>{dur.toFixed(2)} s</span>
                        {clip.speed !== 1 ? <span className="chip chip-blue h-[16px] px-1.5 text-[9px] font-mono">{clip.speed}×</span> : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* ── Keys lane ── */}
            <div
              className="absolute left-0 right-0 border-b border-white/[0.04]"
              style={{ top: RULER_H + ZOOM_H + VIDEO_H, height: KEYS_H }}
              onMouseDown={(e) => { if (e.target === e.currentTarget) beginScrub(e); }}
            >
              {keys.slice(0, 60).map((k, i) => (
                <button
                  key={`key-${i}-${k.t}`}
                  type="button"
                  className="absolute top-[4px] h-[19px] px-1.5 rounded-[5px] bg-[#1B1E26] border border-white/[0.1] text-[9.5px] font-mono font-medium text-slate-300 hover:text-white hover:border-white/25 whitespace-nowrap z-[5]"
                  style={{ left: PAD + k.t * pxPerSec }}
                  title={`${k.combo} · ${k.t.toFixed(2)} s`}
                  onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); setPlaying(false); setCurrentTime(k.t); }}
                >
                  {k.combo}
                </button>
              ))}
            </div>

            {/* ── Audio lanes ── */}
            <AudioLane
              top={RULER_H + ZOOM_H + VIDEO_H + KEYS_H}
              available={sysAvailable}
              mute={audioSystem.mute}
              peaks={waveforms.system?.peaks}
              clips={project.clips}
              srcDur={project.source.duration}
              total={total}
              pxPerSec={pxPerSec}
              color="#3B82F6"
              bg="rgba(59,130,246,0.08)"
              border="rgba(59,130,246,0.26)"
              emptyLabel="No system audio in this bundle"
              onScrub={beginScrub}
            />
            <AudioLane
              top={RULER_H + ZOOM_H + VIDEO_H + KEYS_H + AUDIO_H}
              available={micAvailable}
              mute={audioMic.mute}
              peaks={waveforms.mic?.peaks}
              clips={project.clips}
              srcDur={project.source.duration}
              total={total}
              pxPerSec={pxPerSec}
              color="#93C5FD"
              bg="rgba(147,197,253,0.07)"
              border="rgba(147,197,253,0.24)"
              emptyLabel="No microphone audio in this bundle"
              onScrub={beginScrub}
            />

            {/* ── Playhead ── */}
            <div className="absolute top-0 bottom-0 z-20 pointer-events-none" style={{ left: playheadX }}>
              <div className="absolute top-0 bottom-0 w-px bg-[#EF4444] shadow-[0_0_0_0.5px_rgba(0,0,0,0.4)]" style={{ transform: 'translateX(-0.5px)' }} />
              <div
                className="absolute -top-[1px] -left-[6px] w-[13px] h-[14px] pointer-events-auto cursor-ew-resize"
                onMouseDown={beginScrub}
                title="Drag to scrub"
              >
                <svg width="13" height="14" viewBox="0 0 13 14" aria-hidden="true">
                  <path d="M0.5 0.5 H12.5 V8.5 L6.5 13.5 L0.5 8.5 Z" fill="#EF4444" stroke="#7F1D1D" strokeWidth="0.8" />
                </svg>
              </div>
            </div>
          </div>
        </div>
      </div>

      {dragTip ? (
        <div
          data-testid="drag-tip"
          className="fixed z-[90] pointer-events-none -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-[7px] bg-[#0B0C0F]/95 backdrop-blur border border-[#F59E0B]/40 shadow-[0_10px_28px_rgba(0,0,0,0.55)] px-2.5 py-1.5"
          style={{ left: dragTip.x, top: dragTip.y - 14 }}
          role="status"
        >
          <div className="text-[9px] font-semibold uppercase tracking-[0.09em] text-[#FBBF24]">{dragTip.label}</div>
          <div className="mt-0.5 font-mono text-[11px] font-medium text-slate-100 tnum">{dragTip.value}</div>
        </div>
      ) : null}
    </section>
  );
}

// ───────────────────────────── Audio gutter control ─────────────────────────────

function AudioGutter({ label, available, mute, volume, color, onToggleMute, onVolume }: {
  label: string;
  available: boolean;
  mute: boolean;
  volume: number;
  color: string;
  onToggleMute: () => void;
  onVolume: (v: number) => void;
}) {
  const pct = clamp(volume * 50, 0, 100);
  return (
    <div className="flex flex-col justify-center gap-[3px] px-3 border-t border-white/[0.04]" style={{ height: AUDIO_H }}>
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
          <span className="w-[3px] h-[10px] rounded-full" style={{ background: available ? color : '#3A4150' }} />
          {label}
        </span>
        <button
          type="button"
          className={`w-[20px] h-[20px] rounded-[5px] grid place-items-center transition-colors ${mute || !available ? 'text-red-300 bg-red-500/10 hover:bg-red-500/20' : 'text-slate-400 hover:text-white hover:bg-white/[0.06]'}`}
          title={!available ? `No ${label.toLowerCase()} audio in this project` : mute ? `Unmute ${label.toLowerCase()} audio` : `Mute ${label.toLowerCase()} audio`}
          aria-label={`${mute ? 'Unmute' : 'Mute'} ${label} audio`}
          aria-pressed={mute}
          disabled={!available}
          onClick={onToggleMute}
        >
          {mute || !available ? <VolumeX size={12} /> : <Volume2 size={12} />}
        </button>
      </div>
      <div className="flex items-center gap-1.5">
        <input
          type="range"
          aria-label={`${label} volume`}
          className={`cf-range ${mute || !available ? 'opacity-40' : ''} ${label === 'Mic' ? 'slate' : ''}`}
          min={0}
          max={200}
          step={1}
          value={Math.round(volume * 100)}
          disabled={!available || mute}
          style={{ ['--range-pct' as string]: `${pct}%` }}
          onChange={(e) => onVolume(Number(e.target.value) / 100)}
        />
        <span className="font-mono text-[9.5px] text-slate-500 tnum w-[30px] text-right">{Math.round(volume * 100)}%</span>
      </div>
    </div>
  );
}

// ───────────────────────────── Audio lane + waveform ─────────────────────────────

function AudioLane({ top, available, mute, peaks, clips, srcDur, total, pxPerSec, color, bg, border, emptyLabel, onScrub }: {
  top: number;
  available: boolean;
  mute: boolean;
  peaks?: Float32Array;
  clips: VideoClip[];
  srcDur: number;
  total: number;
  pxPerSec: number;
  color: string;
  bg: string;
  border: string;
  emptyLabel: string;
  onScrub: (e: React.MouseEvent) => void;
}) {
  const width = Math.max(24, total * pxPerSec);
  return (
    <div className="absolute left-0 right-0 border-b border-white/[0.04]" style={{ top, height: AUDIO_H }} onMouseDown={onScrub}>
      {available ? (
        <div
          className="tl-block rounded-[6px] border overflow-hidden"
          style={{ left: PAD, top: 6, height: AUDIO_H - 12, width, background: bg, borderColor: border }}
        >
          {peaks && peaks.length ? (
            <div className={mute ? 'opacity-40' : undefined}>
              <WaveformCanvas
                peaks={peaks}
                width={Math.round(width)}
                height={AUDIO_H - 14}
                color={color}
                clips={clips}
                srcDur={srcDur}
                total={total}
                pxPerSec={pxPerSec}
              />
            </div>
          ) : (
            <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-500">Waveform loading…</div>
          )}
          {mute ? (
            <span className="absolute inset-0 grid place-items-center text-[9.5px] font-semibold uppercase tracking-[0.12em] text-red-300/90 pointer-events-none">
              Muted
            </span>
          ) : null}
        </div>
      ) : (
        <div
          className="tl-block rounded-[6px] border border-dashed border-white/[0.07] flex items-center justify-center"
          style={{ left: PAD, top: 6, height: AUDIO_H - 12, width: Math.min(width, 360) }}
        >
          <span className="text-[10px] text-slate-600">{emptyLabel}</span>
        </div>
      )}
    </div>
  );
}

interface WaveformProps {
  peaks: Float32Array;
  width: number;
  height: number;
  color: string;
  clips: VideoClip[];
  srcDur: number;
  total: number;
  pxPerSec: number;
}

const WaveformCanvas = memo(function WaveformCanvas({ peaks, width, height, color, clips, srcDur, total, pxPerSec }: WaveformProps) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(1, Math.floor(width));
    const H = Math.max(1, Math.floor(height));
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const buckets = peaks.length;
    const mid = H / 2;
    const barW = 2;
    const gap = 1;
    const clipRanges: Array<{ tlStart: number; tlEnd: number; srcIn: number; speed: number }> = [];
    let cursor = 0;
    for (const c of clips) {
      const dur = Math.max(0.001, (c.sourceOut - c.sourceIn) / (c.speed || 1));
      clipRanges.push({ tlStart: cursor, tlEnd: cursor + dur, srcIn: c.sourceIn, speed: c.speed || 1 });
      cursor += dur;
    }
    ctx.fillStyle = color;
    for (let x = 0; x < W; x += barW + gap) {
      const centerX = x + barW / 2;
      const t = Math.min(total - 1e-5, centerX / pxPerSec);
      let srcTime = t;
      for (const r of clipRanges) {
        if (t >= r.tlStart && t <= r.tlEnd + 1e-6) {
          srcTime = r.srcIn + (t - r.tlStart) * r.speed;
          break;
        }
      }
      const idx = Math.min(buckets - 1, Math.max(0, Math.floor((srcTime / Math.max(0.01, srcDur)) * buckets)));
      const p = peaks[idx] || 0;
      const half = Math.max(0.6, Math.min(1, p) * (mid - 2));
      ctx.fillRect(x, mid - half, barW, half * 2);
    }
  }, [peaks, width, height, color, clips, srcDur, total, pxPerSec]);
  return <canvas ref={ref} className="block" style={{ width, height }} aria-hidden="true" />;
});
