import { AIMessage } from '@langchain/core/messages';
import { afterEach, expect, it, vi } from 'vitest';
import { answerBuildRequest } from './build-assistant';
import { loadSystems, storeSystems } from './storage';
import { readBuildRuns, saveBuildRun } from './run-history';
import { runWorkshopAgent } from './workshop-agent';
import { assistantGraph } from './assistant-graph';
import { inspectRun } from './build-tools';

const { stream, install } = vi.hoisted(() => ({ stream: vi.fn(), install: vi.fn() }));
vi.mock('../services/ai/model-stream', () => ({ streamChatModelWithTrace: stream }));
vi.mock('../services/ai/llm', async importOriginal => ({
  ...await importOriginal<typeof import('../services/ai/llm')>(),
  getSavedAgentLlm: async () => ({ model:'test-model', bindTools: () => ({}) }),
}));
vi.mock('./resources', () => ({
  createResource: install,
  loadCatalog: async () => ({ agents: [{ agentName: 'Writer' }], skills: [], extensions: [], servers: [] }),
}));

afterEach(() => vi.unstubAllGlobals());

it('installs a missing resource, saves a valid graph, and supports a follow-up on that graph', async () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key), setItem: (key: string, value: string) => values.set(key, value) });
  vi.stubGlobal('window', new EventTarget());
  install.mockResolvedValue('Writer');
  const graph = {
    name: 'Reports',
    nodes: [
      { id: 'input', kind: 'input', ref: '', title: 'Input', x: 30, y: 30 },
      { id: 'agent', kind: 'agent', ref: 'Writer', title: 'Writer', x: 300, y: 30, input:'Report\n' + 'x'.repeat(30_000),
        placement:{mode:'desktop_only',deviceId:'writer-device'} },
    ],
    edges: [{ from: 'input', to: 'agent', kind: 'flow' }],
  };
  stream.mockResolvedValueOnce(new AIMessage({ content: '', response_metadata:{finish_reason:'length'}, tool_calls: [
    { id: 'truncated', name: 'install_build_resource', args: { kind: 'agent', name: 'Partial', description: 'Incomplete', content: 'Partial draft' } },
  ] })).mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: [
    { id: '1', name: 'install_build_resource', args: { kind: 'agent', name: 'Writer', description: 'Report writer', content: 'Write a concise report.' } },
  ] })).mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: [
    { id: '2', name: 'manage_build_graph', args: { action: 'create', name:graph.name, requireRunnable:true, edits:[
      ...graph.nodes.map(node => ({op:'add_node',node})), {op:'add_edge',edge:graph.edges[0]},
      {op:'set_project_path',projectPath:'E:/reports'},
    ] } },
  ] })).mockResolvedValueOnce(new AIMessage('The workflow is ready.'));
  const saved = vi.fn();
  const signal = new AbortController().signal;
  const first = await answerBuildRequest([], 'Build a reporting workflow', undefined, signal, vi.fn(), saved);
  const [created] = loadSystems();
  expect(created).toMatchObject(graph);
  expect(saved).toHaveBeenCalledWith(created.id);
  expect(install).toHaveBeenCalledTimes(1);
  expect(install).toHaveBeenCalledWith('agent', 'Writer', expect.objectContaining({ content: 'Write a concise report.' }));
  stream.mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: [
    { id:'inspect', name:'manage_build_graph', args:{action:'inspect'} },
  ] })).mockImplementationOnce(async ({messages}) => {
    expect(messages.at(-1).text).not.toContain('x'.repeat(1000));
    const {revision} = JSON.parse(messages.at(-1).text);
    return new AIMessage({content:'',tool_calls:[{id:'patch',name:'manage_build_graph',args:{action:'patch',revision,edits:[
      {op:'update_edge',index:0,changes:{field:'report'}},
    ],requireRunnable:true}}]});
  }).mockResolvedValueOnce(new AIMessage('Updated the report connection.'));
  await answerBuildRequest(first.history, 'Map the input to the report field.', created.id, signal, vi.fn(), saved);
  expect(loadSystems()).toEqual([{...created,edges:[{...created.edges[0],field:'report'}]}]);
  expect(stream.mock.calls[4][0].messages[0].text).toContain(created.id);
  saveBuildRun({
    id: 'failed-run', graph: created, startedAt: new Date().toISOString(), status: 'failed',
    steps: { agent: { status: 'error', error: 'Invalid input',
      tools: [{ id: 'read', name: 'read_file', status: 'done', output: 'Original report' }] } },
  });
  stream.mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: [
    { id: '4', name: 'inspect_build_run', args: { runId: 'failed-run', nodeId: 'agent' } },
  ] })).mockResolvedValueOnce(new AIMessage('The agent failed with invalid input.'));
  await answerBuildRequest(first.history, 'Why did it fail?', created.id, signal, vi.fn(), saved);
  const { messages } = stream.mock.calls[stream.mock.calls.length - 1][0];
  expect(messages[messages.length - 1].text).toContain('Original report');
}, 20000);

