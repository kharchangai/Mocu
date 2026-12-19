import { binary, checkBranch } from './decision';
import { acceptsEdge, executionOrder, type System } from './system';

const storageKey = 'mocu-build-systems-v1';
export const BUILD_SYSTEMS_CHANGED = 'mocu-build-systems-changed';

export function loadSystems(): System[] {
  const data: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
  if (!Array.isArray(data)) throw new Error('The saved Build systems could not be read.');
  for (const graph of data as System[]) {
    for (const node of graph.nodes) {
      if (node.kind !== 'condition' || String(node.rule?.op) !== 'decision') continue;
      node.kind = 'decision';
      node.ref = 'decision';
      node.decision = { type: 'choice', question: node.rule?.expected ?? '', path: node.rule?.path, options: binary };
      delete node.rule;
    }
  }
  return data;
}

export function storeSystems(systems: System[]) {
  const before=loadSystems();
  localStorage.setItem(storageKey, JSON.stringify(systems));
  const removed=before.flatMap(s=>s.nodes.filter(n=>n.kind==='input'&&n.ref==='trigger'&&!systems.some(next=>next.id===s.id&&next.nodes.some(x=>x.id===n.id&&x.ref==='trigger'))).map(n=>({id:s.id,node:n.id})));
  if(removed.length)void import('../triggers/store').then(async({rules,removeRule})=>{
    for(const rule of await rules())if(removed.some(x=>x.id===rule.target&&x.node===rule.node))await removeRule(rule.id);
  }).catch(console.error);
}

export function validateGraph(graph: System): void {
  if (!graph.name.trim()) throw new Error('The system needs a name.');
  if (new Set(graph.nodes.map(({ id }) => id)).size !== graph.nodes.length) throw new Error('Node IDs must be unique.');
  for (const node of graph.nodes) {
    if ((node.kind !== 'decision' && node.decision) || (node.kind !== 'condition' && node.rule) ||
        (node.kind === 'decision' && !node.decision)) throw new Error('Use separate Condition and Decision cards.');
  }
  for (const edge of graph.edges) {
    const from = graph.nodes.find(({ id }) => id === edge.from);
    const to = graph.nodes.find(({ id }) => id === edge.to);
    if (!from || !to || !acceptsEdge(from, to, edge.kind)) throw new Error('Invalid connection.');
    checkBranch(from, edge.branch);
    if (edge.kind === 'call' && graph.edges.some(other => other !== edge && other.kind !== 'capability' &&
      (other.from === edge.to || other.to === edge.to))) throw new Error('Call a separate card with no other data links. Continue from the caller.');
    if (edge.field && (edge.kind === 'capability' || !edge.field.trim())) throw new Error('Invalid input name.');
    if (edge.outputPath && (edge.kind === 'capability' || edge.outputPath.split('.').some((part) => !part.trim()))) throw new Error('Invalid output field path.');
  }
  executionOrder(graph);
}
