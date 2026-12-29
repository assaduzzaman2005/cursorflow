import { useEffect, useMemo, useState } from 'react';
import {
  Copy, Image as ImageIcon, RotateCcw, Trash2, Upload, Volume2, VolumeX, X,
} from 'lucide-react';
import { useEditorStore, type InspectorTab } from '../store/useEditorStore';
import { MESH_PRESETS, cssMeshPreview } from '../engine/backgrounds';
import { CURSOR_PACKS, cursorDataUrl } from '../assets/cursors';
import { SPRING_PRESET_NAMES, SPRING_PRESETS } from '../engine/spring';
import {
  ASPECT_RATIOS, type AspectRatio, type BackgroundMode, type CursorPack, type SpringPresetName, type ZoomSegment,
} from '../types/project';
import { Section, Segmented, Slider, Toggle } from './ui';

const TABS: Array<{ id: InspectorTab; label: string }> = [
  { id: 'background', label: 'Background' },
  { id: 'zoom', label: 'Zoom & Motion' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'audio', label: 'Audio' },
  { id: 'webcam', label: 'Webcam' },
  { id: 'keystrokes', label: 'Keystrokes' },
];

const SPRING_LABELS: Record<Exclude<SpringPresetName, 'custom'>, string> = {
  slow: 'Slow', mellow: 'Mellow', quick: 'Quick', rapid: 'Rapid',
};

