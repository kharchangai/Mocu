import type { PortableAgent } from '../contracts/portable';
import type { Decision } from './decision-contract';
import type { Rule } from '../../build/conditions';

export type Kind = 'input' | 'agent' | 'extension' | 'skill' | 'tool' | 'mcp' | 'system' | 'condition' | 'decision';
export type Node = { id: string; kind: Kind; ref: string; title: string; x: number; y: number; decision?: Decision; rule?: Rule; command?: string; input?: string; canvasCapabilities?: boolean; portableAgent?: PortableAgent; placement?: {mode?:'desktop_only'|'server_only'|'auto';deviceId?:string;prefer?:'desktop'|'server'}; inputFields?: Record<string, string> };
export type Edge = { from: string; to: string; kind: 'flow' | 'capability' | 'call'; branch?: string; route?: string; returnPath?: string; returnField?: string; field?: string; outputPath?: string; orderOnly?: boolean };
export type System = { id: string; name: string; projectPath: string; nodes: Node[]; edges: Edge[] };
export function nodeFor(kind: Kind, ref: string, title: string, index: number, command?: string): Node {
  return { id: crypto.randomUUID(), kind, ref, title, command, x: 30 + (index % 3) * 238, y: 30 + Math.floor(index / 3) * 123 };
}

export function acceptsEdge(from: Node, to: Node, kind: Edge['kind']): boolean {
  if (from.id === to.id) return false;
  const executable = ['agent', 'extension', 'mcp', 'system', 'tool'];
  if (kind === 'call') return executable.includes(from.kind) && executable.includes(to.kind);
  if (kind === 'flow') return [...executable, 'input', 'condition', 'decision'].includes(from.kind) && [...executable, 'condition', 'decision'].includes(to.kind);
  return to.kind === 'agent' && ['agent', 'extension', 'skill', 'tool', 'mcp', 'system'].includes(from.kind);
}

export function executionOrder(system: System): Node[] {
  const runnable = system.nodes.filter(({ id }) =>
    system.edges.some((edge) => (edge.kind === 'flow' && (edge.from === id || edge.to === id)) || (edge.kind === 'call' && edge.from === id)));
  const remaining = new Set(runnable.map(({ id }) => id));
  const order: Node[] = [];
  while (remaining.size) {
    const ready = runnable.find(({ id }) => remaining.has(id) && !system.edges.some(
      (edge) => edge.kind === 'flow' && edge.to === id && remaining.has(edge.from),
    ));
    if (!ready) throw new Error('Data connections cannot form a loop.');
    remaining.delete(ready.id);
    order.push(ready);
  }
  return order;
}

export function resolveNodeInput(node: Node, incoming: Edge[], results: Map<string, unknown>, input: unknown): unknown {
  incoming = incoming.filter(({ orderOnly }) => !orderOnly);
  const values = incoming.map(({ from, outputPath }) => {
    let value = results.get(from);
    if (!outputPath) return value;
    if (typeof value === 'string') {
      try { value = JSON.parse(value); } catch { /* Plain text has no named fields. */ }
    }
    for (const segment of outputPath.split('.')) {
      if (!value || typeof value !== 'object' || !Object.prototype.hasOwnProperty.call(value, segment)) {
        throw new Error(`Output field “${outputPath}” was not found. Check the upstream step’s output.`);
      }
      value = (value as Record<string, unknown>)[segment];
    }
    return value;
  });
  const mapped = incoming.some(({ field }) => field) || Object.keys(node.inputFields ?? {}).length > 0;
  if (!mapped) return values.length > 1 ? values : values.length === 1 ? values[0] : input;
  const fields: Record<string, unknown> = Object.create(null);
  for (const [key, literal] of Object.entries(node.inputFields ?? {})) {
    try { fields[key] = JSON.parse(literal); } catch { fields[key] = literal; }
  }
  const groups = new Map<string, unknown[]>();
  incoming.forEach(({ field }, index) => {
    const key = field || 'input';
    const group = groups.get(key) ?? [];
    group.push(values[index]);
    groups.set(key, group);
  });
  for (const [key, group] of groups) fields[key] = group.length === 1 ? group[0] : group;
  return fields;
}

