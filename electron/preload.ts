import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppInfo, ConfigureCaptureRequest, CursorFlowAPI, EncoderStatus, ExportOutcome, ExportProgress, ExportStartRequest,
  ExportStartResult, PreparedVideoSource, ProjectBundle, SaveDialogOptions, SourceInfo, TelemetryLineEvent, TelemetryStartRequest,
  WcBeginResult, WcFinishRequest, WcProgressRequest, WcWriteRequest,
} from '../src/shared/ipc';

/** Structural subset of the transferred Chromium MessagePort used for export backpressure. */
interface ExportPort {
  onmessage: ((ev: { data: unknown }) => void) | null;
  postMessage(message: unknown, transfer?: unknown[]): void;
  start(): void;
  close(): void;
}

let exportPort: ExportPort | null = null;
let portWaiter: ((p: ExportPort) => void) | null = null;
let seqCounter = 0;
const pending = new Map<number, { resolve: () => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();

function rejectAllPending(message: string): void {
  for (const [seq, p] of pending) {
    clearTimeout(p.timer);
    p.reject(new Error(message));
    pending.delete(seq);
  }
}

ipcRenderer.on('export:port', (event) => {
  const port = (event.ports && event.ports[0]) as unknown as ExportPort | undefined;
  if (!port) return;
  try { exportPort?.close(); } catch { /* ignore */ }
  exportPort = port;
  port.onmessage = (ev: { data: unknown }) => {
    const msg = (ev && ev.data) as { type?: string; seq?: number; message?: string };
    if (msg.type === 'ack' && typeof msg.seq === 'number') {
      const p = pending.get(msg.seq);
      if (p) { clearTimeout(p.timer); pending.delete(msg.seq); p.resolve(); }
    } else if (msg.type === 'error') {
      if (msg.seq === -1) rejectAllPending(msg.message || 'Export cancelled');
      else if (typeof msg.seq === 'number') {
        const p = pending.get(msg.seq);
        if (p) { clearTimeout(p.timer); pending.delete(msg.seq); p.reject(new Error(msg.message || 'Export write failed')); }
      }
    }
  };
  port.start();
  if (portWaiter) { const w = portWaiter; portWaiter = null; w(port); }
});

function waitForExportPort(timeoutMs = 2500): Promise<ExportPort> {
  if (exportPort) return Promise.resolve(exportPort);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { portWaiter = null; reject(new Error('Export port timeout')); }, timeoutMs);
    portWaiter = (p) => { clearTimeout(timer); resolve(p); };
  });
}

const api: CursorFlowAPI = {
  appInfo: () => ipcRenderer.invoke('app:info') as Promise<AppInfo>,
  listSources: (types) => ipcRenderer.invoke('capture:listSources', types) as Promise<SourceInfo[]>,
  configureCapture: (req: ConfigureCaptureRequest) => ipcRenderer.invoke('capture:configure', req),
  telemetryStart: (req: TelemetryStartRequest) => ipcRenderer.invoke('telemetry:start', req),
  telemetryMarkMediaStart: () => ipcRenderer.invoke('telemetry:markMediaStart'),
  telemetryStop: () => ipcRenderer.invoke('telemetry:stop'),
  onTelemetryEvents: (cb: (events: TelemetryLineEvent[]) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, events: TelemetryLineEvent[]) => cb(events);
    ipcRenderer.on('telemetry:event', handler);
    return () => ipcRenderer.removeListener('telemetry:event', handler);
  },
  onRecorderToggle: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('recorder:toggle', handler);
    return () => ipcRenderer.removeListener('recorder:toggle', handler);
  },
  projectCreate: (opts) => ipcRenderer.invoke('project:create', opts),
  projectLoad: (dir: string) => ipcRenderer.invoke('project:load', dir) as Promise<ProjectBundle>,
  projectOpenDialog: () => ipcRenderer.invoke('project:openDialog') as Promise<ProjectBundle | null>,
  projectSave: (req) => ipcRenderer.invoke('project:save', req),
  projectSaveAs: (opts) => ipcRenderer.invoke('project:saveAs', opts) as Promise<ProjectBundle | null>,
  projectWriteAsset: (req) => ipcRenderer.invoke('project:writeAsset', req),
  projectReadAsset: (req) => ipcRenderer.invoke('project:readAsset', req),
  projectImportFile: (opts) => ipcRenderer.invoke('project:importFile', opts),
  demoDir: () => ipcRenderer.invoke('demo:dir'),
  exportDir: () => ipcRenderer.invoke('export:dir'),
  saveDialog: (opts: SaveDialogOptions) => ipcRenderer.invoke('dialog:saveFile', opts),
  probeEncoder: (force?: boolean) => ipcRenderer.invoke('encoder:probe', force) as Promise<EncoderStatus>,
  exportStart: async (req: ExportStartRequest): Promise<ExportStartResult> => {
    rejectAllPending('Export restarted');
    try { exportPort?.close(); } catch { /* ignore */ }
    exportPort = null;
    const res = await ipcRenderer.invoke('export:start', req) as ExportStartResult;
    await waitForExportPort();
    return res;
  },
  exportFrame: async (frame: ArrayBuffer): Promise<void> => {
    const port = await waitForExportPort();
    const seq = ++seqCounter;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(seq); reject(new Error('Timed out waiting for encoder backpressure ack')); }, 60000);
      pending.set(seq, { resolve, reject, timer });
      try {
        // NOTE: Electron 37 drops the entire message if a renderer→main MessagePort frame is
        // listed in the transfer list, so the ArrayBuffer is sent as a structured clone instead.
        port.postMessage({ type: 'frame', seq, data: frame });
      } catch (err) {
        clearTimeout(timer); pending.delete(seq); reject(err as Error);
      }
    });
  },
  exportEnd: () => ipcRenderer.invoke('export:end') as Promise<ExportOutcome>,
  exportCancel: async () => {
    rejectAllPending('Export cancelled');
    await ipcRenderer.invoke('export:cancel');
  },
  prepareVideoSource: (path: string) => ipcRenderer.invoke('export:prepareSource', path) as Promise<PreparedVideoSource>,
  releaseTempFile: (path: string) => ipcRenderer.invoke('export:releaseTemp', path) as Promise<void>,
  exportWcBegin: (outputPath: string) => ipcRenderer.invoke('export:wcBegin', outputPath) as Promise<WcBeginResult>,
  exportWcWrite: (req: WcWriteRequest) => ipcRenderer.invoke('export:wcWrite', req) as Promise<void>,
  exportWcReportProgress: (req: WcProgressRequest) => { ipcRenderer.send('export:wcProgress', req); },
  exportWcFinish: (req: WcFinishRequest) => ipcRenderer.invoke('export:wcFinish', req) as Promise<ExportOutcome>,
  exportWcAbort: (jobId: string) => ipcRenderer.invoke('export:wcAbort', jobId) as Promise<void>,
  onExportProgress: (cb: (p: ExportProgress) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, p: ExportProgress) => cb(p);
    ipcRenderer.on('export:progress', handler);
    return () => ipcRenderer.removeListener('export:progress', handler);
  },
  reveal: (path: string) => ipcRenderer.invoke('shell:reveal', path),
  openPath: (path: string) => ipcRenderer.invoke('shell:open', path),
  smokeComplete: (result) => ipcRenderer.invoke('smoke:complete', result),
};

contextBridge.exposeInMainWorld('cursorflow', api);