export function InspectorPanel() {
  const tab = useEditorStore((s) => s.inspectorTab);
  const setTab = useEditorStore((s) => s.setInspectorTab);
  const project = useEditorStore((s) => s.project);
  const appInfo = useEditorStore((s) => s.appInfo);

  return (
    <aside data-testid="inspector" className="w-[334px] shrink-0 min-h-0 bg-[#13151A] border-l border-white/[0.065] flex flex-col">
      <div className="grid grid-cols-3 gap-[3px] p-[6px] border-b border-white/[0.06] bg-[#101217]">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`h-[29px] rounded-[7px] text-[11px] font-medium transition-colors truncate px-1 ${
              tab === t.id
                ? 'bg-[#232833] text-slate-100 shadow-[inset_0_0_0_1px_rgba(59,130,246,0.35)]'
                : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.035]'
            }`}
            aria-pressed={tab === t.id}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4">
        {!project ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <div className="w-10 h-10 rounded-xl border border-white/[0.08] bg-white/[0.025] grid place-items-center mb-3">
              <ImageIcon size={17} className="text-slate-500" />
            </div>
            <div className="text-[13px] font-semibold text-slate-300">Nothing to style yet</div>
            <p className="hint mt-1.5 max-w-[220px]">
              Open a project or load the Sample Demo to tune backgrounds, zoom physics, cursors, audio and export framing.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {tab === 'background' && <BackgroundTab />}
            {tab === 'zoom' && <ZoomTab />}
            {tab === 'cursor' && <CursorTab />}
            {tab === 'audio' && <AudioTab />}
            {tab === 'webcam' && <WebcamTab />}
            {tab === 'keystrokes' && <KeystrokeTab />}
            <div className="pt-1 flex items-center justify-between text-[10.5px] text-slate-600">
              <span>CursorFlow {appInfo?.version || '1.0.0'}</span>
              <span>MIT · local-first</span>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}

// ───────────────────────────── Background tab ─────────────────────────────

function HexColorField({ value, onCommit }: { value: string; onCommit: (hex: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  const valid = /^#[0-9a-fA-F]{6}$/.test(draft);
  return (
    <div className="flex items-center gap-2">
      <input
        type="color"
        aria-label="Solid background color"
        className="w-[34px] h-[30px] rounded-[7px] bg-transparent border border-white/[0.09] cursor-pointer p-[2px]"
        value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : '#101217'}
        onChange={(e) => onCommit(e.target.value)}
      />
      <input
        className="input h-[30px] font-mono text-[12px] uppercase"
        value={draft}
        spellCheck={false}
        maxLength={7}
        onChange={(e) => {
          const v = e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`;
          setDraft(v);
          if (/^#[0-9a-fA-F]{6}$/.test(v)) onCommit(v.toLowerCase());
        }}
        onBlur={() => { if (!valid) setDraft(value); }}
        aria-label="Hex color"
      />
    </div>
  );
}

function BackgroundTab() {
  const project = useEditorStore((s) => s.project)!;
  const assetUrls = useEditorStore((s) => s.assetUrls);
  const projectDir = useEditorStore((s) => s.projectDir);
  const updateBackground = useEditorStore((s) => s.updateBackground);
  const updateFrame = useEditorStore((s) => s.updateFrame);
  const setAspectRatio = useEditorStore((s) => s.setAspectRatio);
  const registerAsset = useEditorStore((s) => s.registerAsset);
  const showToast = useEditorStore((s) => s.showToast);
  const bg = project.style.background;
  const frame = project.style.frame;
  const bgImageUrl = assetUrls.backgroundImage || bg.imageUrl;
  const [importing, setImporting] = useState(false);

  const chooseImage = async () => {
    if (!projectDir) { showToast('error', 'Save the project before importing an image'); return; }
    setImporting(true);
    try {
      const res = await window.cursorflow.projectImportFile({
        dir: projectDir, filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
      });
      if (!res) return;
      registerAsset('backgroundImage', res.path, res.url);
      updateBackground({ mode: 'image', imageAsset: res.name });
      showToast('success', 'Background image imported into the bundle');
    } catch (err) {
      showToast('error', `Image import failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally { setImporting(false); }
  };

  return (
    <>
      <Section title="Background">
        <Segmented<BackgroundMode>
          ariaLabel="Background mode"
          value={bg.mode}
          onChange={(mode) => {
            if (mode === 'image' && !bg.imageAsset && !bgImageUrl) {
              updateBackground({ mode: 'image' });
              return;
            }
            updateBackground({ mode });
          }}
          options={[
            { value: 'mesh', label: 'Mesh' },
            { value: 'solid', label: 'Solid' },
            { value: 'image', label: 'Image' },
            { value: 'transparent', label: 'Checker' },
          ]}
        />

        {bg.mode === 'mesh' ? (
          <div>
            <div className="grid grid-cols-4 gap-2">
              {MESH_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  title={p.name}
                  aria-label={`${p.name} mesh background`}
                  onClick={() => updateBackground({ mode: 'mesh', preset: p.id })}
                  className={`group relative h-[48px] rounded-[9px] overflow-hidden transition-shadow ${
                    bg.preset === p.id
                      ? 'shadow-[0_0_0_2px_#3B82F6,0_4px_14px_rgba(0,0,0,0.4)]'
                      : 'shadow-[inset_0_0_0_1px_rgba(255,255,255,0.09)] hover:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.25)]'
                  }`}
                  style={{ background: cssMeshPreview(p) }}
                >
                  <span className="absolute inset-x-0 bottom-0 pt-2 pb-[3px] px-1 bg-gradient-to-t from-black/60 to-transparent text-[9.5px] font-medium text-white/90 text-center">
                    {p.name}
                  </span>
                </button>
              ))}
            </div>
            <div className="hint mt-2">Eight original procedural mesh presets rendered live in WebGL2.</div>
          </div>
        ) : null}

        {bg.mode === 'solid' ? (
          <HexColorField value={bg.solid} onCommit={(hex) => updateBackground({ solid: hex, mode: 'solid' }, 'bg-solid')} />
        ) : null}

        {bg.mode === 'image' ? (
          <div className="card p-2.5 space-y-2.5">
            {bgImageUrl ? (
              <div className="relative h-[96px] rounded-[7px] overflow-hidden bg-[#0B0C0F] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]">
                <img src={bgImageUrl} alt="Background preview" className="w-full h-full object-cover" draggable={false} />
                <button
                  type="button"
                  className="absolute top-1.5 right-1.5 w-[22px] h-[22px] rounded-md bg-black/65 hover:bg-black/85 text-slate-200 grid place-items-center"
                  title="Remove background image"
                  aria-label="Remove background image"
                  onClick={() => updateBackground({ mode: 'mesh', imageAsset: undefined })}
                >
                  <X size={12} />
                </button>
              </div>
            ) : (
              <div className="h-[64px] rounded-[7px] border border-dashed border-white/[0.12] grid place-items-center text-[11.5px] text-slate-500">
                No image selected — mesh fallback is shown until you import one
              </div>
            )}
            <button type="button" className="btn w-full h-[30px]" disabled={importing} onClick={() => { void chooseImage(); }}>
              <Upload size={13} />
              {importing ? 'Importing…' : bgImageUrl ? 'Replace image…' : 'Choose image…'}
            </button>
            <div className="hint">Images are copied into the project's <span className="font-mono">assets/</span> folder and cover-fitted.</div>
          </div>
        ) : null}

        {bg.mode === 'transparent' ? (
          <div className="hint">
            Renders an obsidian checkerboard (useful when framing against dark or light footage). Exports are opaque.
          </div>
        ) : null}
      </Section>

      <div className="divider my-5" />

      <Section title="Frame & Framing">
        <Slider
          label="Padding · screen inset"
          value={frame.padding * 100}
          min={0} max={15} step={0.5}
          onChange={(v) => updateFrame({ padding: v / 100 }, 'frame-padding')}
          format={(v) => `${v.toFixed(1)}%`}
          hint="Fraction of the short output edge kept around the screen."
        />
        <Slider
          label="Corner radius"
          value={frame.borderRadius}
          min={0} max={64} step={1}
          onChange={(v) => updateFrame({ borderRadius: v }, 'frame-radius')}
          format={(v) => `${v.toFixed(0)} px`}
          hint="Measured at 1080p reference; scales with output resolution."
        />
        <Slider
          label="Shadow opacity"
          value={frame.shadowOpacity * 100}
          min={0} max={100} step={1}
          onChange={(v) => updateFrame({ shadowOpacity: v / 100 }, 'frame-shadow-opacity')}
          format={(v) => `${v.toFixed(0)}%`}
        />
        <Slider
          label="Shadow blur scale"
          value={frame.shadowBlur}
          min={0.25} max={3} step={0.05}
          onChange={(v) => updateFrame({ shadowBlur: v }, 'frame-shadow-blur')}
          format={(v) => `${v.toFixed(2)}×`}
          tone="slate"
        />
        <Toggle
          label="Inner glass border"
          checked={frame.border}
          onChange={(v) => updateFrame({ border: v })}
          hint="1 px inner highlight tracing the rounded screen edge."
        />
        <div>
          <div className="field-label mb-1.5">Aspect ratio</div>
          <div className="grid grid-cols-4 gap-1.5">
            {ASPECT_RATIOS.map((r: AspectRatio) => (
              <button
                key={r}
                type="button"
                onClick={() => setAspectRatio(r)}
                className={`h-[32px] rounded-[8px] border text-[11.5px] font-medium transition-colors ${
                  frame.aspectRatio === r
                    ? 'border-[#3B82F6]/60 bg-[#3B82F6]/15 text-blue-200'
                    : 'border-white/[0.07] bg-[#0F1116] text-slate-400 hover:text-slate-200 hover:border-white/[0.14]'
                }`}
                aria-pressed={frame.aspectRatio === r}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      </Section>
    </>
  );
}

// ───────────────────────────── Zoom & Motion tab ─────────────────────────────

function ZoomTab() {
  const project = useEditorStore((s) => s.project)!;
  const selectedZoomId = useEditorStore((s) => s.selectedZoomId);
  const selectZoom = useEditorStore((s) => s.selectZoom);
  const updateZoom = useEditorStore((s) => s.updateZoom);
  const setZoomSpring = useEditorStore((s) => s.setZoomSpring);
  const setZoomFollow = useEditorStore((s) => s.setZoomFollow);
  const duplicateZoom = useEditorStore((s) => s.duplicateZoom);
  const removeZoom = useEditorStore((s) => s.removeZoom);
  const addZoomAtPlayhead = useEditorStore((s) => s.addZoomAtPlayhead);
  const autoZoomFromClicks = useEditorStore((s) => s.autoZoomFromClicks);
  const updateCamera = useEditorStore((s) => s.updateCamera);
  const showToast = useEditorStore((s) => s.showToast);

  const seg = selectedZoomId ? project.zooms.find((z) => z.id === selectedZoomId) : undefined;
  const cam = project.camera;
  const defaultPreset: Exclude<SpringPresetName, 'custom'> = cam.defaultSpring === 'custom' ? 'mellow' : cam.defaultSpring;

  return (
    <>
      <Section
        title="Selected zoom"
        right={seg ? (
          <span className={`chip ${seg.origin === 'auto' ? 'chip-amber' : 'chip-blue'} h-[20px] px-1.5 text-[10px]`}>
            {seg.origin === 'auto' ? 'Auto' : 'Manual'}
          </span>
        ) : undefined}
      >
        {!seg ? (
          <div className="card px-3 py-3 text-[12px] text-slate-400 leading-relaxed">
            Select an amber zoom block on the timeline, press <span className="kbd">Z</span> to add one at the playhead, or cluster clicks automatically.
          </div>
        ) : (
          <ZoomEditor
            key={seg.id}
            seg={seg}
            onUpdate={(patch, key) => updateZoom(seg.id, patch, key)}
            onSpring={(preset) => setZoomSpring(seg.id, preset)}
            onFollow={(v) => setZoomFollow(seg.id, v)}
            onDuplicate={() => { const id = duplicateZoom(seg.id); if (id) showToast('success', 'Zoom block duplicated'); }}
            onRemove={() => { removeZoom(seg.id); showToast('info', 'Zoom block removed'); }}
            onCenter={() => updateZoom(seg.id, { target: { x: 0.5, y: 0.5 } })}
          />
        )}
      </Section>

      <div className="divider my-5" />

      <Section title="Camera defaults">
        <div>
          <div className="field-label mb-1.5">Default spring preset</div>
          <Segmented<Exclude<SpringPresetName, 'custom'>>
            ariaLabel="Default spring preset"
            value={defaultPreset}
            onChange={(preset) => updateCamera({ defaultSpring: preset })}
            options={SPRING_PRESET_NAMES.map((p) => ({
              value: p, label: SPRING_LABELS[p], title: `k=${SPRING_PRESETS[p].stiffness}, c=${SPRING_PRESETS[p].damping}`,
            }))}
          />
          <div className="hint mt-1.5 font-mono">
            {SPRING_PRESETS[defaultPreset].stiffness} stiffness · {SPRING_PRESETS[defaultPreset].damping} damping
          </div>
        </div>
        <Slider
          label="Default zoom depth"
          value={cam.defaultScale}
          min={1.25} max={3.5} step={0.05}
          onChange={(v) => updateCamera({ defaultScale: v }, 'camera-default-scale')}
          format={(v) => `${v.toFixed(2)}×`}
          tone="amber"
          hint="Used for new manual zooms and automatic zoom blocks."
        />
        <Slider
          label="Motion blur shutter"
          value={cam.motionBlur * 100}
          min={0} max={100} step={1}
          onChange={(v) => updateCamera({ motionBlur: v / 100 }, 'camera-motion-blur')}
          format={(v) => `${v.toFixed(0)}%`}
          hint="12-tap velocity blur between cam(t − 1/fps) and cam(t); zero when the camera is still."
        />
      </Section>

      <div className="divider my-5" />

      <Section title="Automatic zooms">
        <div className="card px-3 py-2.5 text-[11.5px] leading-relaxed text-slate-400">
          Clicks within <span className="text-slate-200 font-medium">2.5 s</span> and <span className="text-slate-200 font-medium">0.25</span> of the cluster centroid merge.
          Lead-in <span className="text-slate-200 font-medium">0.35 s</span>, tail <span className="text-slate-200 font-medium">1.35 s</span>, depth follows the default.
        </div>
        <button
          type="button"
          className="btn btn-amber w-full h-[32px]"
          onClick={() => {
            const n = autoZoomFromClicks();
            showToast(n > 0 ? 'success' : 'info', n > 0 ? `Auto-zoom created ${n} zoom block${n === 1 ? '' : 's'}` : 'No click events found in telemetry');
          }}
        >
          Auto-zoom from clicks
        </button>
        <button
          type="button"
          className="btn w-full h-[32px]"
          onClick={() => { const id = addZoomAtPlayhead(); if (id) showToast('info', 'Zoom block added at playhead'); }}
        >
          Add zoom at playhead
          <span className="kbd ml-1">Z</span>
        </button>
        {project.zooms.length ? (
          <div className="space-y-1.5">
            <div className="field-label">Zoom blocks · {project.zooms.length}</div>
            {project.zooms.map((z) => (
              <button
                key={z.id}
                type="button"
                onClick={() => selectZoom(z.id)}
                className={`w-full flex items-center justify-between gap-2 h-[30px] px-2.5 rounded-[7px] border text-left transition-colors ${
                  z.id === selectedZoomId
                    ? 'border-[#F59E0B]/50 bg-[#F59E0B]/10'
                    : 'border-white/[0.06] bg-[#0F1116] hover:border-white/[0.14]'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="w-[6px] h-[6px] rounded-[2px] bg-[#F59E0B] shrink-0" />
                  <span className="font-mono text-[11px] text-slate-300 tnum truncate">{z.start.toFixed(2)} – {z.end.toFixed(2)} s</span>
                </span>
                <span className="font-mono text-[10.5px] text-slate-500 tnum shrink-0">{z.scale.toFixed(2)}× · {z.origin === 'auto' ? 'Auto' : 'Manual'}</span>
              </button>
            ))}
          </div>
        ) : null}
      </Section>
    </>
  );
}

function ZoomEditor({ seg, onUpdate, onSpring, onFollow, onDuplicate, onRemove, onCenter }: {
  seg: ZoomSegment;
  onUpdate: (patch: Partial<ZoomSegment>, coalesceKey?: string) => void;
  onSpring: (preset: SpringPresetName) => void;
  onFollow: (follow: boolean) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onCenter: () => void;
}) {
  const presetValue = seg.springPreset;
  return (
    <>
      <Slider
        label="Zoom depth"
        value={seg.scale}
        min={1.25} max={3.5} step={0.05}
        onChange={(v) => onUpdate({ scale: v }, `zoom-scale:${seg.id}`)}
        format={(v) => `${v.toFixed(2)}×`}
        tone="amber"
      />
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="field-label block mb-1">Start (s)</span>
          <input
            type="number" className="input h-[30px] font-mono text-[12px] tnum" step={0.05} min={0}
            value={Number(seg.start.toFixed(2))}
            onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onUpdate({ start: v }, `zoom-start:${seg.id}`); }}
          />
        </label>
        <label className="block">
          <span className="field-label block mb-1">End (s)</span>
          <input
            type="number" className="input h-[30px] font-mono text-[12px] tnum" step={0.05} min={0}
            value={Number(seg.end.toFixed(2))}
            onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onUpdate({ end: v }, `zoom-end:${seg.id}`); }}
          />
        </label>
      </div>

      <div>
        <div className="field-label mb-1.5">Spring preset</div>
        <div className="grid grid-cols-5 gap-1">
          {(['slow', 'mellow', 'quick', 'rapid'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => onSpring(p)}
              title={`stiffness ${SPRING_PRESETS[p].stiffness} · damping ${SPRING_PRESETS[p].damping}`}
              className={`h-[28px] rounded-[7px] border text-[11px] font-medium transition-colors ${
                presetValue === p
                  ? 'border-[#F59E0B]/55 bg-[#F59E0B]/15 text-[#FCD34D]'
                  : 'border-white/[0.07] bg-[#0F1116] text-slate-400 hover:text-slate-200'
              }`}
            >
              {SPRING_LABELS[p]}
            </button>
          ))}
          <button
            type="button"
            onClick={() => onSpring('custom')}
            className={`h-[28px] rounded-[7px] border text-[11px] font-medium transition-colors ${
              presetValue === 'custom'
                ? 'border-[#F59E0B]/55 bg-[#F59E0B]/15 text-[#FCD34D]'
                : 'border-white/[0.07] bg-[#0F1116] text-slate-400 hover:text-slate-200'
            }`}
          >
            Custom
          </button>
        </div>
        <div className="hint mt-1.5 font-mono">
          stiffness {Math.round(seg.spring.stiffness)} · damping {Math.round(seg.spring.damping)}
          {presetValue !== 'custom' ? '' : ' · custom'}
        </div>
      </div>

      <Slider
        label="Custom stiffness"
        value={seg.spring.stiffness}
        min={20} max={900} step={5}
        disabled={presetValue !== 'custom'}
        onChange={(v) => onUpdate({ springPreset: 'custom', spring: { stiffness: v, damping: seg.spring.damping } }, `zoom-k:${seg.id}`)}
        format={(v) => v.toFixed(0)}
        tone="amber"
      />
      <Slider
        label="Custom damping"
        value={seg.spring.damping}
        min={2} max={120} step={1}
        disabled={presetValue !== 'custom'}
        onChange={(v) => onUpdate({ springPreset: 'custom', spring: { stiffness: seg.spring.stiffness, damping: v } }, `zoom-c:${seg.id}`)}
        format={(v) => v.toFixed(0)}
        tone="amber"
      />

      <Toggle
        label="Follow cursor"
        checked={seg.followCursor}
        onChange={onFollow}
        hint="Camera pans only when the cursor leaves the inner dead-zone."
      />
      <Slider
        label="Follow dead-zone"
        value={seg.followDeadzone * 100}
        min={15} max={80} step={1}
        disabled={!seg.followCursor}
        onChange={(v) => onUpdate({ followDeadzone: v / 100 }, `zoom-deadzone:${seg.id}`)}
        format={(v) => `${v.toFixed(0)}%`}
        tone="amber"
      />

      <div className="card px-3 py-2.5">
        <div className="flex items-center justify-between">
          <span className="field-label">Target (normalized)</span>
          <button type="button" className="btn btn-ghost btn-sm h-[22px] px-1.5 text-[11px]" onClick={onCenter} title="Reset target to screen center">
            <RotateCcw size={11} /> Center
          </button>
        </div>
        <div className="mt-1.5 grid grid-cols-2 gap-2 font-mono text-[12px] text-slate-300 tnum">
          <div className="rounded-[6px] bg-[#0D0F14] border border-white/[0.06] px-2 py-1.5">x · {seg.target.x.toFixed(3)}</div>
          <div className="rounded-[6px] bg-[#0D0F14] border border-white/[0.06] px-2 py-1.5">y · {seg.target.y.toFixed(3)}</div>
        </div>
        <div className="hint mt-2">
          {seg.followCursor
            ? 'Following the cursor from the first keyframe. Click the preview to lock a fixed target instead.'
            : 'Locked target. Click the preview canvas to move the crosshair.'}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button type="button" className="btn flex-1 h-[30px]" onClick={onDuplicate}>
          <Copy size={13} /> Duplicate
        </button>
        <button type="button" className="btn btn-danger flex-1 h-[30px]" onClick={onRemove}>
          <Trash2 size={13} /> Delete zoom
        </button>
      </div>
    </>
  );
}

// ───────────────────────────── Cursor tab ─────────────────────────────

function CursorTab() {
  const project = useEditorStore((s) => s.project)!;
  const updateCursor = useEditorStore((s) => s.updateCursor);
  const cur = project.cursor;

  return (
    <>
      <Section title="Cursor pack">
        <div className="grid grid-cols-3 gap-2">
          {CURSOR_PACKS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => updateCursor({ pack: p.id as CursorPack })}
              title={p.description}
              className={`rounded-[10px] border px-2 pt-2 pb-2.5 transition-colors text-center ${
                cur.pack === p.id
                  ? 'border-[#3B82F6]/60 bg-[#3B82F6]/10'
                  : 'border-white/[0.07] bg-[#0F1116] hover:border-white/[0.16]'
              }`}
              aria-pressed={cur.pack === p.id}
            >
              <div className="h-[58px] rounded-[7px] bg-[#1A1E27] grid place-items-center mb-1.5 overflow-hidden">
                <img src={cursorDataUrl('arrow', p.id)} alt="" className="w-[44px] h-[44px]" draggable={false} />
              </div>
              <div className="text-[11.5px] font-medium text-slate-200">{p.label}</div>
            </button>
          ))}
        </div>
        <div className="hint">Original SVG packs rasterized at 192 px with 10 shapes: arrow, pointer, I-beam, crosshair, resizes, move, wait.</div>
      </Section>

      <div className="divider my-5" />

      <Section title="Cursor motion">
        <Slider
          label="Cursor size"
          value={cur.size}
          min={1} max={3} step={0.05}
          onChange={(v) => updateCursor({ size: v }, 'cursor-size')}
          format={(v) => `${v.toFixed(2)}×`}
        />
        <Slider
          label="Smoothing"
          value={cur.smoothing}
          min={0} max={100} step={1}
          onChange={(v) => updateCursor({ smoothing: v }, 'cursor-smoothing')}
          format={(v) => `${v.toFixed(0)}%`}
          hint="Spring-damped trajectory; 0% uses raw telemetry positions."
        />
        <Toggle label="Velocity tilt" checked={cur.tilt} onChange={(v) => updateCursor({ tilt: v })} hint="Tilts up to ±14° based on cursor speed (vx · 0.08)." />
        <Toggle label="Click ripple" checked={cur.clickRipple} onChange={(v) => updateCursor({ clickRipple: v })} hint="Expanding translucent ring for ~0.52 s at each left click." />
        <Toggle label="Press scale" checked={cur.pressScale} onChange={(v) => updateCursor({ pressScale: v })} hint="Spring press animation 1.0 → 0.8 → 1.0 while a button is held." />
      </Section>

      <div className="divider my-5" />

      <Section title="Idle visibility">
        <Toggle label="Hide when idle" checked={cur.idleHide} onChange={(v) => updateCursor({ idleHide: v })} hint="Fades the cursor out after the idle delay." />
        <Slider
          label="Idle delay"
          value={cur.idleDelay}
          min={0.5} max={10} step={0.1}
          disabled={!cur.idleHide}
          onChange={(v) => updateCursor({ idleDelay: v }, 'cursor-idle-delay')}
          format={(v) => `${v.toFixed(1)} s`}
          hint="Fade-out takes 300 ms once the delay elapses."
          tone="slate"
        />
      </Section>
    </>
  );
}

// ───────────────────────────── Audio tab ─────────────────────────────

function AudioTab() {
  const project = useEditorStore((s) => s.project)!;
  const assetUrls = useEditorStore((s) => s.assetUrls);
  const updateAudio = useEditorStore((s) => s.updateAudio);
  const sys = project.audio.system;
  const mic = project.audio.mic;

  return (
    <>
      <Section title="System audio">
        <div className={`card px-3 py-3 space-y-3 ${sys.mute ? 'opacity-75' : ''}`}>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium text-slate-200">Loopback / app audio</div>
              <div className="hint mt-0.5 truncate font-mono">{project.assets.system && assetUrls.system ? project.assets.system : 'No system audio in this project'}</div>
            </div>
            <button
              type="button"
              className={`btn btn-icon ${sys.mute ? 'btn-danger' : ''}`}
              title={sys.mute ? 'Unmute system audio' : 'Mute system audio'}
              aria-label={sys.mute ? 'Unmute system audio' : 'Mute system audio'}
              aria-pressed={sys.mute}
              onClick={() => updateAudio('system', { mute: !sys.mute })}
            >
              {sys.mute ? <VolumeX size={14} /> : <Volume2 size={14} />}
            </button>
          </div>
          <Slider
            label="System volume"
            value={sys.volume * 100}
            min={0} max={200} step={1}
            disabled={sys.mute}
            onChange={(v) => updateAudio('system', { volume: v / 100 }, 'audio-system-volume')}
            format={(v) => `${v.toFixed(0)}%`}
          />
        </div>
      </Section>

      <div className="divider my-5" />

      <Section title="Microphone">
        <div className={`card px-3 py-3 space-y-3 ${mic.mute ? 'opacity-75' : ''}`}>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium text-slate-200">Voice-over track</div>
              <div className="hint mt-0.5 truncate font-mono">{project.assets.mic && assetUrls.mic ? project.assets.mic : 'No microphone audio in this project'}</div>
            </div>
            <button
              type="button"
              className={`btn btn-icon ${mic.mute ? 'btn-danger' : ''}`}
              title={mic.mute ? 'Unmute microphone' : 'Mute microphone'}
              aria-label={mic.mute ? 'Unmute microphone' : 'Mute microphone'}
              aria-pressed={mic.mute}
              onClick={() => updateAudio('mic', { mute: !mic.mute })}
            >
              {mic.mute ? <VolumeX size={14} /> : <Volume2 size={14} />}
            </button>
          </div>
          <Slider
            label="Microphone volume"
            value={mic.volume * 100}
            min={0} max={200} step={1}
            disabled={mic.mute}
            onChange={(v) => updateAudio('mic', { volume: v / 100 }, 'audio-mic-volume')}
            format={(v) => `${v.toFixed(0)}%`}
          />
          <Toggle
            label="Noise gate"
            checked={Boolean(mic.noiseGate)}
            onChange={(v) => updateAudio('mic', { noiseGate: v })}
            hint="Downward expander (ratio 2, 5 ms attack, 80 ms release) applied at export."
          />
          <Slider
            label="Gate threshold"
            value={mic.gateThreshold ?? 0.02}
            min={0.0005} max={0.5} step={0.0005}
            disabled={!mic.noiseGate || mic.mute}
            onChange={(v) => updateAudio('mic', { gateThreshold: v }, 'audio-mic-gate')}
            format={(v) => v.toFixed(4)}
            tone="slate"
          />
        </div>
      </Section>

      <div className="hint mt-4">
        Muted or zero-volume tracks are omitted from the export graph. Preview playback follows mute and volume (capped at 100% in preview; export applies the full 0–200% gain).
      </div>
    </>
  );
}

// ───────────────────────────── Webcam tab ─────────────────────────────

function WebcamTab() {
  const project = useEditorStore((s) => s.project)!;
  const assetUrls = useEditorStore((s) => s.assetUrls);
  const updateWebcam = useEditorStore((s) => s.updateWebcam);
  const wc = project.webcam;

  return (
    <>
      <Section title="Presenter camera">
        <Toggle
          label="Show webcam PiP"
          checked={wc.enabled}
          onChange={(v) => updateWebcam({ enabled: v })}
          hint={project.assets.webcam && assetUrls.webcam
            ? 'Uses webcam.webm from the project bundle.'
            : 'No webcam.webm in this bundle — an original procedural presenter placeholder is rendered.'}
        />
      </Section>

      <div className="divider my-5" />

      <Section title="Placement & shape">
        <div>
          <div className="field-label mb-1.5">Corner anchor</div>
          <div className="grid grid-cols-4 gap-1.5">
            {([
              ['tl', 'Top L'], ['tr', 'Top R'], ['bl', 'Bot L'], ['br', 'Bot R'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => updateWebcam({ corner: id })}
                className={`h-[30px] rounded-[8px] border text-[11px] font-medium transition-colors ${
                  wc.corner === id
                    ? 'border-[#3B82F6]/60 bg-[#3B82F6]/15 text-blue-200'
                    : 'border-white/[0.07] bg-[#0F1116] text-slate-400 hover:text-slate-200'
                }`}
                aria-pressed={wc.corner === id}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="field-label mb-1.5">Shape</div>
          <Segmented<'circle' | 'rounded'>
            ariaLabel="Webcam shape"
            value={wc.shape}
            onChange={(shape) => updateWebcam({ shape })}
            options={[
              { value: 'circle', label: 'Circle' },
              { value: 'rounded', label: 'Rounded rect' },
            ]}
          />
        </div>
        <Slider
          label="PiP size"
          value={wc.size * 100}
          min={12} max={35} step={1}
          onChange={(v) => updateWebcam({ size: v / 100 }, 'webcam-size')}
          format={(v) => `${v.toFixed(0)}% of short edge`}
        />
        <Toggle
          label="Auto-shrink while zoomed"
          checked={wc.autoShrink}
          onChange={(v) => updateWebcam({ autoShrink: v })}
          hint="Eases the PiP down to 65% size when the camera zooms in."
        />
        <Toggle
          label="Mirror horizontally"
          checked={wc.mirrored}
          onChange={(v) => updateWebcam({ mirrored: v })}
          hint="Natural mirror view for talking-head recordings."
        />
      </Section>

      <div className="hint mt-4">
        Corner PiP uses a rounded-box SDF with drop shadow and a subtle inner glass border, composited after the cursor and before the keystroke HUD.
      </div>
    </>
  );
}

// ───────────────────────────── Keystrokes tab ─────────────────────────────

function KeystrokeTab() {
  const project = useEditorStore((s) => s.project)!;
  const updateKeystroke = useEditorStore((s) => s.updateKeystroke);
  const hud = project.keystrokeHud;
  const keyCount = useMemo(() => (project.telemetry || []).filter((e) => e.e === 'key' && e.combo).length, [project.telemetry]);

  return (
    <>
      <Section title="Keystroke HUD">
        <Toggle
          label="Show keystrokes"
          checked={hud.enabled}
          onChange={(v) => updateKeystroke({ enabled: v })}
          hint="Renders key telemetry events as floating keycap pills."
        />
        <Segmented<'bottom' | 'top'>
          ariaLabel="Keystroke HUD position"
          value={hud.position}
          onChange={(position) => updateKeystroke({ position })}
          options={[
            { value: 'bottom', label: 'Bottom of frame' },
            { value: 'top', label: 'Top of frame' },
          ]}
          disabled={!hud.enabled}
        />
        <Slider
          label="Display duration"
          value={hud.duration}
          min={0.5} max={5} step={0.1}
          disabled={!hud.enabled}
          onChange={(v) => updateKeystroke({ duration: v }, 'hud-duration')}
          format={(v) => `${v.toFixed(1)} s`}
          hint="Fade-in 140 ms, fade-out 240 ms, with a 10 px slide."
        />
      </Section>

      <div className="divider my-5" />

      <Section title="Detected key events">
        <div className="card px-3 py-3">
          <div className="flex items-baseline justify-between">
            <span className="text-[12px] text-slate-300">Key combos in telemetry</span>
            <span className="font-mono text-[13px] font-semibold text-slate-100 tnum">{keyCount}</span>
          </div>
          {keyCount > 0 ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {Array.from(new Set((project.telemetry || []).filter((e) => e.e === 'key' && e.combo).map((e) => e.combo as string))).slice(0, 12).map((combo) => (
                <span key={combo} className="chip h-[24px] px-2 font-mono text-[10.5px] text-slate-200">{combo}</span>
              ))}
            </div>
          ) : (
            <div className="hint mt-2">No key events yet. Record with the telemetry helper active to capture shortcuts like Ctrl + K.</div>
          )}
        </div>
      </Section>
    </>
  );
}
