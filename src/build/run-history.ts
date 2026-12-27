import type { BuildRun } from '../runtime/core/graph-trace';
export * from '../runtime/core/graph-trace';

export const BUILD_RUNS_CHANGED = 'mocu-build-runs-changed';
const key = 'mocu-build-run-history-v1';

export function readBuildRuns(systemId?: string): BuildRun[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(data) ? data.filter((entry) => entry?.graph && (!systemId || entry.graph.id === systemId)) : [];
  } catch { return []; }
}

export function saveBuildRun(run: BuildRun, previewOnly = false) {
  if (typeof localStorage === 'undefined') return;
  if (!previewOnly && run.status !== 'running' && typeof indexedDB !== 'undefined') {
    void import('./run-archive').then(({archiveBuildRun}) => archiveBuildRun(run))
      .catch(error => console.warn('[Build] Could not archive run',error));
  }
  try {
    const history = [run, ...readBuildRuns().filter(({ id }) => id !== run.id)].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 20);
    while (history.length > 1 && JSON.stringify(history).length > 2_000_000) history.pop();
    localStorage.setItem(key, JSON.stringify(history));
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(BUILD_RUNS_CHANGED));
  } catch (error) {
    console.warn('[Build] Could not store run diagnostics', error);
  }
}
