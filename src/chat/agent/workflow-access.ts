// Explicit runtime restrictions (including an empty selection) take precedence.
export function resolveWorkflowSelection(saved: string[] | undefined, runtime: unknown): string[] {
  if (runtime !== undefined && !Array.isArray(runtime)) return [];
  if (!saved && runtime === undefined) return [];
  const ids = saved ?? (runtime as unknown[]);
  return [...new Set(ids.filter((id): id is string =>
    typeof id === 'string' && !!id.trim() && (runtime === undefined || runtime.includes(id))))];
}

export function readWorkflowIds(record: Record<string, unknown>): string[] | undefined {
  if (!Object.prototype.hasOwnProperty.call(record, 'buildSystemIds')) return undefined;
  return Array.isArray(record.buildSystemIds)
    ? record.buildSystemIds.filter((id): id is string => typeof id === 'string' && !!id.trim())
    : [];
}
