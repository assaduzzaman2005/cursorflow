// High-level editor actions that span multiple stores / engine modules.
import { useEditorStore } from './useEditorStore';
import { generateDemoProject } from '../engine/demoGenerator';

let samplePromise: Promise<void> | null = null;

/**
 * Builds (in real time, ~6.5 s) the bundled Sample Demo bundle and opens it in the editor.
 * Safe to call repeatedly; concurrent calls share the same promise.
 */
export function loadSampleProject(): Promise<void> {
  if (samplePromise) return samplePromise;
  const store = useEditorStore.getState();
  if (store.busy) return Promise.resolve();
  store.setBusy('Building Sample Demo…');
  store.showToast('info', 'Recording the 6-second Sample Demo…');
  samplePromise = (async () => {
    try {
      const bundle = await generateDemoProject((p) => {
        const detail = p.detail ? ` · ${p.detail}` : '';
        useEditorStore.getState().setBusy(`Sample Demo · ${p.phase}${detail}`);
      });
      await useEditorStore.getState().applyBundle(bundle);
      useEditorStore.getState().setInspectorTab('zoom');
      useEditorStore.getState().showToast('success', 'Sample Demo loaded — press Space to play');
    } catch (err) {
      console.error('[sample] generation failed', err);
      useEditorStore.getState().showToast('error', `Sample Demo failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      useEditorStore.getState().setBusy(null);
      samplePromise = null;
    }
  })();
  return samplePromise;
}
