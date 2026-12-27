import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { assistantExtensionFiles } from '../build/assistant-extension-files';
import { withBuildContext } from '../extensions/services/build-context';
import { AIMessage } from '@langchain/core/messages';
import { dispatchDesktopCommand } from './desktop-commands';
import { BUILD_SYSTEMS_CHANGED, loadSystems } from '../build/storage';
import { attachDesktopWorkspace, attachDesktopComposer } from './desktop-workspace';
import { handleAgentRun } from '../extensions/services/extension-agent-host';
import type { AvailableAgent } from '../chat/agent/agent-loader';

const diagnosticsFixture = vi.hoisted(() => ({
  stream: vi.fn(), findAgent: vi.fn(), scan: vi.fn(), respond: vi.fn(),
}));
vi.mock('../services/ai/model-stream', () => ({ streamChatModelWithTrace: diagnosticsFixture.stream }));
vi.mock('../services/ai/llm', async original => ({
  ...await original<typeof import('../services/ai/llm')>(),
  getSavedAgentLlm: async () => ({ model: 'test-model', bindTools: () => ({}) }),
}));
vi.mock('../services/ai/global-directory-prompt', () => ({ buildGlobalDirectoryPrompt: async () => '' }));
vi.mock('../chat/agent/agent-loader', async original => ({
  ...await original<typeof import('../chat/agent/agent-loader')>(),
  findAvailableAgent: diagnosticsFixture.findAgent,
}));
vi.mock('../extensions/services/extension-scanner', async original => ({
  ...await original<typeof import('../extensions/services/extension-scanner')>(),
  scanInstalledExtensions: diagnosticsFixture.scan,
}));
vi.mock('../extensions/services/extension-client', async original => ({
  ...await original<typeof import('../extensions/services/extension-client')>(),
  respondExtension: diagnosticsFixture.respond,
}));

vi.mock('../build/resources', () => ({
  loadCatalog: async () => ({ agents: [], skills: [], extensions: [], servers: [] }),
}));

const call = (command: string, args: unknown = {}) => dispatchDesktopCommand({ command, args });

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
});

afterEach(() => vi.unstubAllGlobals());

it('publishes JSON schemas for the supported command list', async () => {
  expect(await call('commands')).toEqual({
    version: 1,
    commands: expect.arrayContaining([expect.objectContaining({
      name: 'system.create',
      input: expect.objectContaining({ required: ['name'] }),
    })]),
  });
  await expect(call('toString')).rejects.toThrow('Unknown desktop command');
  await expect(call('doc.get', { file: '../outside.md' })).rejects.toThrow();
});

it('creates, edits, runs, traces and deletes a graph using the desktop Build store', async () => {
  const changed = vi.fn();
  window.addEventListener(BUILD_SYSTEMS_CHANGED, changed);
  const input = { id: 'input', kind: 'input', title: 'Input', ref: 'manual', x: 0, y: 0 };
  const graph = await call('system.create', {
    name: 'Sum',
    nodes: [input, { ...input, id: 'sum', kind: 'tool', title: 'Sum', ref: 'data', command: 'sum' }],
    edges: [{ from: 'input', to: 'sum', kind: 'flow' }],
  }) as { id: string };
  expect(await call('system.get', { id: graph.id })).toEqual(graph);
  await call('system.update', { id: graph.id, changes: { name: 'Total' }, expected: JSON.stringify(graph) });
  await expect(call('system.update', { id: graph.id, changes: { name: 'Stale' }, expected: JSON.stringify(graph) }))
    .rejects.toThrow('System changed');
  expect(loadSystems()[0].name).toBe('Total');

  const run = await call('system.run', { id: graph.id, input: [1, 2, 3] }) as { id: string };
  await vi.waitFor(async () => {
    expect(await call('run.get', { id: run.id })).toMatchObject({
      status: 'completed', steps: { sum: 'done' }, output: 6,
    });
  });
  const { historyId } = await call('run.get', { id: run.id }) as { historyId: string };
  expect(await call('run.trace', { id: historyId })).toMatchObject({ graph: { id: graph.id }, status: 'completed' });

  await expect(call('system.delete', { id: graph.id })).rejects.toThrow();
  await call('system.delete', { id: graph.id, confirm: true });
  expect(loadSystems()).toEqual([]);
  expect(changed).toHaveBeenCalledTimes(3);
});

