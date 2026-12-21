import type { System } from '../runtime/core/graph';

export function upstreamNodes(system: System, id: string) {
  const found = new Set<string>();
  const visit = (target: string) => {
    for (const edge of system.edges) {
      if (edge.to !== target || edge.kind === 'capability' || found.has(edge.from)) continue;
      found.add(edge.from);
      visit(edge.from);
    }
  };
  visit(id);
  return system.nodes.filter(node => found.has(node.id));
}

export function outputPaths(value: unknown): string[] {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return []; }
  }
  const paths: string[] = [];
  function visit(current: unknown, prefix: string, depth: number) {
    if (!current || typeof current !== 'object' || depth > 4) return;
    for (const [key, nested] of Object.entries(current)) {
      if (paths.length >= 100) return;
      if (!key || /[.{}]/.test(key)) continue;
      const path = prefix ? prefix + '.' + key : key;
      paths.push(path);
      visit(nested, path, depth + 1);
    }
  }
  visit(value, '', 0);
  return paths;
}

export function renderInputTemplate(template: string, incoming: unknown, request: unknown, outputs: Map<string, unknown>, allowed: Set<string>): unknown {
  const pattern = /\{\{(input|request|steps\.[^{}]+)\}\}/g;
  const resolve = (token: string): unknown => {
    if (token === 'input') return incoming;
    if (token === 'request') return request;
    const [, id, ...path] = token.split('.');
    if (!allowed.has(id)) throw new Error('Connect the referenced step upstream before using its output: ' + id);
    if (!outputs.has(id)) throw new Error('Referenced step has no output (it may have been skipped): ' + id);
    let value = outputs.get(id);
    if (path.length && typeof value === 'string') {
      try { value = JSON.parse(value); } catch { /* Plain text has no fields. */ }
    }
    for (const key of path) {
      if (!value || typeof value !== 'object' || !Object.prototype.hasOwnProperty.call(value, key))
        throw new Error('Output field not found: ' + token);
      value = (value as Record<string, unknown>)[key];
    }
    return value;
  };
  const exact = /^\{\{(input|request|steps\.[^{}]+)\}\}$/.exec(template.trim());
  if (exact) {
    const value = resolve(exact[1]);
    if (exact[1] === 'input' && typeof value === 'string') {
      try { return JSON.parse(value); } catch { return value; }
    }
    return value;
  }
  const rendered = template.replace(pattern, (_, token: string) => {
    const value = resolve(token);
    return typeof value === 'string' ? value : JSON.stringify(value) ?? '';
  });
  try { return JSON.parse(rendered); } catch { return rendered; }
}
