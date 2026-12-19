import { describe, expect, it, vi, beforeEach } from 'vitest';
import { executeSystem, type Catalog, type Edge, type Node, type System } from './system';
import { validateGraph } from './storage';
import { cardPorts } from './ports';
import { decide as runDecision, initialDecision } from './decision';
import { loadSystems } from './storage';

const { run, decide, builtin, agentRun } = vi.hoisted(() => ({ run: vi.fn(), decide: vi.fn(), builtin: vi.fn(), agentRun: vi.fn() }));
vi.mock('../extensions/services/extension-service', () => ({ executeExtensionCommand: run }));
vi.mock('../services/ai/tools/decision/Jev_model', () => ({ getJevDecision: decide }));
vi.mock('../chat/agent/agent-runner', () => ({ runAgent: agentRun, buildBuiltinTools: () => ({ notes: [{ name: 'read_note', invoke: builtin }] }) }));
const signal = new AbortController().signal;
const node = (id: string, kind: Node['kind'] = 'extension'): Node =>
  ({ id, title: id, kind, ref: 'ext', command: id, x: 0, y: 0 });
const start = node('input','input'), first = node('first'), second = node('second'), other = node('other'), join = node('join');
const gate: Node = { ...node('if','condition'), rule: { op:'greater', path:'amount', expected:'10' } };
const flow = (from: Node, to: Node, branch?: Edge['branch']): Edge => ({ from: from.id, to: to.id, kind: 'flow', branch });
const graph = (nodes: Node[], edges: Edge[]): System => ({ id:'test', name:'Routes', projectPath:'', nodes, edges });
const catalog = { agents:[], skills:[], servers:[], extensions:[{manifest:{id:'ext', commands:[first, second, other, join]}}] } as unknown as Catalog;
beforeEach(() => {
  run.mockReset().mockImplementation(async (_, id, data) => ({ jsonrpc:'2.0', result:{success:true, output:{id,data}} }));
});

