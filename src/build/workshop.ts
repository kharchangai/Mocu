import type { BuildRun } from './run-history';
import type { Node, System } from './system';
import type { ResourceDraft } from './resources';

export type Entry = { role: 'user' | 'assistant' | 'event'; text: string };
export function historyKey(kind:string, ref:string) {
  return 'mocu-workshop-v1:' + JSON.stringify([kind, ref]);
}
export function readThread(key: string): Entry[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(data) ? data.filter(item => typeof item?.text === 'string') : [];
  } catch { return []; }
}

export function relevantLogs(runs: BuildRun[], kind:string, ref?:string) {
  return runs.flatMap(run => run.graph.nodes.filter(n => n.kind === kind && n.ref === ref && run.steps[n.id])
    .map(n => ({ system:run.graph.name, date:run.startedAt, command:n.command, ...run.steps[n.id] })));
}

export function testGraph(system:System, target:Node, command?:string): System {
  const edges = system.edges.filter(edge => edge.kind === 'capability' && edge.to === target.id);
  const capabilities = system.nodes.filter(n => edges.some(e => e.from === n.id));
  const input: Node = { id:crypto.randomUUID(), kind:'input', ref:'', title:'Test input', x:0, y:0 };
  return {
    id:crypto.randomUUID(), projectPath:'', name:'Test · ' + target.title,
    nodes:[input, { ...target, input:undefined, inputFields:undefined, command }, ...capabilities],
    edges:[...edges, { from:input.id, to:target.id, kind:'flow' }],
  };
}

export function applyEdits(content:string, edits:{find:string; replace:string}[]) {
  for (const {find,replace} of edits) {
    const at = content.indexOf(find);
    if (!find || at < 0 || at !== content.lastIndexOf(find))
      throw new Error('Edit needs a unique match. Ask the assistant to read the section again.');
    content = content.slice(0,at) + replace + content.slice(at+find.length);
  }
  return content;
}

export function sourceWindow(text:string, offset:number, query?:string) {
  const start = query ? text.indexOf(query,offset) : offset;
  if (start < 0 || start > text.length) return { error:'No match', length:text.length };
  const from = query ? Math.max(0,start-800) : start;
  return { from, match:start, length:text.length, content:text.slice(from,from+12000) };
}

export function changes(before:ResourceDraft, after:ResourceDraft) {
  const a = before.content.split('\n'), b = after.content.split('\n');
  let i=0, end=0;
  while (i<a.length && i<b.length && a[i]===b[i]) i++;
  while (end<a.length-i && end<b.length-i && a[a.length-end-1]===b[b.length-end-1]) end++;
  const fields = (['description','model','reasoningEffort','commands','tools','extensions','skills','agents'] as const).filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  return { fields, line:i+1, removed:a.slice(i,a.length-end), added:b.slice(i,b.length-end) };
}
