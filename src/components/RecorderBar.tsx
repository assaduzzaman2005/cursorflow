import { useEffect } from 'react';
import {
  AlertTriangle, AppWindow, Circle, Loader2, Mic, Monitor, RefreshCw, Square, Video, Volume2, X,
} from 'lucide-react';
import { useRecorderStore, type CaptureTab } from '../store/useRecorderStore';
import { useEditorStore } from '../store/useEditorStore';
import { Segmented, Toggle } from './ui';

function formatElapsed(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const rem = s - m * 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(m).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
}

/** Floating recorder configuration panel + countdown overlay + compact recording pill. */
export function RecorderBar() {
  const panelOpen = useRecorderStore((s) => s.panelOpen);
  const capture = useRecorderStore((s) => s.capture);
  const countdownLeft = useRecorderStore((s) => s.countdownLeft);
  const closePanel = useRecorderStore((s) => s.closePanel);
  const cancelCountdown = useRecorderStore((s) => s.cancelCountdown);
  const stop = useRecorderStore((s) => s.stop);

  // Escape closes the panel / cancels the countdown.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const st = useRecorderStore.getState();
      if (st.countdownLeft !== null) { st.cancelCountdown(); e.stopPropagation(); return; }
      if (st.panelOpen && st.capture.status !== 'recording' && st.capture.status !== 'starting') { st.closePanel(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const active = capture.status === 'recording' || capture.status === 'starting' || capture.status === 'stopping';

  return (
    <>
      {panelOpen ? <RecorderPanel /> : null}
      {countdownLeft !== null ? (
        <div
          className="fixed inset-0 z-[70] bg-[#07080B]/82 backdrop-blur-[3px] grid place-items-center anim-fade"
          role="dialog"
          aria-label="Recording countdown"
        >
          <div className="text-center">
            <div className="text-[12px] font-semibold uppercase tracking-[0.22em] text-slate-400">Recording starts in</div>
            <div className="mt-4 font-mono tnum text-[132px] leading-none font-semibold text-white tabular-nums drop-shadow-[0_10px_40px_rgba(0,0,0,0.6)]">
              {countdownLeft > 0 ? countdownLeft : (
                <span className="inline-flex items-center gap-4 text-[28px] tracking-normal">
                  <Loader2 size={26} className="anim-spin text-[#F59E0B]" />
                  Starting capture…
                </span>
              )}
            </div>
            <div className="mt-6 text-[12.5px] text-slate-400">Switch to the window or app you want to record.</div>
            <button
              type="button"
              className="btn mt-6 h-[32px] px-4"
              onClick={() => { cancelCountdown(); closePanel(); }}
            >
              Cancel
            </button>
            <div className="mt-3 text-[10.5px] text-slate-600">Press Esc to cancel</div>
          </div>
        </div>
      ) : null}
      {active ? (
        <div className="pointer-events-none fixed top-[52px] left-1/2 -translate-x-1/2 z-40 anim-pop">
          <div className="pointer-events-auto flex items-center gap-2.5 h-[38px] pl-3 pr-1.5 rounded-full bg-[#0B0C0F]/92 backdrop-blur border border-white/[0.1] shadow-pop">
            <span className={`w-[8px] h-[8px] rounded-full bg-[#EF4444] ${capture.status === 'recording' ? 'rec-dot' : 'opacity-50'}`} />
            <span className="font-mono text-[12.5px] font-semibold text-slate-100 tnum">{formatElapsed(capture.elapsed)}</span>
            <span className="text-[10.5px] text-slate-500">·</span>
            <span className="font-mono text-[10.5px] text-slate-400 tnum" title="Telemetry events captured">{capture.telemetryEvents} ev</span>
            <div className="flex items-center gap-1 ml-0.5">
              {capture.system ? <span className="chip chip-blue h-[20px] px-1.5 gap-1 text-[9.5px]"><Volume2 size={10} /> System</span> : null}
              {capture.mic ? <span className="chip chip-green h-[20px] px-1.5 gap-1 text-[9.5px]"><Mic size={10} /> Mic</span> : null}
              {capture.webcam ? <span className="chip h-[20px] px-1.5 gap-1 text-[9.5px]"><Video size={10} /> Cam</span> : null}
            </div>
            <button
              type="button"
              className="btn btn-danger h-[28px] px-2.5 rounded-full gap-1.5 ml-1"
              disabled={capture.status === 'stopping' || capture.status === 'starting'}
              onClick={() => { void stop(); }}
              title="Stop recording and open in editor (Ctrl+Shift+R)"
            >
              {capture.status === 'stopping' || capture.status === 'starting'
                ? <Loader2 size={12} className="anim-spin" />
                : <Square size={10} className="fill-current" />}
              <span>{capture.status === 'stopping' ? 'Saving…' : 'Stop'}</span>
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}

function RecorderPanel() {
  const s = useRecorderStore();
  const appInfo = useEditorStore((x) => x.appInfo);
  const isLinux = appInfo?.platform === 'linux';
  const isWin = !isLinux;

  // Linux has no Electron loopback audio support; keep the toggle honest.
  useEffect(() => {
    if (isLinux && s.systemAudio) s.updateOptions({ systemAudio: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLinux, s.systemAudio]);

  const recording = s.capture.status === 'recording';
  const starting = s.capture.status === 'starting';
  const stopping = s.capture.status === 'stopping';
  const busy = starting || stopping || recording;

  return (
    <aside
      className="absolute top-[52px] right-3 z-40 w-[396px] max-w-[calc(100vw-24px)] card bg-[#13151A] shadow-panel border-white/[0.1] rounded-[14px] anim-pop overflow-hidden"
      role="dialog"
      aria-label="Recorder"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 h-[46px] border-b border-white/[0.06] bg-[#101217]">
        <div className="flex items-center gap-2">
          <span className={`w-[9px] h-[9px] rounded-full bg-[#EF4444] ${recording ? 'rec-dot' : ''}`} />
          <span className="text-[13px] font-semibold text-slate-100">Recorder</span>
          <span className="chip h-[20px] px-2 text-[10px]">Local · cursor-free capture</span>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          aria-label="Close recorder"
          title="Close (Esc)"
          onClick={() => s.closePanel()}
        >
          <X size={15} />
        </button>
      </div>

      <div className="max-h-[calc(100vh-190px)] overflow-y-auto px-4 py-4 space-y-4">
        {/* Source picker */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="field-label">Capture source</span>
            <button
              type="button"
              className="btn btn-ghost btn-sm h-[24px] px-2 text-[11px] gap-1"
              disabled={s.loadingSources || busy}
              onClick={() => { void s.loadSources(); }}
              title="Refresh sources"
            >
              <RefreshCw size={11} className={s.loadingSources ? 'anim-spin' : ''} />
              Refresh
            </button>
          </div>
          <Segmented<CaptureTab>
            ariaLabel="Source type"
            value={s.tab}
            disabled={busy}
            onChange={(tab) => { void s.setTab(tab); }}
            options={[
              { value: 'screen', label: 'Display' },
              { value: 'window', label: 'Window' },
            ]}
          />
          <div className="mt-2.5 grid grid-cols-2 gap-2 max-h-[206px] overflow-y-auto pr-1">
            {s.loadingSources ? (
              Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="rounded-[9px] border border-white/[0.06] bg-[#0F1116] p-1.5 animate-pulse">
                  <div className="aspect-video rounded-[5px] bg-white/[0.045]" />
                  <div className="mt-1.5 h-[9px] w-2/3 rounded bg-white/[0.06]" />
                </div>
              ))
            ) : s.sources.length === 0 ? (
              <div className="col-span-2 rounded-[9px] border border-dashed border-white/[0.1] px-3 py-6 text-center text-[11.5px] text-slate-500">
                {s.tab === 'screen' ? 'No displays were found.' : 'No recordable windows were found. Open an app and refresh.'}
              </div>
            ) : (
              s.sources.map((src) => {
                const selected = s.selectedSourceId === src.id;
                return (
                  <button
                    key={src.id}
                    type="button"
                    disabled={busy}
                    onClick={() => s.setSelectedSource(src.id)}
                    onDoubleClick={() => { if (!busy) s.requestStart(); }}
                    className={`group text-left rounded-[9px] p-1.5 border transition-all ${
                      selected
                        ? 'border-[#3B82F6] bg-[#3B82F6]/10 shadow-[0_0_0_1px_rgba(59,130,246,0.35)]'
                        : 'border-white/[0.07] bg-[#0F1116] hover:border-white/[0.18]'
                    } ${busy ? 'opacity-60' : ''}`}
                    aria-pressed={selected}
                    title={`${src.name} — ${src.kind === 'screen' ? 'display' : 'window'}`}
                  >
                    <div className="relative aspect-video rounded-[5px] overflow-hidden bg-[#08090C] flex items-center justify-center">
                      {src.thumbnailDataUrl ? (
                        <img src={src.thumbnailDataUrl} alt="" className="w-full h-full object-cover" draggable={false} />
                      ) : src.kind === 'screen' ? (
                        <Monitor size={22} className="text-slate-600" />
                      ) : (
                        <AppWindow size={22} className="text-slate-600" />
                      )}
                      {src.appIconDataUrl ? (
                        <img
                          src={src.appIconDataUrl}
                          alt=""
                          draggable={false}
                          className="absolute bottom-1 left-1 w-[19px] h-[19px] rounded-[5px] bg-black/70 p-[2px] shadow-[0_2px_6px_rgba(0,0,0,0.5),0_0_0_1px_rgba(255,255,255,0.12)]"
                        />
                      ) : null}
                      {selected ? (
                        <span className="absolute top-1 right-1 w-[16px] h-[16px] rounded-full bg-[#3B82F6] grid place-items-center text-white text-[10px] font-bold shadow">✓</span>
                      ) : null}
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5 min-w-0">
                      {src.kind === 'screen' ? <Monitor size={11} className="text-slate-500 shrink-0" /> : <AppWindow size={11} className="text-slate-500 shrink-0" />}
                      <span className="text-[11px] font-medium text-slate-300 truncate">{src.name}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="divider" />

        {/* Name + frame rate + countdown */}
        <div className="space-y-3">
          <label className="block">
            <span className="field-label block mb-1">Project name</span>
            <input
              className="input"
              value={s.name}
              disabled={busy}
              spellCheck={false}
              maxLength={80}
              placeholder="Recording"
              onChange={(e) => s.updateOptions({ name: e.target.value })}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="field-label mb-1">Frame rate</div>
              <Segmented<30 | 60>
                ariaLabel="Capture frame rate"
                value={s.fps}
                disabled={busy}
                onChange={(fps) => s.updateOptions({ fps })}
                options={[{ value: 30, label: '30 fps' }, { value: 60, label: '60 fps' }]}
              />
            </div>
            <div>
              <div className="field-label mb-1">Countdown</div>
              <Segmented<0 | 3 | 5>
                ariaLabel="Recording countdown"
                value={s.countdown}
                disabled={busy}
                onChange={(countdown) => s.updateOptions({ countdown })}
                options={[{ value: 0, label: 'Off' }, { value: 3, label: '3 s' }, { value: 5, label: '5 s' }]}
              />
            </div>
          </div>
        </div>

        {/* Audio & camera options */}
        <div className="card px-3 py-3 space-y-3">
          <Toggle
            label={<span className="flex items-center gap-1.5"><Volume2 size={13} className="text-[#60A5FA]" /> System audio</span>}
            checked={s.systemAudio && isWin}
            disabled={busy || !isWin}
            onChange={(v) => s.updateOptions({ systemAudio: v })}
            hint={isWin
              ? 'Captures loopback audio via WASAPI into a separate system.wav (48 kHz PCM).'
              : 'System loopback capture is Windows-only. Microphone capture still works on Linux.'}
          />
          <Toggle
            label={<span className="flex items-center gap-1.5"><Mic size={13} className="text-emerald-400" /> Microphone</span>}
            checked={s.mic}
            disabled={busy}
            onChange={(v) => s.updateOptions({ mic: v })}
            hint="Separate mic.wav with optional noise gate; mixed at export."
          />
          <Toggle
            label={<span className="flex items-center gap-1.5"><Video size={13} className="text-amber-400" /> Webcam picture-in-picture</span>}
            checked={s.webcam}
            disabled={busy}
            onChange={(v) => s.updateOptions({ webcam: v })}
            hint="Records webcam.webm at 640×480. Auto-shrinks to 65% while zoomed."
          />
        </div>

        {s.capture.error ? (
          <div className="flex items-start gap-2 rounded-[9px] border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-[11.5px] leading-relaxed text-red-200">
            <AlertTriangle size={14} className="shrink-0 mt-[1px] text-red-300" />
            <div className="min-w-0 break-words">
              <div className="font-semibold text-red-100">Capture failed</div>
              <div className="mt-0.5 opacity-90">{s.capture.error}</div>
            </div>
          </div>
        ) : null}

        {recording ? (
          <div className="flex items-start gap-2 rounded-[9px] border border-emerald-500/25 bg-emerald-500/[0.07] px-3 py-2.5 text-[11.5px] leading-relaxed text-emerald-100/90">
            <span className="w-[7px] h-[7px] mt-[5px] rounded-full bg-[#EF4444] rec-dot shrink-0" />
            <div>
              Recording in progress — switch to your app and perform your flow. Clicks, cursor shapes, keys and wheel are captured by the telemetry helper.
            </div>
          </div>
        ) : null}
      </div>

      {/* Footer */}
      <div className="flex items-center gap-2 px-4 h-[58px] border-t border-white/[0.06] bg-[#101217]">
        {recording || stopping || starting ? (
          <>
            <div className="font-mono text-[13px] font-semibold text-slate-100 tnum">{formatElapsed(s.capture.elapsed)}</div>
            <div className="text-[10.5px] text-slate-500 flex items-center gap-1">
              <span className="w-[6px] h-[6px] rounded-full bg-[#EF4444] rec-dot" />
              REC
            </div>
            <div className="flex-1" />
            <button
              type="button"
              className="btn btn-danger h-[34px] px-4"
              disabled={stopping || starting}
              onClick={() => { void s.stop(); }}
            >
              {stopping || starting ? <Loader2 size={13} className="anim-spin" /> : <Square size={11} className="fill-current" />}
              {stopping ? 'Saving…' : starting ? 'Starting…' : 'Stop recording'}
            </button>
          </>
        ) : (
          <>
            <div className="text-[11px] text-slate-500 min-w-0 truncate">
              {s.selectedSourceId ? `Target: ${s.sources.find((x) => x.id === s.selectedSourceId)?.name || s.selectedSourceId}` : 'Select a source above'}
            </div>
            <div className="flex-1" />
            <button type="button" className="btn h-[32px]" onClick={() => s.closePanel()}>Cancel</button>
            <button
              type="button"
              className="btn btn-record h-[34px] px-4"
              disabled={!s.selectedSourceId || s.loadingSources}
              onClick={() => s.requestStart()}
              title="Start recording (double-click a source to start immediately)"
            >
              {s.capture.status === 'starting' ? <Loader2 size={13} className="anim-spin" /> : <Circle size={11} className="fill-current" />}
              Start recording
            </button>
          </>
        )}
      </div>
    </aside>
  );
}
