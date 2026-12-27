import { emitEvent } from '../triggers/events';
import { checkBranch, decide, validateDecision } from './decision';
import { diagnosticText, fullDiagnosticText, saveBuildRun, type BuildRun, type BuildRunStep } from './run-history';
import { archiveBuildRun, prepareBuildRunArchive } from './run-archive';
import type { AgentToolActivity } from '../chat/services/toolActivity';
import type { AvailableAgent } from '../chat/agent/agent-loader';
import type { AvailableSkill } from '../chat/components/skillTypes';
import type { InstalledExtension } from '../extensions/types/extension';
import { AGENT_TOOL_CATALOG } from '../chat/agent/agent-tool-catalog';
import { withBuildContext } from '../extensions/services/build-context';
import { executeExtensionCommand } from '../extensions/services/extension-service';
import { raceWithAbort, throwIfAborted } from '../services/ai/agent/abort';
import { callMcpTool, connectMcpServer, getMcpServerTools } from '../mcp/manager';
import type { McpServerSummary } from '../mcp/types';

import { executionOrder, type Kind, type Node, type System } from '../runtime/core/graph';
import { textModelInput } from '../runtime/core/text-model';
import { invokeDataTool } from '../runtime/core/data-tools';
import { runGraph } from '../runtime/core/graph-runner';
export * from '../runtime/core/graph';
export type Catalog = { agents: AvailableAgent[]; skills: AvailableSkill[]; extensions: InstalledExtension[]; servers: McpServerSummary[] };

export function validateExecution(system: System, catalog: Catalog): Node[] {
  const attached = new Set(system.edges.flatMap(({ from, to }) => [from, to]));
  const executable = new Set(system.edges.filter(({ kind }) => kind !== 'capability').flatMap(({ from, to }) => [from, to]));
  const detached = system.nodes.filter(({ id }) => !attached.has(id));
  if (detached.length) throw new Error(`Connect or remove these unconnected cards: ${detached.map(({ title }) => title).join(', ')}.`);
  const inactive = system.edges.filter(({ kind, to }) => kind === 'capability' && !executable.has(to));
  if (inactive.length) throw new Error('Connect each agent receiving a capability to the data flow.');
  for (const edge of system.edges) {
    if (edge.kind === 'call' && system.edges.some(other => other !== edge && other.kind !== 'capability' &&
        (other.from === edge.to || other.to === edge.to))) {
      throw new Error('Use a dedicated card for each call and return target. Connect its caller to the next step.');
    }
    const source = system.nodes.find(n => n.id === edge.from);
    if (source) checkBranch(source, edge.branch);
  }
  const order = executionOrder(system);
  if (!order.some(({ kind }) => kind !== 'input')) throw new Error('Connect an agent, extension command or MCP tool to the data flow before running.');
  for (const node of system.nodes.filter(n => executable.has(n.id))) {
    if (node.kind === 'decision') validateDecision(node.decision);
    if (node.kind === 'agent' && !catalog.agents.some(({ agentName }) => agentName === node.ref)) {
      throw new Error(`The agent “${node.title}” is unavailable.`);
    }
    if (node.kind === 'extension' && !catalog.extensions.some(({ manifest }) =>
      manifest.id === node.ref && manifest.commands?.some(({ id }) => id === node.command))) {
      throw new Error(`Choose an available command for “${node.title}”.`);
    }
    if (node.kind === 'mcp' && (!node.command || !catalog.servers.some(({ config }) => config.enabled && config.id === node.ref))) {
      throw new Error(`Choose an enabled MCP server and tool for “${node.title}”.`);
    }
  }
  return order;
}

