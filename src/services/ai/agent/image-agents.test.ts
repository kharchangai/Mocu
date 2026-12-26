import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage, mapChatMessagesToStoredMessages } from '@langchain/core/messages';

const mocks = vi.hoisted(() => ({
  delegate: vi.fn(), stream: vi.fn(), llm: vi.fn(), retrieveProjectMemory: vi.fn(), projectHistoryFinishError: null as Error | null,
}));
vi.mock('../llm', () => ({
  getMainAgentLlm: mocks.llm,
  getSelectedChatModel: () => 'custom-vision',
  getSelectedChatReasoningEffort: () => null,
}));
vi.mock('../model-stream', () => ({ streamChatModelWithTrace: mocks.stream }));
vi.mock('../model-catalog', async (original) => ({
  ...await original<typeof import('../model-catalog')>(),
  listGatewayModels: async () => [{ id: 'custom-vision', supportsImages: true }],
}));
vi.mock('../../../chat/services/agentTrace', () => ({
  createAgentModelTrace: () => ({ begin: vi.fn(), onThinking: vi.fn(), onText: vi.fn(), finish: vi.fn() }),
}));
vi.mock('../../../chat/components/skills/selected-skill-loader', () => ({
  resolveSelectedSkills: async () => ({ skills: [], missingSkills: [], skillsPrompt: '' }),
}));
vi.mock('../../../extensions/services/extension-agent-tools', () => ({
  loadExtensionAgentTools: async () => ({ tools: [], entries: [], missingExtensions: [], prompt: '', registerAll: vi.fn() }),
}));
vi.mock('../../../mcp/tool-adapter', () => ({
  loadMcpAgentTools: async () => ({ tools: [], entries: [], unresolved: [], prompt: '', registerAll: vi.fn() }),
}));
vi.mock('../../../chat/agent/agent-tools', () => ({
  loadAgentTools: async (names: string[]) => {
    const { tool } = await import('@langchain/core/tools');
    const { z } = await import('zod');
    const entries = names.map(agentName => ({ agentName, name: 'agent_browser_use', description: 'Browse' }));
    return { entries, tools: entries.map(entry => tool(async () => 'ok', { ...entry, schema: z.object({request: z.string()}) })),
      missingAgents: [], prompt: '', registerAll: (executor: import('./tool-executor').ToolExecutor) => {
        for (const entry of entries) executor.registerTool({ ...entry, execute: mocks.delegate });
      } };
  },
}));
vi.mock('./user-memory', () => ({
  getPreviousConversationTurn: () => null,
  retrieveUserMemory: async () => null,
  buildUserMemoryPrompt: () => '',
  saveUserMemoryInBackground: vi.fn(),
}));
vi.mock('../../../chat/project/memory/memory-retrieval/memoryRetrievalPipeline', () => ({
  retrieveProjectMemory: mocks.retrieveProjectMemory,
  buildProjectMemoryPrompt: () => '',
}));
vi.mock('../../../chat/docs', () => ({ searchDocs: vi.fn(async () => { throw new Error('offline'); }), buildDocsContextPrompt: async () => '' }));
vi.mock('../../../chat/notes', () => ({ searchNotes: vi.fn(async () => [{note: {title: 'Plan', file: 'plan.md', body: 'Budget'}}]), buildNotesContextPrompt: async () => '' }));
vi.mock('../../../graphStructure/graphSearch', () => ({ searchRunGraphs: async () => ({ matches: [], totalGraphs: 0, query: '', scoring: 'none' }) }));
vi.mock('../../../graphStructure/graphDigest', () => ({ searchRunGraphHints: async () => '', createGraphDigestTool: () => ({ name: 'get_relevant_run_graph_digest', description: '', runnable: { name: 'get_relevant_run_graph_digest' }, execute: async () => '' }), createGraphToolLogTool: () => ({ name: 'get_run_graph_tool_log', description: '', runnable: { name: 'get_run_graph_tool_log' }, execute: async () => '' }) }));
vi.mock('../../../graphStructure/recorder', () => ({ createGraphRecorder: () => ({ startRun() {}, getRecords: () => [], finishRun() {}, recordModelCall() {}, recordToolCall() {}, runId: 'test-run', agentKind: 'project', chatId: 'test-chat' }) }));
vi.mock('../project-history', () => ({
  withProjectHistorySession: async (_path: string, run: () => Promise<unknown>, onFinishError?: (error: unknown) => void) => {
    const result = await run();
    if (mocks.projectHistoryFinishError) onFinishError?.(mocks.projectHistoryFinishError);
    return result;
  },
  createProjectHistoryTools: () => ({
    history: { name: 'project_history', description: '', invoke: vi.fn() },
    fileHistory: { name: 'project_file_history', description: '', invoke: vi.fn() },
    restore: { name: 'restore_project_file', description: '', invoke: vi.fn() },
  }),
  prepareProjectFileRestore: vi.fn(),
  applyProjectFileRestore: vi.fn(),
}));

