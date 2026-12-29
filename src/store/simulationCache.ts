import { useMemo } from 'react';
import { buildSimulation, type Simulation } from '../engine/simulation';
import type { CursorFlowProject } from '../types/project';
import { useEditorStore } from './useEditorStore';

const cache = new WeakMap<CursorFlowProject, Simulation>();

/** Memoized deterministic simulation table per immutable project reference. */
export function getSimulation(project: CursorFlowProject): Simulation {
  const cached = cache.get(project);
  if (cached) return cached;
  const sim = buildSimulation(project);
  cache.set(project, sim);
  return sim;
}

export function useSimulation(): Simulation | null {
  const project = useEditorStore((s) => s.project);
  return useMemo(() => (project ? getSimulation(project) : null), [project]);
}