it('reads past run payloads by page without exposing another workflow to a scoped agent', async () => {
  const values = new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(key:string) => values.get(key),setItem:(key:string,value:string) => values.set(key,value)});
  vi.stubGlobal('window',new EventTarget());
  const graph = { id:'first',name:'Historical system',projectPath:'',edges:[],
    nodes:[{id:'node',kind:'agent' as const,ref:'Writer',title:'Writer',x:0,y:0}] };
  saveBuildRun({id:'past-run',graph,status:'completed',startedAt:'2026-12-22T12:00:00Z',steps:{node:{
    status:'done',tools:[{id:'call',name:'read_file',status:'done',output:'A'.repeat(8000) + 'tail'}],
  }}});
  const args = {runId:'past-run',nodeId:'node',toolId:'call',field:'output' as const};
  expect(JSON.parse(await inspectRun.invoke(args))).toMatchObject({total:8004,nextOffset:8000});
  expect(JSON.parse(await inspectRun.invoke({...args,offset:8000}))).toMatchObject({content:'tail',nextOffset:null});
  await expect(inspectRun.invoke({...args,systemId:'first'},{configurable:{buildSystemId:'another-system'}})).rejects.toThrow('Run not found');
});

it('continues a staged build until the main workflow is saved, run and reported', async () => {
  const values = new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(key:string) => values.get(key),setItem:(key:string,value:string) => values.set(key,value)});
  vi.stubGlobal('window',new EventTarget());
  const call = (id:string,name:string,args:Record<string,unknown>) => ({id,name,args});
  const respond = (...tool_calls: ReturnType<typeof call>[]) => new AIMessage({content:'',tool_calls});
  const source = {id:'input',kind:'input',ref:'',title:'Input',x:30,y:30};
  const flow = (to:string) => ({op:'add_edge',edge:{from:'input',to,kind:'flow'}});
  let mainId = '';
  stream.mockResolvedValueOnce(respond(call('read','read_build_architecture',{action:'read'})))
    .mockImplementationOnce(async ({messages}) => {
      expect(JSON.parse(messages.at(-1).text).content).toContain('Build the Totals workflow and a Sum subworkflow');
      return respond(call('plan','track_build_plan',{action:'start',title:'Build and run totals',steps:[
    {id:'build',title:'Build the nested workflow and main graph'},
    {id:'run',title:'Validate and run the main graph'},
      ]}));
    }).mockResolvedValueOnce(respond(call('child','manage_build_graph',{action:'create',name:'Sum subworkflow',edits:[
    {op:'add_node',node:source},
    {op:'add_node',node:{...source,id:'sum',kind:'tool',ref:'data',command:'sum',title:'Sum',x:300}},
    flow('sum'),
  ]}))).mockImplementationOnce(async ({messages}) => {
    const {saved} = JSON.parse(messages.at(-1).text);
    return respond(call('main','manage_build_graph',{action:'create',name:'Totals',edits:[
      {op:'add_node',node:source},
      {op:'add_node',node:{...source,id:'child',kind:'system',ref:saved,title:'Calculate total',x:300}},
      flow('child'),
    ]}));
  }).mockImplementationOnce(async ({messages}) => {
    mainId = JSON.parse(messages.at(-1).text).saved;
    return respond(call('main-target','track_build_plan',{action:'target',systemId:mainId}),
      call('built','track_build_plan',{action:'update',stepId:'build',status:'done'}));
  }).mockResolvedValueOnce(new AIMessage('Done too early.'))
    .mockImplementationOnce(async ({messages}) => {
      expect(messages.at(-1).text).toContain('Validate the current revision');
      return respond(call('validate','manage_build_graph',{action:'validate'}));
    }).mockResolvedValueOnce(new AIMessage('Validation passed; done too early again.'))
    .mockImplementationOnce(async ({messages}) => {
      expect(messages.at(-1).text).toContain('no successful run');
      return respond(call('execute','manage_build_graph',{action:'run',input:'[1,2,3]'}));
    }).mockImplementationOnce(async ({messages}) => {
      expect(JSON.parse(messages.at(-1).text)).toMatchObject({id:mainId,runId:expect.any(String),output:'6'});
      return respond(call('ran','track_build_plan',{action:'update',stepId:'run',status:'done'}));
    }).mockResolvedValueOnce(new AIMessage('The Totals workflow ran and returned 6.'));
  const onTarget = vi.fn(), onPlan = vi.fn(), onRun = vi.fn();
  const result = await answerBuildRequest([], 'Build and run the attached design.', undefined,
    new AbortController().signal, vi.fn(), onTarget, undefined, {runRequested:true,onPlan,onRun,
      architecture:{name:'totals.md',markdown:'# Totals\nBuild the Totals workflow and a Sum subworkflow; test [1,2,3].'}});
  expect(result.answer).toBe('The Totals workflow ran and returned 6.');
  expect(onTarget).toHaveBeenLastCalledWith(mainId);
  expect(onPlan).toHaveBeenLastCalledWith(expect.objectContaining({steps:[
    expect.objectContaining({id:'build',status:'done'}),expect.objectContaining({id:'run',status:'done'}),
  ]}));
  const [run] = readBuildRuns(mainId);
  expect(run).toMatchObject({status:'completed',output:'6'});
  expect(onRun).toHaveBeenCalledWith(expect.objectContaining({id:run.id,systemId:mainId,status:'completed'}));
}, 20000);

