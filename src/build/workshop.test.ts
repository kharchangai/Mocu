import { expect, it } from 'vitest';
import { applyEdits, changes, historyKey, relevantLogs, requestWorkshopReply, sourceWindow, testGraph, workshopProposalContent, workshopTerminalSession } from './workshop';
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

it('protects a partially visible entry and accepts a corrected patch', () => {
  const source = 'x'.repeat(25000) + '\nreturn oldValue;';
  expect(() => workshopProposalContent(source, 'return newValue;')).toThrow('Omit draft.content');
  expect(workshopProposalContent(source, undefined, [{find:'return oldValue;',replace:'return newValue;'}]))
    .toBe('x'.repeat(25000) + '\nreturn newValue;');
});

it('reuses terminal requests without running them twice', async () => {
  const runs: string[] = [];
  const session = workshopTerminalSession(async command => {
    runs.push(command);
    return 'output';
  }, new AbortController().signal);
  for (const command of ['inspect','declined']) {
    const result = await session(command);
    expect(await session(command)).toEqual({...result,reused:true});
  }
  expect(runs).toEqual(['inspect','declined']);
});

it('recognizes a thinking-only edit as an unsaved draft', () => {
  const draft = {description:'', content:'Review', model:'gpt-6.2-sol'};
  expect(changes(draft,{...draft,reasoningEffort:'high'}).fields).toEqual(['reasoningEffort']);
});

it('recovers a targeted patch after truncated JSON and a length-limited reply', async () => {
  const replies = [
    {content:'{"edits":[{"find":"old","replace":"'},
    {content:'Working on it', truncated:true},
    {content:'{"edits":[{"find":"old","replace":"new"}]}'},
  ];
  const result = await requestWorkshopReply(async correction => {
    if (replies.length < 3) expect(correction).toContain('targeted edits');
    return replies.shift()!;
  }, new AbortController().signal, () => {});
  expect(applyEdits('old', result.edits)).toBe('new');
  expect(replies).toHaveLength(0);
});

it('stops recovery when the user cancels', async () => {
  const controller = new AbortController();
  let calls = 0;
  await expect(requestWorkshopReply(async () => {
    calls++;
    return {content:''};
  }, controller.signal, () => controller.abort())).rejects.toMatchObject({name:'AbortError'});
  expect(calls).toBe(1);
});
