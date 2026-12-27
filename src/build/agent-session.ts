import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';
import { tool, type StructuredToolInterface } from '@langchain/core/tools';
import { z } from 'zod';
import { detectOperatingSystem, terminalExecutionTool } from '../services/ai/tools/terminal_execution_tool';
import type { Entry } from './workshop';

export function conversation(entries: Entry[]): BaseMessage[] {
  return entries.filter(({ role }) => role === 'user' || role === 'assistant').slice(-24)
    .map(({ role, text }) => role === 'user' ? new HumanMessage(text) : new AIMessage(text));
}

export async function runBuildSession({
  name, instructions, input, tools, history, signal, onActivity, toolRoundLimit, pendingWork, reconcilePlan, onBuildStop,
}: {
  name: string; instructions: string; input: string; tools: StructuredToolInterface[];
  history: BaseMessage[]; signal: AbortSignal; onActivity: (label: string) => void; toolRoundLimit?:number;
  pendingWork?: () => string | undefined;
  reconcilePlan?: () => string | undefined;
  onBuildStop?: (reason: string) => string;
}) {
  const { runAgent } = await import('../chat/agent/agent-runner');
  return runAgent({
    agent: { id:name, path:'', agentName:name, mainInstruction:instructions, description:'',
      agents:[], extensions:[], skills:[], tools:[], toolSelectionConfigured:true, llm:null },
    userMessage:input, projectPath:'',
    session:{ tools, history, onActivity, toolRoundLimit, pendingWork, reconcilePlan, onBuildStop },
    config:{ signal, configurable:{ selectedBuildSystems:[] } },
  });
}

export function buildTerminal(path: string, beforeRun?: () => Promise<void>) {
  const terminal = terminalExecutionTool({ projectPath:path });
  const handled = new Map<string, string>();
  return tool(async ({ command, repeat }, config) => {
    const signal = config?.signal;
    signal?.throwIfAborted();
    const prior = handled.get(command);
    if (prior !== undefined && !repeat) return 'This command was already handled in this request. Previous result:\n' + prior;
    signal?.throwIfAborted();
    await beforeRun?.();
    signal?.throwIfAborted();
    let output: string;
    try { output = String(await terminal.invoke({ command }, config)); }
    catch (error) {
      signal?.throwIfAborted();
      output = String(error);
    }
    signal?.throwIfAborted();
    handled.set(command, output);
    return output;
  }, {
    name: terminal.name, description: 'Run a non-interactive shell command in the local working folder. Inspect, edit, build and test as needed. Shell syntax: ' + detectOperatingSystem().commandEnvironment,
    schema: z.object({ command:z.string().trim().min(1),
      repeat:z.boolean().optional().describe('Ask to run the command again when verification after a change requires a fresh result.') }),
  });
}