import { callChatAgent } from '../chat-agent';
import { callProjectAgent } from '../project-agent';
import { getProjectRunProgress } from '../../../chat/services/projectRunProgress';
import { CHAT_ID_CONFIG_KEY } from '../../../chat/services/toolActivity';
import type { ProjectAgentResumeSnapshot } from '../projectAgentResume';
import { buildHumanMessageFromRequest, buildHumanMessageWithImages, hasImageInput } from './image-content';

beforeEach(() => {
  mocks.delegate.mockReset().mockResolvedValue('ok');
  mocks.stream.mockReset().mockResolvedValue(new AIMessage('I can see the images.'));
  mocks.llm.mockReset().mockResolvedValue({ model: 'custom-vision', clientConfig: { baseURL: 'https://gateway.example/v1' }, bindTools: vi.fn(() => ({})) });
  mocks.retrieveProjectMemory.mockReset().mockResolvedValue(emptyProjectMemory);
  mocks.projectHistoryFinishError = null;
});

const attachments = Array.from({ length: 3 }, (_, i) => ({
  id: String(i), name: `${i}.jpg`, mimeType: 'image/jpeg', dataUrl: `data:image/jpeg;base64,${i}`,
}));
const config = { configurable: { suppressMemorySave: true } };
const emptyProjectMemory = {
  memoryRequired: false,
  gateDecision: { memoryRequired: false, confidence: 1, reason: 'test' },
  relatedTurns: [],
  temporalMemory: null,
  graphMemoryContext: '',
  memoryContext: '',
  estimatedTokens: 0,
};