it('sends only to the requested foreground conversation and requires explicit deletion', async () => {
  const send = vi.fn(async () => {});
  const stop = vi.fn();
  const remove = vi.fn();
  const unused = vi.fn();
  const unmount = attachDesktopWorkspace({
    chats: () => [{ id: 'chat-one', title: 'First chat', messages: ['hello'] }],
    projects: () => [], openChat: unused, newChat: unused, renameChat: unused, deleteChat: remove,
    openProject: async () => {}, createProject: async () => {}, updateProject: unused,
    deleteProject: async () => {}, closeProject: unused, navigate: unused,
  });
  const detach = attachDesktopComposer({ id: 'chat-one', send, stop });
  try {
    await expect(call('chat.send', { chatId: 'chat-two', text: 'Hello' })).rejects.toThrow('Open the requested chat');
    const job = await call('chat.send', { chatId: 'chat-one', text: 'Hello' }) as { id: string };
    await vi.waitFor(async () => expect(await call('job.get', { id: job.id })).toMatchObject({ status: 'completed' }));
    expect(send).toHaveBeenCalledWith({ chatId: 'chat-one', text: 'Hello' });
    await call('chat.stop', { chatId: 'chat-one' });
    expect(stop).toHaveBeenCalledTimes(1);
    await expect(call('chat.delete', { id: 'chat-one' })).rejects.toThrow();
    await call('chat.delete', { id: 'chat-one', confirm: true });
    expect(remove).toHaveBeenCalledWith('chat-one');
  } finally {
    detach();
    unmount();
  }
});

it('reads model and tool failures separately from the extension host reply, without saving payloads', async () => {
  const agent: AvailableAgent = {
    id: 'saved-agent', agentName: 'Diagnostic agent', path: '', description: '',
    mainInstruction: 'Instructions', agents: [], extensions: [], skills: [], tools: [], llm: null,
    toolSelectionConfigured: true,
  };
  diagnosticsFixture.findAgent.mockResolvedValue(agent);
  diagnosticsFixture.scan.mockResolvedValue([{ manifest: { id: 'test-extension', permissions: ['agents.invoke'] } }]);
  diagnosticsFixture.respond.mockResolvedValue(undefined);
  diagnosticsFixture.stream.mockReset()
    .mockResolvedValueOnce(new AIMessage({
      usage_metadata: { input_tokens: 7, output_tokens: 3, total_tokens: 10 }, content: '', tool_calls: [{ id: 'tool-call', name: 'missing_tool', args: { hidden: 'test-tool-argument' } }],
    }))
    .mockRejectedValueOnce(Object.assign(new Error('Rate limit: test-provider-secret'), { status: 429 }));
  await withBuildContext({ extensionId: 'test-extension', buildRunId: 'build-1', buildNodeId: 'node-1' },
    mocuParent => handleAgentRun('test-extension', 'host-request', { mocuParent, agentId: agent.id, input: 'test-private-prompt' }));

  const logs = await call('agent.logs', { extensionId: 'test-extension', since: '2000-01-01T00:00:00Z' }) as { id: string }[];
  expect(await call('model.calls', { buildRunId: 'build-1' })).toEqual(expect.arrayContaining([
    expect.objectContaining({ inputTokens: 7, outputTokens: 3, durationMs: expect.any(Number) }),
  ]));
  expect(logs).toHaveLength(1);
  const log = await call('agent.log', { id: logs[0].id });
  expect(log).toMatchObject({
    buildRunId: 'build-1', buildNodeId: 'node-1', extensionId: 'test-extension', requestId: 'host-request', status: 'failed',
    events: [
      { stage: 'agent', status: 'running' },
      { stage: 'model', status: 'running' },
      { stage: 'model', status: 'completed', usage: { inputTokens: 7, outputTokens: 3, costUsd: null } },
      { stage: 'tool', status: 'running', callId: 'tool-call' },
      { stage: 'tool', status: 'failed', callId: 'tool-call' },
      { stage: 'model', status: 'running' },
      { stage: 'model', status: 'failed', failure: { category: 'rate-limit', statusCode: 429 } },
      { stage: 'agent', status: 'failed' },
      { stage: 'host-reply', status: 'running', name: 'error' },
      { stage: 'host-reply', status: 'completed', name: 'error' },
    ],
  });
  expect(JSON.stringify(log)).not.toMatch(/test-private-prompt|test-tool-argument|test-provider-secret/);
  expect(await call('agent.logs', { extensionId: 'something-else' })).toEqual([]);
  expect(await call('agent.logs', { until: '2000-01-01T00:00:00Z' })).toEqual([]);

  diagnosticsFixture.stream.mockResolvedValueOnce(new AIMessage('Agent finished.'));
  diagnosticsFixture.respond.mockRejectedValueOnce(new Error('Extension disconnected'));
  await handleAgentRun('test-extension', 'reply-failure', { agentId: agent.id, input: 'Another request' });
  const [latest] = await call('agent.logs', { extensionId: 'test-extension', limit: 1 }) as { id: string }[];
  expect(await call('agent.log', { id: latest.id })).toMatchObject({
    requestId: 'reply-failure',
    status: 'completed',
    events: expect.arrayContaining([
      { stage: 'host-reply', status: 'failed', name: 'success', at: expect.any(String), failure: { category: 'connection' } },
    ]),
  });
});

