import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { CrashProbe, ErrorBoundary } from './components/ErrorBoundary';
import { runSmokeFromQuery } from './engine/smoke';

const params = new URLSearchParams(window.location.search);
const smokeKind = params.get('smoke');
const captureTest = params.get('captureTest');
const rootEl = document.getElementById('root');
if (rootEl) {
  if (smokeKind || captureTest) {
    // Headless-ish verification harness: no editor UI, only the engine + IPC pipeline.
    rootEl.innerHTML = '<div style="height:100%;display:grid;place-items:center;color:#8b93a3;font:13px Inter,system-ui,sans-serif">CursorFlow smoke harness running…</div>';
    void runSmokeFromQuery(params).catch((err) => {
      console.error('[smoke] unhandled failure', err);
      void window.cursorflow.smokeComplete({ ok: false, kind: smokeKind === 'export' ? 'export' : 'capture', message: err instanceof Error ? err.message : String(err) });
    });
  } else {
    createRoot(rootEl).render(
      <StrictMode>
        <ErrorBoundary>
          <App />
          <CrashProbe />
        </ErrorBoundary>
      </StrictMode>,
    );
  }
}
