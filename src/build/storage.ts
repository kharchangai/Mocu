import { acceptsEdge, executionOrder, type System } from './system';

const storageKey = 'mocu-build-systems-v1';
export const BUILD_SYSTEMS_CHANGED = 'mocu-build-systems-changed';

export function loadSystems(): System[] {
  const data: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
  if (!Array.isArray(data)) throw new Error('The saved Build systems could not be read.');
  return data;
}

export function storeSystems(systems: System[]) {
  localStorage.setItem(storageKey, JSON.stringify(systems));
}

export function validateGraph(graph: System): void {
  if (!graph.name.trim()) throw new Error('The system needs a name.');
  if (new Set(graph.nodes.map(({ id }) => id)).size !== graph.nodes.length) throw new Error('Node IDs must be unique.');
  for (const edge of graph.edges) {
    const from = graph.nodes.find(({ id }) => id === edge.from);
    const to = graph.nodes.find(({ id }) => id === edge.to);
    if (!from || !to || !acceptsEdge(from, to, edge.kind)) throw new Error('Invalid connection.');
    if (edge.field && (edge.kind !== 'flow' || !edge.field.trim())) throw new Error('Invalid input name.');
    if (edge.outputPath && (edge.kind !== 'flow' || edge.outputPath.split('.').some((part) => !part.trim()))) throw new Error('Invalid output field path.');
  }
  executionOrder(graph);
}