export async function executeSystem(
  system: System, catalog: Catalog, input: unknown, signal: AbortSignal,
  onNode: (id: string, state: 'running' | 'done' | 'error' | 'skipped', value?: unknown) => void,
  ancestors: string[] = [], triggerNode?:string, chain:string[]=[],
  onFinished?: (run:BuildRun) => void,
  options: { overrideInput?: boolean } = {},
): Promise<unknown> {
  if (ancestors.includes(system.id)) throw new Error(`Circular workflow call to “${system.name}”.`);
  if (ancestors.length >= 12) throw new Error('The workflow nesting limit was reached.');
  const workflowStack = [...ancestors, system.id];
  const trace: BuildRun = {
    id: crypto.randomUUID(), graph: system, startedAt: new Date().toISOString(), status: 'running', steps: {},
  };
  await prepareBuildRunArchive().catch(error => console.warn('[Build] Could not prepare run archive',error));
  throwIfAborted(signal);
  saveRecent(trace);
  const scope = `build:${trace.id}:`;
  const listener = (event: Event) => {
    const activity = (event as CustomEvent<AgentToolActivity>).detail;
    if (!activity?.chatId?.startsWith(scope)) return;
    const step = trace.steps[activity.chatId.slice(scope.length)];
    if (!step) return;
    const tools = step.tools ??= [];
    const detail = { id: activity.id, name: activity.tool, status: activity.status,
      input:fullDiagnosticText(activity.args), output:fullDiagnosticText(activity.result) };
    const index = tools.findIndex(({ id }) => id === activity.id);
    if (index >= 0) tools[index] = detail;
    else tools.push(detail);
  };
  if (typeof window !== 'undefined') window.addEventListener('mocu_tool_activity', listener);
  try {
    const output = await runGraph(system, input, signal, trace, onNode, {
      validate: () => validateExecution(system, catalog), invoke,
      decide: (config, value) => decide(config, value, signal), save: saveRecent, diagnostic:fullDiagnosticText,
    }, triggerNode, options);
    trace.status = 'completed';
    trace.output = fullDiagnosticText(output);
    return output;
  } catch (error) {
    trace.status = signal.aborted ? 'cancelled' : 'failed';
    trace.error = fullDiagnosticText(error instanceof Error ? error.message : error);
    throw error;
  } finally {
    if (typeof window !== 'undefined') window.removeEventListener('mocu_tool_activity', listener);
    saveRecent(trace);
    await archiveBuildRun(trace).catch(error => console.warn('[Build] Could not archive run',error));
    onFinished?.(trace);
    if(trace.status!=='cancelled') emitEvent(trace.status==='completed'?'system.completed':'system.failed',diagnosticText(trace.output||trace.error)||system.name,{id:trace.id,origin:system.id,path:system.projectPath,chain});
  }

  function saveRecent(run: BuildRun) {
    const steps = Object.fromEntries(Object.entries(run.steps).map(([id, step]) => {
      const preview: BuildRunStep = { ...step, tools:step.tools?.slice(0,50).map(item => ({
        id:item.id, name:item.name, status:item.status, output:diagnosticText(item.output),
      })) };
      for (const field of ['input','output','error','returned','beforeCall','decision'] as const) {
        preview[field] = diagnosticText(step[field]);
      }
      return [id,preview];
    }));
    saveBuildRun({ ...run, steps, output:diagnosticText(run.output), error:diagnosticText(run.error) },true);
  }

  async function invoke(node: Node, value: unknown): Promise<unknown> {
      throwIfAborted(signal);
      if (node.kind === 'tool' && node.ref === 'model') {
        const args=textModelInput.parse(typeof value==='string'?JSON.parse(value):value);
        const {getAsyncLLMByModel}=await import('../services/ai/llm');
        const llm=await getAsyncLLMByModel(node.command??'',{maxTokens:1024});
        const result=await raceWithAbort(llm.invoke([
          ...(args.system?[{role:'system',content:args.system} as const]:[]),
          {role:'user',content:args.prompt},
        ],{signal}),signal);
        if(typeof result.content!=='string') throw new Error('Model returned no text');
        value=result.content;
      } else if (node.kind === 'tool' && node.ref === 'data') {
        value = invokeDataTool(node.command, value);
      } else if (node.kind === 'tool') {
        const { buildBuiltinTools } = await import('../chat/agent/agent-runner');
        const tools = buildBuiltinTools(system.projectPath)[node.ref] ?? [];
        const tool = tools.find(t => t.name === node.command) ?? (tools.length === 1 ? tools[0] : undefined);
        if (!tool) throw new Error('Choose a tool command on ' + node.title);
        if (typeof value === 'string') {
          try { value = JSON.parse(value); } catch { throw new Error('Provide JSON arguments for ' + tool.name); }
        }
        value = await raceWithAbort(tool.invoke((value ?? {}) as never, { signal, configurable: {
          mocuChatId: scope + node.id, projectPath: system.projectPath, workflowStack,
        } }), signal);
      } else if (node.kind === 'agent') {
        const agent = catalog.agents.find((entry) => entry.agentName === node.ref);
        if (!agent) throw new Error('The saved agent is unavailable.');
        const added = system.edges.filter((edge) => edge.kind === 'capability' && edge.to === node.id)
          .map((edge) => system.nodes.find(({ id }) => id === edge.from));
        const include = (kind: Kind, existing: string[]) => [...new Set([
          ...(node.canvasCapabilities ? [] : existing),
          ...added.filter((entry) => entry?.kind === kind).map((entry) => entry!.ref),
        ])];
        const skills = include('skill', agent.skills);
        const tools = include('tool', agent.toolSelectionConfigured ? agent.tools : AGENT_TOOL_CATALOG.map(({ name }) => name));
        if (skills.length && !tools.includes('load_skill')) tools.push('load_skill');
        const selectedMcpServers = include('mcp', []);
        await Promise.all(selectedMcpServers.map(async (serverId) => {
          if (!(await getMcpServerTools(serverId)).length) await raceWithAbort(connectMcpServer(serverId), signal);
        }));
        const { runAgent } = await import('../chat/agent/agent-runner');
        const message = (typeof value === 'string' ? value : JSON.stringify(value))?.trim();
        const routes = system.edges.filter(edge => edge.from === node.id && edge.route &&
          (trace.steps[node.id].returned === undefined || edge.kind !== 'call'))
          .map(edge => ({ route: edge.route, target: system.nodes.find(n => n.id === edge.to)?.title, kind: edge.kind }));
        const instruction = message || 'Run your configured task.';
        value = await runAgent({
          agent: {
            ...agent,
            agents: include('agent', agent.agents).filter((name) => name !== agent.agentName),
            skills,
            extensions: include('extension', agent.extensions),
            tools,
            toolSelectionConfigured: true,
          },
          userMessage: routes.length ? instruction + '\nReturn only JSON with a "routes" array of zero or more matching route names and any requested data fields. Available routes: ' + JSON.stringify(routes) : instruction,
          projectPath: system.projectPath,
          config: { signal, configurable: { mocuChatId: scope + node.id, buildWorkflow: true, triggerChain:chain, buildSystemId: system.id, buildRunId: trace.id, buildNodeId: node.id, selectedMcpServers, workflowStack, selectedBuildSystems: include('system', []) } },
        });
      } else if (node.kind === 'system') {
        const { loadSystems, validateGraph } = await import('./storage');
        const nested = loadSystems().find(({ id }) => id === node.ref);
        if (!nested) throw new Error(`The saved workflow “${node.title}” is unavailable.`);
        validateGraph(nested);
        value = await executeSystem(nested, catalog, value,
          signal, () => {}, workflowStack,undefined,chain);
      } else if (node.kind === 'extension') {
        const extension = catalog.extensions.find(({ manifest }) => manifest.id === node.ref);
        if (!extension?.manifest.commands?.some(({ id }) => id === node.command)) throw new Error('Choose an available extension command.');
        let reply = await raceWithAbort(withBuildContext({
          extensionId: extension.manifest.id, buildRunId: trace.id, buildNodeId: node.id,
        }, mocuParent => executeExtensionCommand<unknown>(extension, node.command!, value, {
          signal, mocuParent, projectPath: system.projectPath,
        })), signal);
        if (reply && typeof reply === 'object' && 'jsonrpc' in reply && reply.jsonrpc === '2.0') {
          if ('error' in reply && reply.error) throw new Error(diagnosticText(reply.error));
          if ('result' in reply) reply = reply.result;
        }
        if (reply && typeof reply === 'object' && 'success' in reply) {
          if (reply.success === false) {
            throw new Error('error' in reply ? String(reply.error) : 'The extension command failed.');
          }
          value = 'output' in reply ? reply.output : null;
        } else {
          value = reply;
        }
      } else if (node.kind === 'mcp') {
        value ??= {};
        if (typeof value === 'string') {
          try { value = value.trim() ? JSON.parse(value) : {}; } catch { throw new Error('MCP tool input must be a JSON object.'); }
        }
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('MCP tool input must be a JSON object.');
        if (!(await getMcpServerTools(node.ref)).length) await raceWithAbort(connectMcpServer(node.ref), signal);
        const result = await callMcpTool(node.ref, node.command!, value as Record<string, unknown>, { signal });
        if (result.isError) throw new Error(result.text);
        value = result.structuredContent ?? result.text;
      }
      throwIfAborted(signal);
      return value;
  }
}
