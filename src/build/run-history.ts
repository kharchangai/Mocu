import type { System } from './system';

export type BuildRunStep = {
  status: 'running' | 'done' | 'error' | 'skipped' | 'blocked' | 'cancelled';
  branch?: string;
  branchLabel?: string;
  decision?: string;
  beforeCall?: string;
  returned?: string;
  input?: string;
  output?: string;
  error?: string;
  tools?: { id: string; name: string; status: string; output?: string }[];
};

export type BuildRun = {
  id: string;
  graph: System;
  startedAt: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  steps: Record<string, BuildRunStep>;
  output?: string;
  error?: string;
};

export const BUILD_RUNS_CHANGED = 'mocu-build-runs-changed';
const key = 'mocu-build-run-history-v1';

export function diagnosticText(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  let text: string;
  try { text = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value); }
  catch { text = String(value); }
  return text.length > 8000 ? text.slice(0, 8000) + '\n[Output truncated]' : text;
}

export function readBuildRuns(systemId?: string): BuildRun[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(data) ? data.filter((entry) => entry?.graph && (!systemId || entry.graph.id === systemId)) : [];
  } catch { return []; }
}

export function saveBuildRun(run: BuildRun) {
  if (typeof localStorage === 'undefined') return;
  try {
    const history = [run, ...readBuildRuns().filter(({ id }) => id !== run.id)].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 20);
    while (history.length > 1 && JSON.stringify(history).length > 2_000_000) history.pop();
    localStorage.setItem(key, JSON.stringify(history));
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(BUILD_RUNS_CHANGED));
  } catch (error) {
    console.warn('[Build] Could not store run diagnostics', error);
  }
}
