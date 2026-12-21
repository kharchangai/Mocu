import type { Edge, Node } from '../runtime/core/graph';

export const operators = ['truthy', 'exists', 'equals', 'contains', 'greater', 'less'] as const;
export type Rule = { op: typeof operators[number]; path?: string; expected?: string };

export function readValue(value: unknown, path = ''): unknown {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { /* plain text */ }
  }
  if (!path) return value;
  for (const key of path.split('.')) {
    if (!value || typeof value !== 'object' || !Object.prototype.hasOwnProperty.call(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

export function routeMatches(edge: Edge, output: unknown, branch?: string) {
  if (edge.branch && branch !== edge.branch) return false;
  if (!edge.route) return true;
  const routes = readValue(output, 'routes');
  return Array.isArray(routes) ? routes.includes(edge.route) : routes === edge.route;
}

export function evaluate(node: Node, input: unknown) {
  const { op, path, expected = '' } = node.rule ?? { op: 'truthy' };
  const value = readValue(input, path);
  if (op === 'exists') return value != null;
  if (op === 'truthy') return Boolean(value);
  if (!expected.trim()) throw new Error('Enter a comparison value on ' + node.title);
  if (value == null) return false;
  if (op === 'equals') return String(value) === expected;
  if (op === 'contains') return Array.isArray(value) ? value.some(item => String(item) === expected) :
    typeof value === 'string' && value.includes(expected);
  if (!Number.isFinite(Number(expected)) || !Number.isFinite(Number(value))) throw new Error('Comparison requires numeric values.');
  return op === 'greater' ? Number(value) > Number(expected) : Number(value) < Number(expected);
}
