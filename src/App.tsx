import { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2 } from 'lucide-react';
import { TopBar } from './components/TopBar';
import { CanvasViewport } from './components/CanvasViewport';
import { InspectorPanel } from './components/InspectorPanel';
import { TimelinePanel } from './components/TimelinePanel';
import { RecorderBar } from './components/RecorderBar';
import { ExportModal } from './components/ExportModal';
import { ShortcutsOverlay } from './components/ShortcutsOverlay';
import { useEditorStore, projectDuration } from './store/useEditorStore';
import { useRecorderStore } from './store/useRecorderStore';
import { useUiStore } from './store/useUiStore';

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== 'function') return false;
  if (el.isContentEditable) return true;
  return Boolean(el.closest('input, textarea, select, [contenteditable="true"]'));
}

export default function App() {
  const project = useEditorStore((s) => s.project);
  const toast = useEditorStore((s) => s.toast);
  const busy = useEditorStore((s) => s.busy);
  const exportModalOpen = useEditorStore((s) => s.exportModalOpen);
  const setAppInfo = useEditorStore((s) => s.setAppInfo);
  const showToast = useEditorStore((s) => s.showToast);

  // Bootstrap: app info (encoder probe cache, platform paths) + global recorder shortcut bridge.
  useEffect(() => {
    let cancelled = false;
    void window.cursorflow.appInfo().then((info) => {
      if (!cancelled) setAppInfo(info);
    }).catch((err) => {
      if (!cancelled) showToast('error', `Could not read app info: ${err instanceof Error ? err.message : String(err)}`);
    });
    const off = window.cursorflow.onRecorderToggle(() => {
      useRecorderStore.getState().handleGlobalToggle();
    });
    return () => { cancelled = true; off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Global keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (isEditableTarget(e.target)) return;
      const key = e.key;
      const mod = e.ctrlKey || e.metaKey;
      const st = useEditorStore.getState();
      const recorder = useRecorderStore.getState();
      const ui = useUiStore.getState();

      if (key === 'Escape') {
        if (st.exportModalOpen || ui.shortcutsOpen) return; // overlays handle their own Escape
        if (recorder.countdownLeft !== null) return; // RecorderBar handles
        if (recorder.panelOpen) { recorder.closePanel(); return; }
        if (recorder.capture.status === 'recording') return;
        if (st.selectedZoomId) { st.selectZoom(null); return; }
        if (st.project && !st.isPlaying) {
          // Escape while playing pauses playback; otherwise it's a no-op.
          return;
        }
        return;
      }

      if (st.exportModalOpen || ui.shortcutsOpen) return;

      if (mod && !e.altKey && key.toLowerCase() === 's') {
        if (st.project) { e.preventDefault(); void st.saveProject(); }
        return;
      }
      if (mod && key.toLowerCase() === 'e') {
        if (st.project) { e.preventDefault(); st.setExportModalOpen(true); }
        return;
      }
      if (key === 'F1' || (key === '?' && !mod)) {
        e.preventDefault();
        ui.toggleShortcuts();
        return;
      }

      // Recorder panel / active recording swallow editing shortcuts.
      if (recorder.panelOpen || recorder.countdownLeft !== null || recorder.capture.status !== 'idle') return;

      if (mod && !e.altKey) {
        const lower = key.toLowerCase();
        if (lower === 'z' && e.shiftKey) { if (st.project) { e.preventDefault(); st.redo(); } return; }
        if (lower === 'z') { if (st.project) { e.preventDefault(); st.undo(); } return; }
        if (lower === 'y') { if (st.project) { e.preventDefault(); st.redo(); } return; }
        return;
      }
      if (e.altKey) return;
      if (!st.project) return;

      if (key === ' ') {
        const el = e.target as HTMLElement | null;
        if (el && typeof el.closest === 'function' && el.closest('button, a, [role="button"], [role="radio"], [role="switch"]')) return;
        e.preventDefault();
        st.togglePlay();
        return;
      }
      if (key === 'ArrowLeft') { e.preventDefault(); st.setPlaying(false); st.stepFrame(-1); return; }
      if (key === 'ArrowRight') { e.preventDefault(); st.setPlaying(false); st.stepFrame(1); return; }
      if (key === 'Home') { e.preventDefault(); st.setPlaying(false); st.setCurrentTime(0); return; }
      if (key === 'End') { e.preventDefault(); st.setPlaying(false); st.setCurrentTime(projectDuration(st.project)); return; }
      if (key === 's' || key === 'S') {
        e.preventDefault();
        if (st.splitClipAtPlayhead()) st.showToast('info', 'Clip split at playhead');
        return;
      }
      if (key === 'z' || key === 'Z') {
        e.preventDefault();
        const id = st.addZoomAtPlayhead();
        if (id) st.showToast('info', 'Zoom block added at playhead');
        return;
      }
      if (key === 'Delete' || key === 'Backspace') {
        if (st.selectedZoomId || st.selectedClipId) { e.preventDefault(); st.deleteSelection(); }
        return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="h-full w-full flex flex-col bg-[#0B0C0F] text-slate-200 overflow-hidden">
      <TopBar />
      <div className="flex-1 min-h-0 flex">
        <CanvasViewport />
        <InspectorPanel />
      </div>
      <TimelinePanel />
      <RecorderBar />
      {exportModalOpen ? <ExportModal /> : null}
      <ShortcutsOverlay />

      {/* Busy pill */}
      {busy ? (
        <div data-testid="busy-pill" className="pointer-events-none fixed top-[54px] left-1/2 -translate-x-1/2 z-[45]">
          <div className="flex items-center gap-2 h-[32px] pl-2.5 pr-3.5 rounded-full bg-[#0B0C0F]/92 backdrop-blur border border-white/[0.1] shadow-pop text-[12px] font-medium text-slate-200">
            <Loader2 size={14} className="anim-spin text-[#F59E0B]" />
            {busy}
          </div>
        </div>
      ) : null}

      {/* Toast */}
      {toast ? (
        <div
          key={toast.id}
          className={`pointer-events-none fixed ${project ? 'bottom-[310px]' : 'bottom-6'} left-1/2 -translate-x-1/2 z-[66] max-w-[min(620px,calc(100vw-32px))] anim-pop`}
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-2.5 h-[40px] px-3.5 rounded-[11px] bg-[#181B22]/96 backdrop-blur border border-white/[0.1] shadow-pop">
            {toast.kind === 'success' ? <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />
              : toast.kind === 'error' ? <AlertTriangle size={15} className="text-red-400 shrink-0" />
                : <Info size={15} className="text-[#60A5FA] shrink-0" />}
            <span className="text-[12.5px] text-slate-200 truncate" title={toast.message}>{toast.message}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
