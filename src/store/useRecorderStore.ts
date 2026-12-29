import { create } from 'zustand';
import type { SourceInfo } from '../shared/ipc';
import { getCaptureStatus, startCapture, stopCapture, type CaptureStatus } from '../engine/capture';
import { useEditorStore } from './useEditorStore';

export type CaptureTab = 'screen' | 'window';

export interface RecorderState {
  panelOpen: boolean;
  tab: CaptureTab;
  sources: SourceInfo[];
  loadingSources: boolean;
  selectedSourceId: string | null;
  name: string;
  fps: 30 | 60;
  countdown: 0 | 3 | 5;
  countdownLeft: number | null;
  mic: boolean;
  systemAudio: boolean;
  webcam: boolean;
  capture: CaptureStatus;
  openPanel(): void;
  closePanel(): void;
  loadSources(tab?: CaptureTab): Promise<void>;
  setTab(tab: CaptureTab): Promise<void>;
  setSelectedSource(id: string): void;
  updateOptions(patch: Partial<Pick<RecorderState, 'name' | 'fps' | 'countdown' | 'mic' | 'systemAudio' | 'webcam'>>): void;
  requestStart(): void;
  cancelCountdown(): void;
  beginCapture(): Promise<boolean>;
  stop(): Promise<void>;
  handleGlobalToggle(): void;
}

let countdownTimer: ReturnType<typeof setInterval> | null = null;

function clearCountdownTimer(): void {
  if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
}

export const useRecorderStore = create<RecorderState>((set, get) => ({
  panelOpen: false,
  tab: 'screen',
  sources: [],
  loadingSources: false,
  selectedSourceId: null,
  name: 'Recording',
  fps: 60,
  countdown: 3,
  countdownLeft: null,
  mic: true,
  systemAudio: true,
  webcam: false,
  capture: getCaptureStatus(),

  openPanel: () => {
    set({ panelOpen: true });
    void get().loadSources(get().tab);
  },

  closePanel: () => {
    if (get().countdownLeft !== null) get().cancelCountdown();
    set({ panelOpen: false });
  },

  loadSources: async (tab) => {
    const which = tab || get().tab;
    set({ loadingSources: true });
    try {
      const sources = await window.cursorflow.listSources([which]);
      const current = get().selectedSourceId;
      const stillThere = sources.some((s) => s.id === current);
      set({
        sources, loadingSources: false,
        selectedSourceId: stillThere ? current : (sources[0]?.id ?? null),
      });
    } catch (err) {
      set({ loadingSources: false });
      useEditorStore.getState().showToast('error', `Could not list capture sources: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  setTab: async (tab) => {
    set({ tab, sources: [], selectedSourceId: null });
    await get().loadSources(tab);
  },

  setSelectedSource: (id) => set({ selectedSourceId: id }),

  updateOptions: (patch) => set({ ...patch }),

  requestStart: () => {
    const s = get();
    if (s.capture.status === 'recording' || s.capture.status === 'starting' || s.capture.status === 'stopping') return;
    if (s.countdownLeft !== null) return;
    if (!s.selectedSourceId) {
      useEditorStore.getState().showToast('error', 'Pick a display or window to record first');
      return;
    }
    if (s.countdown <= 0) { void get().beginCapture(); return; }
    set({ countdownLeft: s.countdown });
    clearCountdownTimer();
    countdownTimer = setInterval(() => {
      const cur = get().countdownLeft;
      if (cur === null) { clearCountdownTimer(); return; }
      if (cur <= 1) {
        clearCountdownTimer();
        set({ countdownLeft: 0 });
        void get().beginCapture();
      } else {
        set({ countdownLeft: cur - 1 });
      }
    }, 1000);
  },

  cancelCountdown: () => {
    clearCountdownTimer();
    set({ countdownLeft: null });
  },

  beginCapture: async () => {
    const s = get();
    const source = s.sources.find((x) => x.id === s.selectedSourceId);
    if (!source) {
      useEditorStore.getState().showToast('error', 'Pick a display or window to record first');
      set({ countdownLeft: null });
      return false;
    }
    const started = await startCapture({
      sourceId: source.id, displayId: source.displayId, name: s.name.trim() || 'Recording',
      fps: s.fps, systemAudio: s.systemAudio, mic: s.mic, webcam: s.webcam,
    }, {
      onStatus: (status) => set({ capture: status }),
      onDone: (bundle) => {
        set({ panelOpen: false, countdownLeft: null, capture: getCaptureStatus() });
        const editor = useEditorStore.getState();
        void editor.applyBundle(bundle).then(() => {
          useEditorStore.getState().showToast('success', `Recording saved and opened · ${bundle.dir}`);
        });
      },
      onError: (message) => {
        set({ capture: getCaptureStatus() });
        useEditorStore.getState().showToast('error', `Recording failed: ${message}`);
      },
    });
    if (!started) set({ countdownLeft: null, capture: getCaptureStatus() });
    else set({ countdownLeft: null, capture: getCaptureStatus() });
    return started;
  },

  stop: async () => {
    const before = get().capture.status;
    if (before !== 'recording' && before !== 'starting') return;
    set({ capture: { ...get().capture, status: 'stopping' } });
    await stopCapture();
    set({ capture: getCaptureStatus() });
  },

  handleGlobalToggle: () => {
    const s = get();
    if (s.capture.status === 'recording') { void s.stop(); return; }
    if (s.capture.status === 'starting' || s.capture.status === 'stopping') return;
    if (s.countdownLeft !== null) { s.cancelCountdown(); return; }
    if (!s.panelOpen) { s.openPanel(); return; }
    s.requestStart();
  },
}));
