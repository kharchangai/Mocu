import { initialDecision, outputs } from './decision';
import type { Edge, Node, System } from './system';

export type Socket = {
  kind: Edge['kind']; output: boolean; label: string; branch?: Edge['branch'];
  field?: string; edge?: Edge; y: number;
};

export function cardPorts(node: Node, system: System, fields: string[] = []) {
  const slots: Socket[] = [];
  const task = ['tool', 'mcp', 'agent', 'system', 'extension'].includes(node.kind);
  const control = node.kind === 'condition';
  const decision = node.kind === 'decision';
  const choices = outputs(decision ? node.decision ?? initialDecision() : node.decision);
  // Each execution setting occupies a 27px control and a 4px grid gap.
  const placementHeight = node.placement ? 62 : 31;
  const modelInputHeight = node.kind === 'tool' && node.ref === 'model' ? 31 : 0;
  const base = decision ? 310 + placementHeight + (node.decision?.type === 'noul' ? 23 : choices.length * 31)
    : control ? 186 : task ? 125 + placementHeight + modelInputHeight : 94;
  for (const output of [false, true]) {
    let y = base;
    function add(kind: Edge['kind'], label: string, branch?: Edge['branch'], edge?: Edge, field?: string) {
      slots.push({ kind, label, branch, edge, field, output, y });
      y += 27;
    }
    const links = system.edges.filter(e => (output ? e.from : e.to) === node.id);
    for (const edge of links) {
      const other = system.nodes.find(n => n.id === (output ? edge.to : edge.from));
      const owner = output ? node : other;
      const branchLabel = owner?.kind === 'decision' ? outputs(owner.decision).find(o => o.id === edge.branch)?.label :
        edge.branch === 'yes' ? 'Yes' : 'No';
      const prefix = edge.branch ? branchLabel + ' · ' :
        edge.kind === 'call' ? '↩ ' : edge.kind === 'capability' ? '◇ ' : '';
      const name = (output ? edge.route || edge.outputPath : edge.field) || other?.title || 'Link';
      add(edge.kind, prefix + name, edge.branch, edge, edge.field);
    }
    if (decision && output) {
      for (const option of choices) add('flow', option.label || 'Unnamed', option.id);
    } else if (control && output) {
      add('flow', 'Yes', 'yes');
      add('flow', 'No', 'no');
    } else if (task || control || decision || (output && node.kind === 'input')) {
      if (!output) for (const field of fields) {
        if (!links.some(e => e.field === field)) add('flow', field, undefined, undefined, field);
      }
      add('flow', output ? 'Output' : 'Input');
    }
    if (task) add('call', output ? 'Call ↩' : 'Return ↩');
    if ((output && (task || node.kind === 'skill')) || (!output && node.kind === 'agent'))
      add('capability', output ? 'As tool' : 'Tools');
  }
  return { slots, height: Math.max(...slots.map(s => s.y), base) + 22 };
}
