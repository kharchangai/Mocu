type Call = { name: string; args?: Record<string, unknown> };

export function projectBatchSize(calls: Call[], start: number, selected: Set<string>) {
  const keys = new Set<string>();
  for (const call of calls.slice(start, start + 3)) {
    const key = call.name === "build_system" && call.args?.action === "run" && call.args.id
      ? "system:" + call.args.id
      : selected.has(call.name) ? call.name : "";
    if (!key || keys.has(key)) break;
    keys.add(key);
  }
  return Math.max(1, keys.size);
}
