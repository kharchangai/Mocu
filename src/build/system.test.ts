import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeExtensionCommand } from '../extensions/services/extension-service';
import { acceptsEdge, executeSystem, executionOrder, resolveNodeInput, type Catalog, type Node, type System } from './system';
import { readBuildRuns } from './run-history';

vi.mock('../extensions/services/extension-service', () => ({ executeExtensionCommand: vi.fn() }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const input: Node = { id: 'input', kind: 'input', ref: '', title: 'Input', x: 0, y: 0 };
const agent: Node = { ...input, id: 'agent', kind: 'agent', ref: 'Writer' };
const mcp: Node = { ...input, id: 'mcp', kind: 'mcp', ref: 'records' };
const skill: Node = { ...input, id: 'skill', kind: 'skill', ref: 'review' };
const extension: Node = { ...input, id: 'extension', kind: 'extension', ref: 'com.mocu.transform' };

describe('Build graph', () => {
  it('runs the portable data tool through the ordinary Build entry point', async () => {
    const sum: Node = {...input,id:'sum',kind:'tool',ref:'data',command:'sum'};
    const graph: System = {id:'portable',name:'Portable',projectPath:'',nodes:[input,sum],
      edges:[{from:'input',to:'sum',kind:'flow'}]};
    await expect(executeSystem(graph,{agents:[],skills:[],extensions:[],servers:[]},
      '[1,2,3]',new AbortController().signal,vi.fn())).resolves.toBe(6);
  });
  it('passes a nested workflow result to the parent and rejects recursive calls', async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key),
      setItem: (key: string, value: string) => stored.set(key, value),
    });
    const call: Node = { ...input, id: 'call', kind: 'system', ref: 'child' };
    const parent: System = { id: 'parent', name: 'Parent', projectPath: '', nodes: [input, call],
      edges: [{ from: input.id, to: call.id, kind: 'flow' }] };
    const child: System = { ...parent, id: 'child', name: 'Child', nodes: [input, { ...extension, command: 'transform' }],
      edges: [{ from: input.id, to: extension.id, kind: 'flow' }] };
    const { storeSystems } = await import('./storage');
    storeSystems([parent, child]);
    const catalog: Catalog = { agents: [], skills: [], servers: [], extensions: [{
      path: 'extension', manifestPath: 'extension/manifest.json',
      manifest: { id: extension.ref, name: 'Transform', description: 'Transforms data', runtime: 'node',
        version: '0.1.0', entry: 'index.cjs', commands: [{ id: 'transform', title: 'Transform' }] },
    }] };
    vi.mocked(executeExtensionCommand).mockResolvedValueOnce({ success: true, output: { value: 7 } });
    await expect(executeSystem(parent, catalog, 'start', new AbortController().signal, vi.fn())).resolves.toEqual({ value: 7 });
    storeSystems([parent, { ...child, nodes: [input, { ...call, ref: 'parent' }], edges: parent.edges }]);
    await expect(executeSystem(parent, catalog, '', new AbortController().signal, vi.fn())).rejects.toThrow(/Circular workflow call/);
  });
  it('maps several upstream results and fixed arguments into named command inputs', () => {
    const values = new Map<string, unknown>([['agent', 'Summary'], ['extension', { rows: [1, 2] }], ['mcp', 42]]);
    expect(resolveNodeInput({ ...agent, inputFields: { limit: '5' } }, [
      { from: 'agent', to: 'next', kind: 'flow', field: 'summary' },
      { from: 'extension', to: 'next', kind: 'flow', field: 'items', outputPath: 'rows' },
      { from: 'mcp', to: 'next', kind: 'flow', field: 'items' },
    ], values, '')).toEqual({ summary: 'Summary', items: [[1, 2], 42], limit: 5 });
  });
  const system: System = {
    id: 'workflow', name: 'Workflow', projectPath: '',
    nodes: [agent, extension, skill, mcp, input],
    edges: [
      { from: input.id, to: mcp.id, kind: 'flow' },
      { from: mcp.id, to: agent.id, kind: 'flow' },
      { from: skill.id, to: agent.id, kind: 'capability' },
    ],
  };

  it('runs connected steps in dependency order and skips parked resources and capabilities', () => {
    expect(executionOrder(system).map(({ id }) => id)).toEqual(['input', 'mcp', 'agent']);
  });

  it('rejects a cycle in the data flow', () => {
    expect(() => executionOrder({ ...system, edges: [...system.edges, { from: 'agent', to: 'mcp', kind: 'flow' }] })).toThrow(/loop/);
  });

  it('accepts capabilities on agents and data on runnable steps', () => {
    expect(acceptsEdge(skill, agent, 'capability')).toBe(true);
    expect(acceptsEdge(skill, extension, 'flow')).toBe(false);
    expect(acceptsEdge(extension, mcp, 'flow')).toBe(true);
    expect(acceptsEdge(agent, input, 'flow')).toBe(false);
  });

  it('passes extension output to the next command and stops on a failed response', async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key),
      setItem: (key: string, value: string) => stored.set(key, value),
    });
    const first = { ...extension, command: 'transform', input: '{"amount":2}' };
    const second = { ...first, id: 'check', input: '{{input}}' };
    const graph: System = { ...system, nodes: [input, first, second], edges: [
      { from: input.id, to: first.id, kind: 'flow' },
      { from: first.id, to: second.id, kind: 'flow' },
    ] };
    const catalog: Catalog = { agents: [], skills: [], servers: [], extensions: [{
      path: 'extension', manifestPath: 'extension/manifest.json',
      manifest: { id: extension.ref, name: 'Transform', description: 'Transforms data', runtime: 'node',
        version: '0.1.0', entry: 'index.cjs', commands: [{ id: 'transform', title: 'Transform' }] },
    }] };
    vi.mocked(executeExtensionCommand).mockResolvedValueOnce({ success: true, output: { amount: 4 } })
      .mockResolvedValueOnce({ success: false, error: 'Invalid amount' });
    const report = vi.fn();
    await expect(executeSystem(graph, catalog, '', new AbortController().signal, report)).rejects.toThrow('Invalid amount');
    expect(executeExtensionCommand).toHaveBeenNthCalledWith(2, catalog.extensions[0], 'transform', { amount: 4 }, expect.anything());
    expect(report).toHaveBeenCalledWith(second.id, 'error', 'Invalid amount');
    expect(readBuildRuns(graph.id)[0]).toMatchObject({
      graph, status: 'failed',
      steps: {
        [first.id]: { status: 'done', output: '{"amount":4}' },
        [second.id]: { status: 'error', input: '{"amount":4}', error: 'Invalid amount' },
      },
    });
  });

  it('starts independent steps together, waits at the join and returns final output', async () => {
    const make = (id: string) => ({ ...extension, id, command: id, title: id });
    const first = make('first'), second = make('second'), join = make('join');
    const graph: System = { ...system, nodes: [first, second, join], edges: [
      { from: 'first', to: 'join', kind: 'flow' },
      { from: 'second', to: 'join', kind: 'flow', orderOnly: true },
    ] };
    const catalog: Catalog = { agents: [], skills: [], servers: [], extensions: [{
      path: 'extension', manifestPath: 'extension/manifest.json',
      manifest: { id: extension.ref, name: 'Transform', description: 'Transforms data', runtime: 'node',
        version: '0.1.0', entry: 'index.cjs', commands: graph.nodes.map(({ id }) => ({ id, title: id })) },
    }] };
    const finishes = new Map<string, (value: unknown) => void>();
    const call = vi.mocked(executeExtensionCommand).mockReset().mockImplementation(
      async (_, command) => new Promise((resolve) => finishes.set(command, resolve)),
    );
    const execution = executeSystem(graph, catalog, '', new AbortController().signal, vi.fn());
    await vi.waitFor(() => expect([...finishes.keys()]).toEqual(['first', 'second']));
    expect(call.mock.calls[0][2]).toBeUndefined();
    finishes.get('first')!({ success: true, output: 4 });
    await Promise.resolve();
    expect(finishes.has('join')).toBe(false);
    finishes.get('second')!({ success: true, output: 9 });
    await vi.waitFor(() => expect(finishes.has('join')).toBe(true));
    expect(call.mock.calls[2][2]).toBe(4);
    finishes.get('join')!({ success: true, output: 'finished' });
    await expect(execution).resolves.toBe('finished');
  });

  it('rejects disconnected cards before starting the workflow', async () => {
    await expect(executeSystem(system, { agents: [], skills: [], extensions: [], servers: [] }, '',
      new AbortController().signal, vi.fn())).rejects.toThrow(/unconnected cards/);
  });
});
