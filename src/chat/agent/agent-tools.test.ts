import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listAvailableAgents: vi.fn(),
  findAvailableAgent: vi.fn(),
  runAgent: vi.fn(),
}));

vi.mock('./agent-loader', () => ({ findAvailableAgent: mocks.findAvailableAgent, listAvailableAgents: mocks.listAvailableAgents }));
vi.mock('./agent-runner', () => ({ runAgent: mocks.runAgent }));

import { loadAgentTools } from './agent-tools';

const savedAgent = {
  agentName: 'Writer',
  description: 'Drafts and edits concise product copy.',
  mainInstruction: 'Write clear, accurate copy.',
  agents: [],
  skills: [],
  tools: [],
  extensions: [],
  llm: null,
  id: 'Writer',
  path: 'C:/app/agents/Writer/Writer.json',
};

describe('selected specialist agent tools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findAvailableAgent.mockResolvedValue(savedAgent);
    mocks.runAgent.mockResolvedValue('Draft completed.');
  });

  it('offers specialists without starting them when nothing is pinned', async () => {
    mocks.listAvailableAgents.mockResolvedValue([savedAgent, { ...savedAgent, agentName: 'Reader' }]);
    const tools = await loadAgentTools([]);
    expect(tools.entries.map(entry => entry.agentName)).toEqual(['Writer', 'Reader']);
    expect(mocks.runAgent).not.toHaveBeenCalled();
  });

  it('gives the main agent the saved description and delegation guidance', async () => {
    const tools = await loadAgentTools(['Writer']);

    expect(tools.prompt).toContain(savedAgent.description);
    expect(tools.prompt).toContain('You remain the primary agent');
    expect(tools.prompt).toContain('specific, bounded, self-contained assignment');
    expect(tools.prompt).toContain('synthesize the final answer');
    expect(tools.tools[0].description).toContain(savedAgent.description);
  });

  it('does not discover or register specialists for an empty project selection', async () => {
    const tools = await loadAgentTools([], 'E:/project', {}, undefined, false);
    const registerTool = vi.fn();
    tools.registerAll({ registerTool } as never);
    expect(tools.tools).toEqual([]);
    expect(mocks.listAvailableAgents).not.toHaveBeenCalled();
    expect(registerTool).not.toHaveBeenCalled();
  });

  it('forwards cancellation to a selected user-created agent', async () => {
    const controller = new AbortController();
    const tools = await loadAgentTools(['Writer'], 'E:/project', { signal: controller.signal });

    await tools.tools[0].invoke({ request: 'Draft three concise product taglines.' });

    expect(mocks.runAgent).toHaveBeenCalledWith(expect.objectContaining({
      config: expect.objectContaining({ signal: controller.signal }),
    }));
  });

  it('stops waiting for a selected user-created agent as soon as the parent run is cancelled', async () => {
    const controller = new AbortController();
    let resolveAgent!: (value: string) => void;
    mocks.runAgent.mockImplementationOnce(() => new Promise<string>((resolve) => {
      resolveAgent = resolve;
    }));
    const tools = await loadAgentTools(['Writer'], 'E:/project', { signal: controller.signal });

    const runningAgent = tools.tools[0].invoke({ request: 'Draft a headline.' });
    await vi.waitFor(() => expect(mocks.runAgent).toHaveBeenCalledOnce());
    controller.abort();

    await expect(runningAgent).rejects.toMatchObject({ name: 'AbortError' });
    resolveAgent('Late result');
  });

  it('forwards the main agent assignment, not an implicitly substituted user message', async () => {
    const tools = await loadAgentTools(['Writer'], 'E:/project');
    const assignment = 'Draft three concise product taglines for the launch page.';

    await tools.tools[0].invoke({ request: assignment });

    expect(mocks.runAgent).toHaveBeenCalledWith(expect.objectContaining({
      agent: savedAgent,
      userMessage: assignment,
      projectPath: 'E:/project',
    }));
  });
});
