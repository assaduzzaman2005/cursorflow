import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown, Circle, Clock, Cpu, Download, Folder, FolderOpen, HelpCircle, Redo2, Save, Sparkles, Undo2, X, ZoomIn,
} from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';
import { useRecorderStore } from '../store/useRecorderStore';
import { useUiStore } from '../store/useUiStore';

function folderName(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || p;
}

export function TopBar() {
  const appInfo = useEditorStore((s) => s.appInfo);
  const setAppInfo = useEditorStore((s) => s.setAppInfo);
  const project = useEditorStore((s) => s.project);
  const projectDir = useEditorStore((s) => s.projectDir);
  const recentProjects = useEditorStore((s) => s.recentProjects);
  const openProjectDialog = useEditorStore((s) => s.openProjectDialog);
  const loadProjectFromDir = useEditorStore((s) => s.loadProjectFromDir);
  const closeProject = useEditorStore((s) => s.closeProject);
  const saveProjectAs = useEditorStore((s) => s.saveProjectAs);
  const dirty = useEditorStore((s) => s.dirty);
  const history = useEditorStore((s) => s.history);
  const applyProject = useEditorStore((s) => s.applyProject);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const saveProject = useEditorStore((s) => s.saveProject);
  const setExportModalOpen = useEditorStore((s) => s.setExportModalOpen);
  const addZoomAtPlayhead = useEditorStore((s) => s.addZoomAtPlayhead);
  const autoZoomFromClicks = useEditorStore((s) => s.autoZoomFromClicks);
  const showToast = useEditorStore((s) => s.showToast);
  const openPanel = useRecorderStore((s) => s.openPanel);
  const toggleShortcuts = useUiStore((s) => s.toggleShortcuts);
  const [probing, setProbing] = useState(false);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const projectMenuRef = useRef<HTMLDivElement | null>(null);

  // Close the project menu on outside click or Escape (capture phase so overlays/shortcuts don't also react).
  useEffect(() => {
    if (!projectMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (projectMenuRef.current && !projectMenuRef.current.contains(e.target as Node)) setProjectMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setProjectMenuOpen(false); }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [projectMenuOpen]);

  const closeMenu = () => setProjectMenuOpen(false);
  const runMenuAction = (fn: () => void) => { closeMenu(); fn(); };
  const recent = recentProjects.filter((dir) => dir !== projectDir).slice(0, 5);
  const menuItem = 'w-full flex items-center gap-2 h-[30px] px-2 rounded-[7px] text-[12px] text-slate-300 hover:bg-white/[0.06] hover:text-slate-100 disabled:opacity-35 disabled:hover:bg-transparent disabled:cursor-default transition-colors';

  const isWin = (appInfo?.platform || (/Win/i.test(navigator.userAgent) ? 'win32' : 'linux')) === 'win32';
  const enc = appInfo?.encoder;
  const qsvOk = Boolean(enc?.qsvOk);

  const handleProbe = async () => {
    if (probing) return;
    setProbing(true);
    try {
      const status = await window.cursorflow.probeEncoder(true);
      if (appInfo) setAppInfo({ ...appInfo, encoder: status });
      showToast('info', status.encoder === 'h264_qsv' ? `Quick Sync probe passed in ${status.probeMs} ms` : 'Quick Sync unavailable — using libx264');
    } catch (err) {
      showToast('error', `Encoder probe failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setProbing(false);
    }
  };

  const handleAutoZoom = () => {
    const n = autoZoomFromClicks();
    if (n > 0) showToast('success', `Auto-zoom created ${n} zoom block${n === 1 ? '' : 's'} from click clusters`);
    else if (project?.telemetry?.length) showToast('info', 'No click events found in telemetry');
  };

  return (
    <header
      data-testid="topbar"
      className="drag-region relative z-30 h-[44px] shrink-0 flex items-center gap-2 bg-[#0E1014] border-b border-white/[0.065]"
      style={{ paddingLeft: 12, paddingRight: isWin ? 150 : 12 }}
    >
      {/* Brand */}
      <div className="flex items-center gap-2.5 pr-1">
        <div className="w-[22px] h-[22px] rounded-[6px] bg-gradient-to-br from-[#3B82F6] to-[#1D4ED8] grid place-items-center shadow-[0_0_0_1px_rgba(255,255,255,0.09),0_2px_6px_rgba(37,99,235,0.35)]">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2.1 1.1 L2.1 9.2 L4.5 7.1 L6 10.4 L7.6 9.7 L6 6.4 L9.2 6.4 Z" fill="#fff" />
            <circle cx="9.3" cy="2.6" r="1.2" fill="#FBBF24" />
          </svg>
        </div>
        <span className="text-[13.5px] font-semibold tracking-[-0.01em] text-slate-100">CursorFlow</span>
      </div>

      <div className="h-5 w-px bg-white/[0.08] mx-1" />

      {/* Project menu: open / save as / close / recent folders */}
      <div ref={projectMenuRef} className="relative no-drag">
        <button
          type="button"
          className={`btn btn-ghost h-[28px] px-2 text-[12px] gap-1 ${projectMenuOpen ? 'bg-white/[0.07] text-slate-100' : ''}`}
          aria-haspopup="menu"
          aria-expanded={projectMenuOpen}
          title="Project menu — open, save as, close, recent folders"
          onClick={() => setProjectMenuOpen((v) => !v)}
        >
          <FolderOpen size={14} />
          <span>Project</span>
          <ChevronDown size={12} className={`opacity-60 transition-transform ${projectMenuOpen ? 'rotate-180' : ''}`} />
        </button>
        {projectMenuOpen ? (
          <div
            role="menu"
            aria-label="Project menu"
            className="absolute left-0 top-[35px] w-[312px] rounded-[12px] bg-[#15181F] border border-white/[0.1] shadow-pop p-1.5 z-50 anim-pop"
          >
            <button type="button" role="menuitem" className={menuItem} onClick={() => runMenuAction(() => { void openProjectDialog(); })}>
              <FolderOpen size={14} className="text-slate-400" /> Open project…
            </button>
            <button type="button" role="menuitem" className={menuItem} disabled={!project} onClick={() => runMenuAction(() => { void saveProject(); })}>
              <Save size={14} className="text-slate-400" /> Save <span className="ml-auto kbd">Ctrl S</span>
            </button>
            <button type="button" role="menuitem" className={menuItem} disabled={!project} onClick={() => runMenuAction(() => { void saveProjectAs(); })}>
              <Save size={14} className="text-slate-400" /> Save as…
            </button>
            <button
              type="button"
              role="menuitem"
              className={`${menuItem} text-red-200/90 hover:bg-red-500/10 hover:text-red-100`}
              disabled={!project}
              onClick={() => runMenuAction(closeProject)}
            >
              <X size={14} /> Close project
            </button>

            <div className="my-1.5 h-px bg-white/[0.07]" />
            <div className="px-2 py-1">
              <div className="field-label">Current folder</div>
              <div
                className="mt-1 font-mono text-[10px] leading-snug text-slate-400 break-all select-text"
                title={projectDir || 'No project open'}
              >
                {projectDir || 'No project open'}
              </div>
            </div>

            <div className="my-1.5 h-px bg-white/[0.07]" />
            <div className="px-2 pt-1 pb-0.5 flex items-center gap-1.5 field-label">
              <Clock size={11} /> Recent folders
            </div>
            {recent.length ? (
              recent.map((dir) => (
                <button
                  key={dir}
                  type="button"
                  role="menuitem"
                  className="w-full flex items-start gap-2 px-2 py-1.5 rounded-[7px] text-left hover:bg-white/[0.06] transition-colors"
                  title={`Open ${dir}`}
                  onClick={() => runMenuAction(() => { void loadProjectFromDir(dir); })}
                >
                  <Folder size={13} className="text-[#FBBF24] mt-[1px] shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-[12px] text-slate-200 truncate">{folderName(dir)}</span>
                    <span className="block font-mono text-[9.5px] text-slate-500 truncate">{dir}</span>
                  </span>
                </button>
              ))
            ) : (
              <div className="px-2 pb-1.5 text-[11px] text-slate-600">No recent projects yet.</div>
            )}
          </div>
        ) : null}
      </div>

      {/* Project name */}
      <div className="no-drag flex items-center gap-1.5 min-w-0">
        <input
          className="input input-ghost h-[28px] w-[168px] text-[12.5px] font-medium text-slate-200 px-2"
          value={project?.name || ''}
          placeholder="No project open"
          disabled={!project}
          spellCheck={false}
          aria-label="Project name"
          onChange={(e) => applyProject((d) => { d.name = e.target.value; }, { coalesceKey: 'project-name' })}
        />
        {project && dirty ? <span className="w-[6px] h-[6px] rounded-full bg-[#F59E0B]" title="Unsaved changes" /> : null}
      </div>

      {/* Center editing actions */}
      <div className="no-drag flex items-center gap-1 ml-2">
        <button className="btn btn-ghost btn-icon" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!project || history.past.length === 0} onClick={undo}>
          <Undo2 size={15} />
        </button>
        <button className="btn btn-ghost btn-icon" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!project || history.future.length === 0} onClick={redo}>
          <Redo2 size={15} />
        </button>
        <div className="h-5 w-px bg-white/[0.07] mx-1.5" />
        <button className="btn btn-ghost h-[28px] px-2 text-[12px] gap-1.5" title="Cluster clicks into automatic zoom blocks" disabled={!project} onClick={handleAutoZoom}>
          <Sparkles size={14} className="text-[#FBBF24]" />
          <span>Auto-zoom</span>
        </button>
        <button
          className="btn btn-ghost h-[28px] px-2 text-[12px] gap-1.5"
          title="Add a 2 s zoom block at the playhead (Z)"
          disabled={!project}
          onClick={() => { const id = addZoomAtPlayhead(); if (id) showToast('info', 'Zoom block added at playhead'); }}
        >
          <ZoomIn size={14} className="text-[#60A5FA]" />
          <span>Add zoom</span>
        </button>
      </div>

      <div className="flex-1" />

      {/* Right cluster */}
      <div className="no-drag flex items-center gap-1.5">
        <button
          className={`chip ${qsvOk ? 'chip-green' : ''} h-[26px] cursor-pointer hover:brightness-110`}
          title={enc ? `${enc.detail || enc.encoder}\nProbed ${new Date(enc.probedAt).toLocaleString()}${enc.cached ? ' · cached' : ''}\nClick to re-probe` : 'Probing encoder…'}
          onClick={handleProbe}
        >
          <Cpu size={12} className={probing ? 'anim-spin' : ''} />
          <span>{probing ? 'Probing…' : qsvOk ? 'QSV · h264' : 'x264'}</span>
        </button>
        <button className="btn btn-ghost btn-icon" title="Save project (Ctrl+S)" aria-label="Save project" disabled={!project} onClick={() => { void saveProject(); }}>
          <Save size={15} />
        </button>
        <button className="btn btn-ghost btn-icon" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" onClick={toggleShortcuts}>
          <HelpCircle size={15} />
        </button>
        <button className="btn h-[30px] px-2.5 gap-1.5 ml-1" title="Record screen, window, mic, system audio & webcam (Ctrl+Shift+R)" onClick={openPanel}>
          <Circle size={11} className="fill-[#EF4444] text-[#EF4444]" />
          <span>Record</span>
        </button>
        <button
          className="btn btn-primary h-[30px] px-3 gap-1.5"
          disabled={!project}
          title="Export video, GIF or WebM"
          onClick={() => setExportModalOpen(true)}
        >
          <Download size={14} />
          <span>Export</span>
        </button>
      </div>
    </header>
  );
}