describe('project agent post-response memory diagnostics', () => {
  it('does not bind or run a specialist named in project chat without a selection', async () => {
    mocks.stream.mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: [
      { id: 'unselected', name: 'agent_browser_use', args: { request: 'Search the internet.' } },
    ] }));
    await callProjectAgent({ messages: [new HumanMessage('Can Browser Use help here?')], memoryContext: '' },
      'E:\\demo', { configurable: { suppressMemorySave: true } });

    const model = await mocks.llm.mock.results[0].value;
    const names = model.bindTools.mock.calls[0][0].map((item: {function: {name: string}}) => item.function.name);
    expect(names).not.toContain('agent_browser_use');
    expect(mocks.delegate).not.toHaveBeenCalled();
  });
  it('lets the project model delegate an explicit Persian request to the selected agent', async () => {
    mocks.stream.mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: [
      { id: 'search', name: 'agent_browser_use', args: { request: 'Search the internet.' } },
    ] }));
    await callProjectAgent({ messages: [new HumanMessage('با ایجنتی که دادم یک سرچ اینترنتی بکن')], memoryContext: '' },
      'E:\\demo', { configurable: { suppressMemorySave: true, selectedAgent: 'Browser Use' } });
    const model = await mocks.llm.mock.results[0].value;
    const names = model.bindTools.mock.calls[0][0].map((t: {function: {name: string}}) => t.function.name);
    expect(names).toContain('agent_browser_use');
    expect(names).toContain('list_agents');
    expect(names).toContain('perplexity_search');
    expect(mocks.stream.mock.calls[0][0].messages[0].content).toContain('Browser Use" → agent_browser_use');
    expect(mocks.delegate).toHaveBeenCalledTimes(1);
  });

  it('keeps inspection and management available when a slash mention refers to an agent', async () => {
    await callProjectAgent({ messages: [new HumanMessage('میخوام درباره پرامپت /agent Browser Use صحبت کنیم')], memoryContext: '' },
      'E:\\demo', { configurable: { suppressMemorySave: true, selectedAgent: 'Browser Use' } });
    const model = await mocks.llm.mock.results[0].value;
    const names = model.bindTools.mock.calls[0][0].map((t: {function: {name: string}}) => t.function.name);
    expect(names).toEqual(expect.arrayContaining(['agent_browser_use', 'read_agent', 'update_agent']));
    const prompt = mocks.stream.mock.calls[0][0].messages[0].content;
    expect(prompt).toContain('Mentioning or selecting an agent alone does not request execution.');
    expect(prompt).not.toContain('The user specifically requests delegation.');
    expect(mocks.delegate).not.toHaveBeenCalled();
  });

  it('continues local work with four outstanding assignments and joins before answering', async () => {
    const { buildSystemTool } = await import('../tools/build-system-tool');
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const ids = ['one', 'two', 'three', 'four'];
    const events: string[] = [];
    mocks.delegate.mockImplementation(async ({ request }: { request: string }) => {
      events.push(request);
      await gate;
      events.push('done-' + request);
      return 'result-' + request;
    });
    const spy = vi.spyOn(buildSystemTool, 'invoke').mockImplementation(async () => {
      events.push('local');
      return 'local result';
    });
    try {
      mocks.stream.mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: ids.map(id => ({
        id, name: 'agent_browser_use', args: { request: id },
      })) })).mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: [
        { id: 'local', name: 'build_system', args: { action: 'list' } },
      ] })).mockImplementationOnce(async () => {
        events.push('waiting');
        release();
        return new AIMessage('premature draft');
      });
      await callProjectAgent({ messages: [new HumanMessage('Run independent checks and list systems.')], memoryContext: '' },
        'E:\\demo', { configurable: { suppressMemorySave: true, selectedAgent: 'Browser Use' } });
      expect(events.slice(0, 6)).toEqual([...ids, 'local', 'waiting']);
      const messages = mocks.stream.mock.calls[3][0].messages as BaseMessage[];
      expect(messages.filter(m => m.getType() === 'tool').map(m => m.content))
        .toEqual([...ids.map(id => 'result-' + id), 'local result']);
      expect(JSON.stringify(messages)).not.toContain('premature draft');
    } finally { release(); spy.mockRestore(); mocks.delegate.mockReset(); }
  });

  it('overlaps independent systems and returns their results in call order', async () => {
    const { buildSystemTool } = await import('../tools/build-system-tool');
    let active = 0;
    let peak = 0;
    const spy = vi.spyOn(buildSystemTool, 'invoke').mockImplementation(async args => {
      active++;
      peak = Math.max(peak, active);
      const { id } = args as { id: string };
      if (id === 'first') await new Promise(resolve => setTimeout(resolve, 30));
      active--;
      return id;
    });
    try {
      mocks.stream.mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: ['first', 'second'].map(id => ({
        id, name: 'build_system', args: { action: 'run', id },
      })) }));
      await callProjectAgent({ messages: [new HumanMessage('Run both systems.')], memoryContext: '' }, 'E:\\demo', config);
      expect(peak).toBe(2);
      expect(spy.mock.calls[0][1]?.configurable?.buildRequestInput).toBe('Run both systems.');
      const messages = mocks.stream.mock.calls[1][0].messages as BaseMessage[];
      expect(messages.filter(m => m.getType() === 'tool').map(m => m.content)).toEqual(['first', 'second']);
    } finally { spy.mockRestore(); }
  });

  it('loads deferred schemas on demand and keeps notes when doc search fails', async () => {
    mocks.stream.mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: [
      { id: 'help', name: 'tool_guide', args: { names: ['terminal_executor', 'terminal_executor'] } },
      { id: 'lookup', name: 'search_saved', args: { query: 'budget' } },
    ] }));
    await callProjectAgent({ messages: [new HumanMessage('Check the plan.')], memoryContext: '' }, 'E:\\demo', config);
    const model = await mocks.llm.mock.results[0].value;
    const names = (index: number) => model.bindTools.mock.calls[index][0].map((t: {function: {name: string}}) => t.function.name);
    expect(names(0)).not.toContain('terminal_executor');
    expect(names(1).filter((n: string) => n === 'terminal_executor')).toHaveLength(1);
    expect(JSON.stringify(mocks.stream.mock.calls[1][0].messages)).toContain('plan.md');
  });

  it('reports the active project phase to its own conversation and clears it after completion', async () => {
    const chatId = 'progress-chat';
    const seen: string[] = [];
    mocks.retrieveProjectMemory.mockImplementationOnce(async ({ onProgress }) => {
      seen.push(getProjectRunProgress(chatId));
      onProgress('Looking for related messages…');
      seen.push(getProjectRunProgress(chatId));
      expect(getProjectRunProgress('another-chat')).toBe('');
      return emptyProjectMemory;
    });
    mocks.stream.mockImplementationOnce(async ({ handlers }) => {
      seen.push(getProjectRunProgress(chatId));
      handlers.onThinking('Working');
      seen.push(getProjectRunProgress(chatId));
      handlers.onText('Done');
      seen.push(getProjectRunProgress(chatId));
      return new AIMessage('Done');
    });
    await callProjectAgent({ messages: [new HumanMessage('Do the task.')], memoryContext: '' }, 'E:\\demo', {
      configurable: { ...config.configurable, [CHAT_ID_CONFIG_KEY]: chatId },
    });
    expect(seen).toEqual([
      'Opening project memory…',
      'Looking for related messages…',
      'Waiting for the model…',
      'The model is reasoning…',
      'Receiving the model response…',
    ]);
    expect(getProjectRunProgress(chatId)).toBe('');
  });

  it('returns the completed answer and carries temporal-memory warnings to the caller', async () => {
    const warning = 'Some temporal project memory could not be retrieved; the answer may not include that stored context.';
    mocks.retrieveProjectMemory.mockResolvedValue({
      memoryRequired: true,
      gateDecision: { memoryRequired: true, confidence: 1, reason: 'test' },
      relatedTurns: [],
      temporalMemory: null,
      graphMemoryContext: '',
      memoryContext: '',
      warnings: [warning],
      estimatedTokens: 0,
    });
    mocks.stream.mockReset().mockResolvedValue(new AIMessage('The task is complete.'));

    const result = await callProjectAgent({
      messages: [new HumanMessage('Do the task.')],
      memoryContext: '',
    }, 'E:\\demo', config);
    const answer = result.messages[result.messages.length - 1];

    expect(answer.content).toBe('The task is complete.');
    expect(answer.additional_kwargs.mocuPostResponseWarnings).toEqual([warning]);
  });

  it('keeps the final answer when graph-memory persistence fails', async () => {
    const recorderModule = await import('../../../graphStructure/recorder');
    const originalCreateRecorder = recorderModule.createGraphRecorder;
    vi.spyOn(recorderModule, 'createGraphRecorder').mockReturnValue({
      startRun() {},
      getRecords() { throw new Error('graph recorder failed'); },
      finishRun() {},
      recordModelCall() {},
      recordToolCall() {},
      runId: 'test-run',
      agentKind: 'project',
      chatId: 'test-chat',
    } as never);
    mocks.retrieveProjectMemory.mockResolvedValue(emptyProjectMemory);
    mocks.stream.mockReset().mockResolvedValue(new AIMessage('The answer remains complete.'));

    const result = await callProjectAgent({
      messages: [new HumanMessage('Complete the work.')],
      memoryContext: '',
    }, 'E:\\demo', config);
    const answer = result.messages[result.messages.length - 1];

    expect(answer.content).toBe('The answer remains complete.');
    expect(answer.additional_kwargs.mocuPostResponseWarnings).toEqual([
      'The answer is complete, but saving this run to project graph memory failed.',
    ]);
    vi.spyOn(recorderModule, 'createGraphRecorder').mockRestore();
    expect(originalCreateRecorder).toBeDefined();
  });

  it('keeps the final answer when the project-history final checkpoint fails', async () => {
    mocks.retrieveProjectMemory.mockResolvedValue(emptyProjectMemory);
    mocks.projectHistoryFinishError = new Error('checkpoint write failed');
    mocks.stream.mockReset().mockResolvedValue(new AIMessage('The completed answer.'));

    const result = await callProjectAgent({
      messages: [new HumanMessage('Finish the task.')],
      memoryContext: '',
    }, 'E:\\demo', config);
    const answer = result.messages[result.messages.length - 1];

    expect(answer.content).toBe('The completed answer.');
    expect(answer.additional_kwargs.mocuPostResponseWarnings).toEqual([
      'The answer is complete, but saving the final project-history checkpoint failed.',
    ]);
  });

  it('resumes from the exact saved model conversation and appends new user guidance', async () => {
    const savedMessages = [
      new SystemMessage('Original system prompt and retrieved context.'),
      new HumanMessage('Build the feature.'),
      new AIMessage({
        content: 'I inspected the project.',
        tool_calls: [{ id: 'saved-call-1', name: 'terminal_executor', args: { command: 'Get-ChildItem' }, type: 'tool_call' }],
      }),
      new ToolMessage({ content: 'Found the application files.', tool_call_id: 'saved-call-1', name: 'terminal_executor' }),
    ];
    const snapshot: ProjectAgentResumeSnapshot = {
      version: 1,
      projectPath: 'E:\\demo',
      originalUserPrompt: 'Build the feature.',
      latestUserPrompt: 'Build the feature.',
      modelId: 'saved-model',
      gatewayBaseUrl: 'https://saved-gateway.example/v1',
      messages: mapChatMessagesToStoredMessages(savedMessages),
      toolDefinitions: [{ type: 'function', function: { name: 'terminal_executor', parameters: { type: 'object' } } }],
      configurable: {
        selectedSkills: [],
        selectedExtensions: [],
        selectedMcpServers: [],
        selectedAgent: null,
        selectedModel: 'saved-model',
        reasoningEffort: 'high',
        projectDescription: 'Original description.',
      },
    };
    mocks.stream.mockReset().mockResolvedValue(new AIMessage('Resumed answer.'));

    await callProjectAgent({
      messages: [new HumanMessage('Also add a regression test.')],
      memoryContext: '',
    }, 'E:\\different-project', {
      configurable: {
        ...config.configurable,
        projectAgentResumeSnapshot: snapshot,
        projectAgentResumeHasNewMessage: true,
      },
    });

    const modelMessages = mocks.stream.mock.calls[0][0].messages as BaseMessage[];
    expect(modelMessages[0]?.toDict()).toEqual(savedMessages[0]?.toDict());
    expect(modelMessages[1]?.getType()).toBe('system');
    expect(String(modelMessages[1]?.content)).toContain('CANCELLED PROJECT AGENT RUN RESUMPTION');
    expect(modelMessages.slice(2, savedMessages.length + 1).map((message) => message.toDict()))
      .toEqual(savedMessages.slice(1).map((message) => message.toDict()));
    expect(modelMessages[modelMessages.length - 1]?.content).toBe('Also add a regression test.');
    expect(mocks.llm.mock.calls[0][0]).toBe('saved-model');
    expect(mocks.llm.mock.calls[0][1]).toEqual({
      reasoningEffort: 'high',
      baseUrl: 'https://saved-gateway.example/v1',
    });
    const boundModel = await mocks.llm.mock.results[0].value;
    expect(boundModel.bindTools).toHaveBeenCalledWith(snapshot.toolDefinitions);

    mocks.stream.mockReset().mockResolvedValue(new AIMessage('Continued from the checkpoint.'));
    await callProjectAgent({
      messages: [new HumanMessage('Build the feature.')],
      memoryContext: '',
    }, snapshot.projectPath, {
      configurable: {
        projectAgentResumeSnapshot: snapshot,
        projectAgentResumeHasNewMessage: false,
      },
    });
    const exactResumeMessages = mocks.stream.mock.calls[0][0].messages as BaseMessage[];
    expect(exactResumeMessages[0]?.toDict()).toEqual(savedMessages[0]?.toDict());
    expect(exactResumeMessages[1]?.getType()).toBe('system');
    expect(String(exactResumeMessages[1]?.content)).toContain('CANCELLED PROJECT AGENT RUN RESUMPTION');
    expect(exactResumeMessages.slice(2).map((message) => message.toDict()))
      .toEqual(savedMessages.slice(1).map((message) => message.toDict()));
  });
});

