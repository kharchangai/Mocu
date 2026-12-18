import { expect, it } from 'vitest';
import { applyEdits, changes, historyKey, relevantLogs, sourceWindow, testGraph } from './workshop';
import type { Node, System } from './system';

const target: Node = {id:'a',kind:'agent',ref:'News',title:'Review',x:0,y:0,input:'old',inputFields:{foo:'bar'}};
const graph: System = {
  id:'system', name:'Daily', projectPath:'', nodes:[target,
    {...target,id:'b',kind:'extension',ref:'source'},
    {...target,id:'c',kind:'tool',ref:'helper'},
    {...target,id:'d',kind:'extension',ref:'publish'}],
  edges:[{from:'b',to:'a',kind:'flow'},{from:'a',to:'d',kind:'flow'},{from:'c',to:'a',kind:'capability'}],
};

it('isolates a test from upstream and downstream actions but keeps capabilities', () => {
  const test = testGraph(graph,target);
  expect(test.nodes.map(n => n.kind)).toEqual(['input','agent','tool']);
  expect(test.nodes[1].input).toBeUndefined();
  expect(test.nodes[1].inputFields).toBeUndefined();
  expect(test.edges).toContainEqual(graph.edges[2]);
  expect(target.input).toBe('old');
});

it('limits logs and conversation keys to the selected resource', () => {
  const logs = relevantLogs([{graph,startedAt:'today',id:'run',status:'completed',steps:{
    a:{status:'done',output:'right'},b:{status:'done',output:'wrong'},
  }}],'agent','News');
  expect(logs.map(l => l.output)).toEqual(['right']);
  expect(historyKey('agent','News')).not.toBe(historyKey('extension','News'));
});

it('locates and patches a distant command without interpreting replacement patterns', () => {
  const source = 'x'.repeat(80000)+'\nold\nend';
  expect(sourceWindow(source,0,'old').content).toContain('old');
  const content = applyEdits(source,[{find:'old',replace:'$&'}]);
  expect(changes({content:source,description:''},{content,description:''})).toMatchObject({line:2,removed:['old'],added:['$&']});
});

it('rejects ambiguous or stale replacements', () => {
  for (const find of ['abc','missing','']) expect(() => applyEdits('abc abc',[{find,replace:'x'}])).toThrow();
});

it('recognizes a thinking-only edit as an unsaved draft', () => {
  const draft = {description:'', content:'Review', model:'gpt-6.2-sol'};
  expect(changes(draft,{...draft,reasoningEffort:'high'}).fields).toEqual(['reasoningEffort']);
});