it('persists desktop limits and rejects unsafe extension edits before execution', async () => {
  diagnosticsFixture.scan.mockResolvedValue([{ manifest: { id: 'demo', commands: [{ id: 'run' }] } }]);
  await call('timeout.set', { agentSeconds: 30, toolSeconds: 15, confirm: true });
  expect(await call('timeout.get')).toMatchObject({
    agentSeconds: 30, toolSeconds: 15, extensions: [{ id: 'demo', action: 'run', seconds: 900 }],
  });
  await expect(call('extension.file', { id: 'demo', action: 'edit', path: 'run.cjs', content: '' })).rejects.toThrow();
});

it('acknowledges a plain-text workshop save without parsing it as JSON', async () => {
  const invoke = vi.spyOn(assistantExtensionFiles, 'invoke').mockResolvedValueOnce('Saved: research.cjs.');
  try {
    expect(await call('extension.file', {
      id: 'demo', action: 'edit', path: 'research.cjs', content: 'module.exports = {};', confirm: true,
    })).toEqual({ saved: 'research.cjs' });
    expect(invoke).toHaveBeenCalledOnce();
  } finally {
    invoke.mockRestore();
  }
});

it('overrides saved input for a single CLI run and keeps downstream templates', async () => {
  const input = { id: 'input', kind: 'input', title: 'Input', ref: 'manual', x: 0, y: 0,
    input: '{"mode":"update","values":[10,20]}' };
  const { id } = await call('system.create', {
    name: 'Preview',
    nodes: [input, { ...input, id: 'sum', kind: 'tool', title: 'Sum', ref: 'data', command: 'sum', input: '{{steps.input.values}}' }],
    edges: [{ from: 'input', to: 'sum', kind: 'flow' }],
  }) as { id: string };
  await expect(call('system.run', { id, overrideInput: true })).rejects.toThrow('explicit input');
  const request = { mode: 'preview', values: [1, 2] };
  for (const options of [{ overrideInput: true }, {}, { overrideInput: false }]) {
    const run = await call('system.run', { id, input: request, ...options }) as { id: string };
    await vi.waitFor(async () => {
      expect(await call('run.get', { id: run.id })).toMatchObject({
        status: 'completed', output: options.overrideInput ? 3 : 30,
      });
    });
  }
  expect(await call('system.get', { id })).toMatchObject({ nodes: [input, expect.anything()] });
});