describe('Build routing', () => {
  it.each(['yes', 'no'])('passes the original request to the selected agent on %s', async branch => {
    const request = 'سلام، امروز حالت چطوره؟';
    const decision: Node = { ...node('d', 'decision'), decision: {
      type: 'choice', question: 'Friendly?', options: [{id:'yes',label:'Yes'}, {id:'no',label:'No'}],
    }};
    const yes = {...node('yes','agent'), ref:'Friendly'};
    const no = {...node('no','agent'), ref:'Other'};
    const agents = [yes, no].map(n => ({agentName:n.ref, agents:[], skills:[], extensions:[], tools:[], toolSelectionConfigured:true}));
    const system = graph([start,decision,yes,no], [
      {...flow(start,decision), field:'request'}, flow(decision,yes,'yes'), flow(decision,no,'no'),
    ]);
    decide.mockResolvedValueOnce({answers:{route:{choice:branch}}});
    agentRun.mockReset().mockResolvedValue('response');
    await expect(executeSystem(system, {...catalog, agents} as unknown as Catalog, request, signal, vi.fn())).resolves.toBe('response');
    expect(agentRun).toHaveBeenCalledTimes(1);
    expect(agentRun.mock.calls[0][0].agent.agentName).toBe(branch === 'yes' ? 'Friendly' : 'Other');
    expect(JSON.parse(agentRun.mock.calls[0][0].userMessage)).toEqual({request});
  });
  it('lets a downstream extension retrieve an earlier output or the original input', async () => {
    const last = {...join, input:'{{steps.first.data}}'};
    const system = graph([start,first,second,last],[flow(start,first),flow(first,second),flow(second,last)]);
    await executeSystem(system,catalog,'original',signal,vi.fn());
    expect(run.mock.calls[2][2]).toBe('original');
    last.input = '{{request}}';
    await executeSystem(system,catalog,'new request',signal,vi.fn());
    expect(run.mock.calls[5][2]).toBe('new request');
  });
  it.each([2, 20])('executes only matching branches, joins active inputs at %i', async amount => {
    const system = graph([start,gate,first,second,other,join], [
      flow(start,gate),flow(gate,first,'yes'),flow(gate,second,'yes'),flow(gate,other,'no'),
      flow(first,join),flow(second,join),flow(other,join),
    ]);
    validateGraph(system);
    const report = vi.fn();
    const result = await executeSystem(system,catalog,{amount},signal,report);
    const active = amount > 10 ? ['first','second'] : ['other'];
    expect(run.mock.calls.map(c => c[1])).toEqual([...active, 'join']);
    const values = active.map(id => ({id,data:{amount}}));
    expect(result).toEqual({id:'join',data:values.length === 1 ? values[0] : values});
    expect(report).toHaveBeenCalledWith(amount > 10 ? 'other' : 'first','skipped');
    const slots = cardPorts(gate,system).slots.filter(s => s.output);
    expect(new Set(slots.map(s => s.y)).size).toBe(slots.length);
  });
  it('passes replies back once before continuing and excludes skipped sinks', async () => {
    const system = graph([start,first,second,other,join], [
      flow(start,first),{ ...flow(first,second), kind:'call' },{...flow(first,other),route:'off'},flow(first,join),
    ]);
    validateGraph(system);
    await executeSystem(system,catalog,'begin',signal,vi.fn());
    expect(run.mock.calls.map(c => c[1])).toEqual(['first','second','first','join']);
    expect(run.mock.calls[2][2]).toEqual({id:'second',data:{id:'first',data:'begin'}});
    expect(() => validateGraph({...system,edges:[...system.edges,flow(second,first)]})).toThrow(/separate/);
  });
  it('maps a child output back into a named argument for the second tool invocation', async () => {
    const tool = {...node('notes','tool'),ref:'notes',command:'read_note'};
    builtin.mockResolvedValueOnce('{"lookup":"id"}').mockResolvedValueOnce('finished');
    const system = graph([start,tool,first], [flow(start,tool), {
      ...flow(tool, first), kind:'call', outputPath:'lookup', returnPath:'data', returnField:'key',
    }]);
    expect(await executeSystem(system,catalog,{},signal,vi.fn())).toBe('finished');
    expect(builtin).toHaveBeenLastCalledWith({ key:'id' }, expect.anything());
  });
  it('supports multiple named routes and built-in commands', async () => {
    const tool = {...node('notes','tool'),ref:'notes',command:'read_note'};
    builtin.mockResolvedValueOnce('{"routes":["a","b"],"value":7}');
    const system = graph([start,tool,first,other,second], [flow(start,tool),
      ...[first,second,other].map((target,index) => ({...flow(tool,target),route:'abc'[index],outputPath:'value'}))]);
    await executeSystem(system,catalog,{},signal,vi.fn());
    expect(run.mock.calls.map(c => [c[1],c[2]])).toEqual([['first',7],['second',7]]);
  });
  it('routes Choice by stable ID and preserves the original input', async () => {
    const d: Node = {...node('d','decision'), decision:{...initialDecision(),question:'Pick a team'}};
    const system = graph([start,d,first,second,other],[flow(start,d),
      ...[first,second,other].map((n,i) => flow(d,n,'opt_' + i))]);
    validateGraph(system);
    d.decision!.options![2].label = 'Support';
    decide.mockResolvedValueOnce({answers:{route:{choice:'opt_2'}}});
    await executeSystem(system,catalog,'issue',signal,vi.fn());
    expect(run.mock.calls.map(c => [c[1],c[2]])).toEqual([['other','issue']]);
    expect(decide.mock.lastCall?.[0].questions.route.criteria.opt_2).toBe('Support');
    expect(cardPorts(d,system).slots.some(s => s.label === 'Support')).toBe(true);
    expect(() => validateGraph({...system, edges:[flow(d,first,'unknown')]})).toThrow(/valid output/);
  });
  it('rounds the Score for routing but exposes the exact grade', async () => {
    const d: Node = {...node('d','decision'),decision:{...initialDecision(),type:'score',question:'Severity?',includeResult:true}};
    decide.mockResolvedValueOnce({answers:{route:{score:1.75}}});
    const result = await executeSystem(graph([start,d],[flow(start,d)]),catalog,'issue',signal,vi.fn());
    expect(result).toMatchObject({branch:'opt_2',decision:{score:1.75},input:'issue'});
    expect(decide.mock.lastCall?.[0].questions.route.criteria).toEqual(['Option A','Option B','Option C']);
  });
  it('uses the Noul threshold and rejects invalid model answers', async () => {
    const config = {type:'noul',threshold:0.8,question:'Relevant?'} as const;
    decide.mockResolvedValueOnce({answers:{route:{noul:0.7}}}).mockResolvedValueOnce({});
    expect((await runDecision(config,'test',signal)).branch).toBe('no');
    await expect(runDecision(config,'test',signal)).rejects.toThrow(/valid/);
  });
  it('migrates old decision rules without losing connections', () => {
    const legacy = graph([start,gate,first],[flow(start,gate),flow(gate,first,'yes')]);
    vi.stubGlobal('localStorage',{getItem:()=>JSON.stringify([legacy]).replace('"greater"','"decision"')});
    try {
      const restored = loadSystems()[0];
      validateGraph(restored);
      expect(restored.nodes[1]).toMatchObject({kind:'decision',decision:{type:'choice',question:'10'}});
      expect(restored.nodes[1].rule).toBeUndefined();
      expect(restored.edges).toEqual(legacy.edges);
    } finally { vi.unstubAllGlobals(); }
  });
});

it('starts only the matching trigger path and preserves the event payload',async()=>{
  const a={...node('a','input'),ref:'trigger'},b={...node('b','input'),ref:'trigger'};
  const system=graph([a,b,first,second],[flow(a,first),flow(b,second)]);
  const data={path:'notes.md'};
  await executeSystem(system,catalog,data,signal,vi.fn(),[],a.id);
  expect(run).toHaveBeenCalledTimes(1);
  expect(run.mock.calls[0].slice(1,3)).toEqual(['first',data]);
});