it('rejects stale and invalid patches without modifying the saved workflow', async () => {
  const values = new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(key:string) => values.get(key),setItem:(key:string,value:string) => values.set(key,value)});
  vi.stubGlobal('window',new EventTarget());
  const saved = vi.fn();
  const graph = assistantGraph(undefined,'',saved);
  const {saved:id,revision} = JSON.parse(await graph.invoke({action:'create',name:'Original'}));
  const [current] = loadSystems();
  storeSystems([{...current,name:'Concurrent change'}]);
  await expect(graph.invoke({action:'patch',id,revision,edits:[{op:'rename',name:'Stale overwrite'}]})).rejects.toThrow('Workflow changed');
  const inspected = JSON.parse(await graph.invoke({action:'inspect',id}));
  await expect(graph.invoke({action:'patch',id,revision:inspected.revision,edits:[
    {op:'add_edge',edge:{from:'missing',to:'also-missing',kind:'flow'}},
  ]})).rejects.toThrow('Invalid connection');
  expect(loadSystems()).toEqual([{...current,name:'Concurrent change'}]);
  expect(saved).toHaveBeenCalledTimes(1);
});

it.each(['open milestone', 'tool limit'] as const)('reports saved progress despite reaching: %s', async scenario => {
  const values = new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(key:string) => values.get(key),setItem:(key:string,value:string) => values.set(key,value)});
  vi.stubGlobal('window',new EventTarget());
  const respond = (id:string,name:string,args:Record<string,unknown>) =>
    new AIMessage({content:'',tool_calls:[{id,name,args}]});
  const title = 'Repair or create required resources';
  const callsBefore = stream.mock.calls.length;
  stream.mockResolvedValueOnce(respond('plan','track_build_plan',{action:'start',title:'Repair totals',steps:[{id:'resources',title}]}))
    .mockResolvedValueOnce(respond('create','manage_build_graph',{action:'create',name:'Totals',requireRunnable:true,edits:[
      {op:'add_node',node:{id:'input',kind:'input',ref:'',title:'Input',x:30,y:30}},
      {op:'add_node',node:{id:'sum',kind:'tool',ref:'data',command:'sum',title:'Sum',x:300,y:30}},
      {op:'add_edge',edge:{from:'input',to:'sum',kind:'flow'}},
    ]}));
  if (scenario === 'tool limit') {
    for (let index = 0; index < 63; index++) {
      stream.mockResolvedValueOnce(respond('inspect-' + index,'manage_build_graph',{action:'inspect',offset:index % 2}));
    }
  } else {
    stream.mockResolvedValueOnce(new AIMessage('The graph was saved and validated.'))
      .mockImplementationOnce(async ({messages}) => {
        expect(messages.at(-1).text).toContain('Reconcile these open milestones');
        return new AIMessage('The graph was saved and validated; the review was not verified.');
      });
  }
  const onPlan = vi.fn();
  const onRun = vi.fn();
  const {answer,history} = await answerBuildRequest([], 'Repair the workflow.', undefined,
    new AbortController().signal, vi.fn(), vi.fn(), undefined, {onPlan,onRun,runRequested:scenario === 'tool limit'});
  expect(answer).toContain('Open milestones: ' + title);
  expect(history[history.length - 1]?.text).toBe(answer);
  expect(loadSystems()).toEqual([expect.objectContaining({name:'Totals'})]);
  expect(onPlan).toHaveBeenLastCalledWith(expect.objectContaining({steps:[{id:'resources',title,status:'pending'}]}));
  expect(onRun).not.toHaveBeenCalled();
  if (scenario === 'tool limit') {
    expect(answer).toContain('paused after reaching its tool limit');
    expect(answer).toContain('Graph changes saved');
    expect(answer).toContain('passed static validation');
    expect(answer).toContain('Remaining verification: Execution was requested');
    expect(stream.mock.calls).toHaveLength(callsBefore + 65);
  } else {
    expect(answer).toContain('the review was not verified');
    expect(stream.mock.calls).toHaveLength(callsBefore + 4);
  }
});

