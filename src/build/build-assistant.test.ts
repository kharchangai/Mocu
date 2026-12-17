import { AIMessage } from '@langchain/core/messages';
import { afterEach, expect, it, vi } from 'vitest';
import { answerBuildRequest } from './build-assistant';
import { loadSystems } from './storage';
import { saveBuildRun } from './run-history';

const { stream, install } = vi.hoisted(() => ({ stream: vi.fn(), install: vi.fn() }));
vi.mock('../services/ai/model-stream', () => ({ streamChatModelWithTrace: stream }));
vi.mock('../services/ai/llm', () => ({ getMainAgentLlm: async () => ({ bindTools: () => ({}) }) }));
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
      { id: 'agent', kind: 'agent', ref: 'Writer', title: 'Writer', x: 300, y: 30 },
    ],
    edges: [{ from: 'input', to: 'agent', kind: 'flow' }],
  };
  stream.mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: [
    { id: '1', name: 'install_build_resource', args: { kind: 'agent', name: 'Writer', description: 'Report writer', content: 'Write a concise report.' } },
  ] })).mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: [
    { id: '2', name: 'build_system', args: { action: 'save', system: graph } },
  ] })).mockResolvedValueOnce(new AIMessage('The workflow is ready.'));
  const saved = vi.fn();
  const signal = new AbortController().signal;
  const first = await answerBuildRequest([], 'Build a reporting workflow', undefined, signal, vi.fn(), saved);
  const [created] = loadSystems();
  expect(created).toMatchObject(graph);
  expect(saved).toHaveBeenCalledWith(created.id);
  expect(install).toHaveBeenCalledWith('agent', 'Writer', expect.objectContaining({ content: 'Write a concise report.' }));
  stream.mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: [
    { id: '3', name: 'build_system', args: { action: 'save', id: created.id, system: { ...graph, name: 'Briefs' } } },
  ] })).mockResolvedValueOnce(new AIMessage('Renamed.'));
  await answerBuildRequest(first.history, 'Rename it Briefs', created.id, signal, vi.fn(), saved);
  expect(loadSystems()).toEqual([expect.objectContaining({ id: created.id, name: 'Briefs' })]);
  expect(stream.mock.calls[3][0].messages[0].text).toContain(created.id);
  saveBuildRun({
    id: 'failed-run', graph: created, startedAt: new Date().toISOString(), status: 'failed',
    steps: { agent: { status: 'error', error: 'Invalid input',
      tools: [{ id: 'read', name: 'read_file', status: 'done', output: 'Original report' }] } },
  });
  stream.mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: [
    { id: '4', name: 'inspect_build_run', args: { systemId: created.id, runId: 'failed-run', nodeId: 'agent' } },
  ] })).mockResolvedValueOnce(new AIMessage('The agent failed with invalid input.'));
  await answerBuildRequest(first.history, 'Why did it fail?', created.id, signal, vi.fn(), saved);
  const { messages } = stream.mock.calls[stream.mock.calls.length - 1][0];
  expect(messages[messages.length - 1].text).toContain('Original report');
});
