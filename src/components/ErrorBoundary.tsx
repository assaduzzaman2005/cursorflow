import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

const CRASH_FLAG = 'cursorflow.test.crashOnce';

/**
 * Fault-injection probe used by the automated resilience tests (`npm run test:faults`).
 * It is inert during normal use: it only throws when a test arms sessionStorage and dispatches
 * the `cursorflow:test-crash` window event, so the ErrorBoundary recovery path runs in the real app.
 */
export function CrashProbe() {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const onPoke = () => {
      try {
        if (sessionStorage.getItem(CRASH_FLAG) !== '1') return;
        sessionStorage.removeItem(CRASH_FLAG);
      } catch {
        return;
      }
      setArmed(true);
    };
    window.addEventListener('cursorflow:test-crash', onPoke);
    return () => window.removeEventListener('cursorflow:test-crash', onPoke);
  }, []);
  if (armed) throw new Error('Injected renderer fault (fault-injection test)');
  return null;
}

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** Catches render/lifecycle crashes and offers an in-place retry or a full editor reload. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[error-boundary] renderer crash captured:', error.message, info.componentStack || '');
  }

  private retry = () => {
    try { sessionStorage.removeItem(CRASH_FLAG); } catch { /* ignore */ }
    this.setState({ error: null });
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div data-testid="error-boundary" role="alert" className="h-full w-full flex items-center justify-center bg-[#0B0C0F] text-slate-200 p-6">
        <div className="w-full max-w-[480px] rounded-[16px] border border-white/[0.08] bg-[#13151A] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.6)]">
          <div className="flex items-center gap-3">
            <div className="w-[38px] h-[38px] rounded-[11px] bg-red-500/12 border border-red-500/30 grid place-items-center shrink-0">
              <AlertTriangle size={18} className="text-red-300" />
            </div>
            <div className="min-w-0">
              <h1 className="text-[16px] font-semibold text-slate-100 leading-tight">The editor hit an unexpected error</h1>
              <p className="mt-0.5 text-[12px] text-slate-400">Your project files on disk are untouched. Try again, or reload the editor.</p>
            </div>
          </div>
          <pre className="mt-4 max-h-[120px] overflow-auto rounded-[9px] border border-white/[0.06] bg-[#0D0F14] p-3 font-mono text-[10.5px] text-red-200/85 whitespace-pre-wrap break-words select-text">{this.state.error.message}</pre>
          <div className="mt-5 flex items-center justify-end gap-2">
            <button type="button" className="btn h-[34px] px-3.5 gap-1.5" onClick={() => window.location.reload()}>
              <RotateCcw size={14} /> Reload editor
            </button>
            <button type="button" className="btn btn-primary h-[34px] px-4" onClick={this.retry}>Try again</button>
          </div>
        </div>
      </div>
    );
  }
}
