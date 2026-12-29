import { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';
import { useUiStore } from '../store/useUiStore';

interface ShortcutRow { keys: string[]; label: string; }
interface ShortcutGroup { title: string; rows: ShortcutRow[]; }

const GROUPS: ShortcutGroup[] = [
  {
    title: 'Playback',
    rows: [
      { keys: ['Space'], label: 'Play / pause preview' },
      { keys: ['←', '→'], label: 'Step one frame backward / forward' },
      { keys: ['Home', 'End'], label: 'Jump to start / end' },
      { keys: ['Ctrl', 'Shift', 'R'], label: 'Start or stop recording from anywhere' },
    ],
  },
  {
    title: 'Editing',
    rows: [
      { keys: ['S'], label: 'Split selected clip at the playhead' },
      { keys: ['Z'], label: 'Add a 2 s zoom block at the playhead' },
      { keys: ['Delete'], label: 'Remove selected zoom block or ripple-delete clip' },
      { keys: ['Ctrl', 'Z'], label: 'Undo' },
      { keys: ['Ctrl', 'Shift', 'Z'], label: 'Redo' },
      { keys: ['Ctrl', 'S'], label: 'Save project' },
    ],
  },
  {
    title: 'Timeline & preview',
    rows: [
      { keys: ['Ctrl', 'Wheel'], label: 'Zoom timeline around the pointer' },
      { keys: ['Wheel'], label: 'Scroll timeline horizontally' },
      { keys: ['Double-click'], label: 'Add a zoom block on empty zoom lane' },
      { keys: ['Click'], label: 'Scrub ruler or place zoom target on preview' },
    ],
  },
  {
    title: 'General',
    rows: [
      { keys: ['Ctrl', 'E'], label: 'Open export dialog' },
      { keys: ['?'], label: 'Toggle this shortcuts panel' },
      { keys: ['Esc'], label: 'Close dialogs / cancel countdown' },
    ],
  },
];

export function ShortcutsOverlay() {
  const open = useUiStore((s) => s.shortcutsOpen);
  const setOpen = useUiStore((s) => s.setShortcutsOpen);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[75] bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-5 anim-fade"
      onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
    >
      <div className="w-[720px] max-w-full max-h-[calc(100vh-40px)] overflow-y-auto rounded-[15px] bg-[#13151A] border border-white/[0.1] shadow-[0_28px_90px_rgba(0,0,0,0.65)] anim-pop">
        <div className="flex items-center justify-between px-5 h-[56px] border-b border-white/[0.06] bg-[#101217] sticky top-0 z-10">
          <div className="flex items-center gap-2.5">
            <div className="w-[28px] h-[28px] rounded-[8px] bg-white/[0.05] border border-white/[0.08] grid place-items-center">
              <Keyboard size={14} className="text-slate-300" />
            </div>
            <div>
              <div className="text-[13.5px] font-semibold text-slate-100 leading-tight">Keyboard shortcuts</div>
              <div className="text-[10.5px] text-slate-500">Everything you need to cut a demo without touching the mouse</div>
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Close shortcuts" onClick={() => setOpen(false)}>
            <X size={16} />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-6 px-5 py-5">
          {GROUPS.map((g) => (
            <section key={g.title}>
              <h3 className="field-label mb-2.5">{g.title}</h3>
              <div className="space-y-2">
                {g.rows.map((r) => (
                  <div key={r.label} className="flex items-start justify-between gap-3 min-h-[24px]">
                    <span className="text-[12px] text-slate-300 leading-snug pt-[2px]">{r.label}</span>
                    <span className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                      {r.keys.map((k) => <span key={k} className="kbd">{k}</span>)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        <div className="px-5 py-3 border-t border-white/[0.06] bg-[#101217] text-[10.5px] text-slate-500 flex items-center justify-between">
          <span>Shortcuts are disabled while typing in a text field.</span>
          <span className="font-mono">Press <span className="kbd">Esc</span> to close</span>
        </div>
      </div>
    </div>
  );
}