describe.each(['chat', 'project'] as const)('%s agent image input', (kind) => {
  it("returns visual metadata separately from model conversation and avoids a summary call", async () => {
    const spec = { version:1,kind:"scenario",title:"Queue",summary:"20 orders remain.",source:{kind:"hypothetical"},unit:"orders",controls:[{id:"in",label:"Arrivals",unit:"orders/min",min:5,max:15,step:1,initial:12}],compute:{operation:"accumulation",input:"in",capacity:10,steps:10,initial:0},expected:20 };
    mocks.stream.mockReset().mockResolvedValue(new AIMessage("Before\n\n```mocu-visual\n"+JSON.stringify(spec)+"\n```\n\nAfter"));
    const state = { messages:[new HumanMessage("Explain how the queue grows")],memoryContext:"" };
    const options = { configurable: { ...config.configurable, interactiveVisuals:true } };
    const result = kind === "chat" ? await callChatAgent(state,options) : await callProjectAgent(state,"E:/demo",options);
    expect(mocks.stream).toHaveBeenCalledTimes(1);
    expect(result.messages[0].content).toContain("Before");
    expect(result.messages[0].content).toContain("After");
    expect(result.messages[0].content).not.toContain("mocu-visual");
    expect("visuals" in result && result.visuals).toHaveLength(1);
    expect(result.messages[0].additional_kwargs).not.toHaveProperty("visuals");
  });
  it.each(['Compare the images.', ''])('retains all images in the actual model call (text: %s)', async (text) => {
    const input = buildHumanMessageWithImages(text, attachments);
    const state = { messages: [input], memoryContext: '' };
    const result = kind === 'chat'
      ? await callChatAgent(state, config)
      : await callProjectAgent(state, 'E:\\demo', config);
    expect(result.messages[0].content).toBe('I can see the images.');
    const sent = mocks.stream.mock.calls[0][0].messages as BaseMessage[];
    const content = sent[sent.length - 1].content;
    expect(content).toEqual([
      { type: 'text', text: text || 'Describe the attached images.' },
      ...attachments.map((image) => ({ type: 'image_url', image_url: { url: image.dataUrl } })),
    ]);
  });
  it('keeps images in the final answer request after using tools', async () => {
    mocks.stream.mockReset()
      .mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: [{ id: 'call-1', name: 'speech_control', args: { action: 'invalid' } }] }))
      .mockResolvedValueOnce(new AIMessage('Tool handled.'))
      .mockResolvedValueOnce(new AIMessage('Final image answer.'));
    const state = { messages: [buildHumanMessageWithImages('Inspect these.', attachments)], memoryContext: '' };
    const result = kind === 'chat'
      ? await callChatAgent(state, config)
      : await callProjectAgent(state, 'E:\\demo', config);
    expect(result.messages[0].content).toBe(kind === 'chat' ? 'Final image answer.' : 'Tool handled.');
    expect(mocks.stream).toHaveBeenCalledTimes(kind === 'chat' ? 3 : 2);
    const finalMessages = mocks.stream.mock.calls[kind === 'chat' ? 2 : 1][0].messages as BaseMessage[];
    const imageMessage = kind === 'chat'
      ? finalMessages[finalMessages.length - 1]
      : finalMessages.find((message) => message.getType() === 'human');
    const content = imageMessage?.content as Array<{ type: string }>;
    expect(content.filter((part) => part.type === 'image_url')).toHaveLength(3);
  });
  it('forwards text and attached images through the shared message builder', () => {
    const source = buildHumanMessageWithImages('Inspect these', attachments);
    const messages = [buildHumanMessageFromRequest('Inspect these', source)];
    expect(hasImageInput(messages[0])).toBe(true);
    expect(messages[0].content).toEqual([
      { type: 'text', text: 'Inspect these' },
      ...attachments.map((image) => ({ type: 'image_url', image_url: { url: image.dataUrl } })),
    ]);
  });
});

it('prepares the model while project memory is pending and retains the last turn on timeout', async () => {
  let child: AbortSignal | undefined;
  mocks.retrieveProjectMemory.mockImplementationOnce(({signal})=>{
    child=signal;
    return new Promise(()=>{});
  });
  const result=callProjectAgent({messages:[new HumanMessage('Which branch?'),new AIMessage('branch-ABC'),new HumanMessage('Use that branch')],memoryContext:''},'E:/demo',config);
  await vi.waitFor(()=>expect(mocks.llm).toHaveBeenCalled(),{timeout:800});
  expect(child?.aborted).toBe(false);
  await result;
  expect(child?.aborted).toBe(true);
  expect(JSON.stringify(mocks.stream.mock.calls[0][0].messages)).toContain('branch-ABC');
});