it('discovers one built-in tool, inspects its contract, and invokes it on demand', async () => {
  const values = new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(key:string) => values.get(key),setItem:(key:string,value:string) => values.set(key,value)});
  const {assistantResources} = await import('./assistant-resources');
  const resources = assistantResources('');
  expect(JSON.parse(await resources.invoke({action:'search',kind:'tool',query:'data sum',limit:1}))).toMatchObject({
    items:[{ref:'data',command:'sum'}],
  });
  expect(JSON.parse(await resources.invoke({action:'inspect',kind:'tool',ref:'filesystem'}))).toEqual(expect.arrayContaining([
    expect.objectContaining({name:'read_file',inputSchema:expect.objectContaining({type:'object'})}),
  ]));
  expect(await resources.invoke({action:'invoke',kind:'tool',ref:'data',command:'sum',input:[1,2,3]})).toBe('6');
});

it('updates a large draft through consecutive native tool calls', async () => {
  const text = 'x'.repeat(30_000);
  const updateDraft = vi.fn();
  stream.mockResolvedValueOnce(new AIMessage({content:'', tool_calls:[
    {id:'replace', name:'update_resource_draft', args:{content:text}},
  ]})).mockResolvedValueOnce(new AIMessage({content:'', tool_calls:[
    {id:'append', name:'update_resource_draft', args:{append:'\nlast line'}},
  ]})).mockResolvedValueOnce(new AIMessage('Draft ready.'));
  expect(await runWorkshopAgent({
    kind:'agent', name:'Example', draft:{description:'Example', content:'old'},
    prompt:'Replace the draft and add a last line.', messages:[], projectPath:'', context:{},
    signal:new AbortController().signal, onActivity:vi.fn(), updateDraft,
    prepareTest:vi.fn(), onDiskChange:vi.fn(),
  })).toBe('Draft ready.');
  expect(updateDraft).toHaveBeenLastCalledWith({content:text + '\nlast line'}, undefined);
});
