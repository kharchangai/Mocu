import type { System } from './graph';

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
  tools?: { id: string; name: string; status: string; input?: string; output?: string }[];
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

export function diagnosticText(value: unknown): string | undefined {
  const text = fullDiagnosticText(value);
  return text && text.length > 8000 ? text.slice(0, 8000) + '\n[Output truncated]' : text;
}

export function fullDiagnosticText(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  let text: string;
  try { text = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value); }
  catch { text = String(value); }
  return text;
}

