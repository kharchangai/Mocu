import { diagnosticText, saveBuildRun, type BuildRun } from './run-history';
import type { AgentToolActivity } from '../chat/services/toolActivity';
import type { AvailableAgent } from '../chat/agent/agent-loader';
import type { AvailableSkill } from '../chat/components/skillTypes';
import type { InstalledExtension } from '../extensions/types/extension';
import { AGENT_TOOL_CATALOG } from '../chat/agent/agent-tool-catalog';
import { executeExtensionCommand } from '../extensions/services/extension-service';
import { raceWithAbort, throwIfAborted } from '../services/ai/agent/abort';
import { callMcpTool, connectMcpServer, getMcpServerTools } from '../mcp/manager';
import type { McpServerSummary } from '../mcp/types';

export type Kind = 'input' | 'agent' | 'extension' | 'skill' | 'tool' | 'mcp' | 'system';
export type Node = { id: string; kind: Kind; ref: string; title: string; x: number; y: number; command?: string; input?: string; canvasCapabilities?: boolean; inputFields?: Record<string, string> };
export type Edge = { from: string; to: string; kind: 'flow' | 'capability'; field?: string; outputPath?: string; orderOnly?: boolean };
export type System = { id: string; name: string; projectPath: string; nodes: Node[]; edges: Edge[] };
export type Catalog = { agents: AvailableAgent[]; skills: AvailableSkill[]; extensions: InstalledExtension[]; servers: McpServerSummary[] };

export function nodeFor(kind: Kind, ref: string, title: string, index: number, command?: string): Node {
  return { id: crypto.randomUUID(), kind, ref, title, command, x: 30 + (index % 3) * 238, y: 30 + Math.floor(index / 3) * 123 };
}

export function acceptsEdge(from: Node, to: Node, kind: Edge['kind']): boolean {
  if (from.id === to.id) return false;
  if (kind === 'flow') return ['input', 'agent', 'extension', 'mcp', 'system'].includes(from.kind) && ['agent', 'extension', 'mcp', 'system'].includes(to.kind);
  return to.kind === 'agent' && ['agent', 'extension', 'skill', 'tool', 'mcp', 'system'].includes(from.kind);
}

export function executionOrder(system: System): Node[] {
  const runnable = system.nodes.filter(({ id }) =>
    system.edges.some((edge) => edge.kind === 'flow' && (edge.from === id || edge.to === id)));
  const remaining = new Set(runnable.map(({ id }) => id));
  const order: Node[] = [];
  while (remaining.size) {
    const ready = runnable.find(({ id }) => remaining.has(id) && !system.edges.some(
      (edge) => edge.kind === 'flow' && edge.to === id && remaining.has(edge.from),
    ));
    if (!ready) throw new Error('Data connections cannot form a loop.');
    remaining.delete(ready.id);
    order.push(ready);
  }
  return order;
}

export function resolveNodeInput(node: Node, incoming: Edge[], results: Map<string, unknown>, input: unknown): unknown {
  incoming = incoming.filter(({ orderOnly }) => !orderOnly);
  const values = incoming.map(({ from, outputPath }) => {
    let value = results.get(from);
    if (!outputPath) return value;
    if (typeof value === 'string') {
      try { value = JSON.parse(value); } catch { /* Plain text has no named fields. */ }
    }
    for (const segment of outputPath.split('.')) {
      if (!value || typeof value !== 'object' || !Object.prototype.hasOwnProperty.call(value, segment)) {
        throw new Error(`Output field “${outputPath}” was not found. Check the upstream step’s output.`);
      }
      value = (value as Record<string, unknown>)[segment];
    }
    return value;
  });
  const mapped = incoming.some(({ field }) => field) || Object.keys(node.inputFields ?? {}).length > 0;
  if (!mapped) return values.length > 1 ? values : values.length === 1 ? values[0] : input;
  const fields: Record<string, unknown> = Object.create(null);
  for (const [key, literal] of Object.entries(node.inputFields ?? {})) {
    try { fields[key] = JSON.parse(literal); } catch { fields[key] = literal; }
  }
  const groups = new Map<string, unknown[]>();
  incoming.forEach(({ field }, index) => {
    const key = field || 'input';
    const group = groups.get(key) ?? [];
    group.push(values[index]);
    groups.set(key, group);
  });
  for (const [key, group] of groups) fields[key] = group.length === 1 ? group[0] : group;
  return fields;
}

export function validateExecution(system: System, catalog: Catalog): Node[] {
  const attached = new Set(system.edges.flatMap(({ from, to }) => [from, to]));
  const executable = new Set(system.edges.filter(({ kind }) => kind === 'flow').flatMap(({ from, to }) => [from, to]));
  const detached = system.nodes.filter(({ id }) => !attached.has(id));
  if (detached.length) throw new Error(`Connect or remove these unconnected cards: ${detached.map(({ title }) => title).join(', ')}.`);
  const inactive = system.edges.filter(({ kind, to }) => kind === 'capability' && !executable.has(to));
  if (inactive.length) throw new Error('Connect each agent receiving a capability to the data flow.');
  const order = executionOrder(system);
  if (!order.some(({ kind }) => kind !== 'input')) throw new Error('Connect an agent, extension command or MCP tool to the data flow before running.');
  for (const node of order) {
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
  onNode: (id: string, state: 'running' | 'done' | 'error', value?: unknown) => void,
  ancestors: string[] = [],
): Promise<unknown> {
  if (ancestors.includes(system.id)) throw new Error(`Circular workflow call to “${system.name}”.`);
  if (ancestors.length >= 12) throw new Error('The workflow nesting limit was reached.');
  const workflowStack = [...ancestors, system.id];
  const trace: BuildRun = {
    id: crypto.randomUUID(), graph: system, startedAt: new Date().toISOString(), status: 'running', steps: {},
  };
  saveBuildRun(trace);
  const scope = `build:${trace.id}:`;
  const listener = (event: Event) => {
    const activity = (event as CustomEvent<AgentToolActivity>).detail;
    if (!activity?.chatId?.startsWith(scope)) return;
    const step = trace.steps[activity.chatId.slice(scope.length)];
    if (!step) return;
    const tools = step.tools ??= [];
    const detail = { id: activity.id, name: activity.tool, status: activity.status, output: diagnosticText(activity.result) };
    const index = tools.findIndex(({ id }) => id === activity.id);
    if (index >= 0) tools[index] = detail;
    else if (tools.length < 50) tools.push(detail);
  };
  if (typeof window !== 'undefined') window.addEventListener('mocu_tool_activity', listener);
  try {
    const output = await runGraph();
    trace.status = 'completed';
    trace.output = diagnosticText(output);
    return output;
  } catch (error) {
    trace.status = signal.aborted ? 'cancelled' : 'failed';
    trace.error = diagnosticText(error instanceof Error ? error.message : error);
    throw error;
  } finally {
    if (typeof window !== 'undefined') window.removeEventListener('mocu_tool_activity', listener);
    saveBuildRun(trace);
  }

  async function runGraph() {
    const order = validateExecution(system, catalog);
    const results = new Map<string, unknown>();
    const pending = new Map<string, Promise<void>>();
    for (const node of order) {
      const incoming = system.edges.filter((edge) => edge.kind === 'flow' && edge.to === node.id);
      pending.set(node.id, runStep(node, incoming));
    }
    const settled = await Promise.allSettled(pending.values());
    throwIfAborted(signal);
    const failed = settled.find((result) => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
    const sinks = order.filter(({ id }) => !system.edges.some(({ from, kind }) => kind === 'flow' && from === id));
    return sinks.length === 1 ? results.get(sinks[0].id) : sinks.map(({ id, title }) => ({ id, title, output: results.get(id) }));

    async function runStep(node: Node, incoming: Edge[]) {
      trace.steps[node.id] = { status: 'running' };
      const step = trace.steps[node.id];
      try {
        await Promise.all(incoming.map(({ from }) => pending.get(from)));
        throwIfAborted(signal);
      } catch (error) {
        trace.steps[node.id] = { status: signal.aborted ? 'cancelled' : 'blocked',
          error: error instanceof Error ? error.message : String(error) };
        throw error;
      }
      onNode(node.id, 'running');
      try {
        let value = resolveNodeInput(node, incoming, results, node.kind === 'input' && (typeof input !== 'string' || input.trim()) ? input : undefined);
        if (node.input?.trim()) {
          const rendered = node.input.replace(/{{input}}/g, () => typeof value === 'string' ? value : JSON.stringify(value) ?? '');
          try { value = JSON.parse(rendered); } catch { value = rendered; }
        }
        step.input = diagnosticText(value);
        if (node.kind === 'agent') {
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
          value = await runAgent({
            agent: {
              ...agent,
              agents: include('agent', agent.agents).filter((name) => name !== agent.agentName),
              skills,
              extensions: include('extension', agent.extensions),
              tools,
              toolSelectionConfigured: true,
            },
            userMessage: message || 'Run your configured task.',
            projectPath: system.projectPath,
            config: { signal, configurable: { mocuChatId: scope + node.id, buildWorkflow: true, buildSystemId: system.id, selectedMcpServers, workflowStack, selectedBuildSystems: include('system', []) } },
          });
        } else if (node.kind === 'system') {
          const { loadSystems, validateGraph } = await import('./storage');
          const nested = loadSystems().find(({ id }) => id === node.ref);
          if (!nested) throw new Error(`The saved workflow “${node.title}” is unavailable.`);
          validateGraph(nested);
          value = await executeSystem(nested, catalog, value,
            signal, () => {}, workflowStack);
        } else if (node.kind === 'extension') {
          const extension = catalog.extensions.find(({ manifest }) => manifest.id === node.ref);
          if (!extension?.manifest.commands?.some(({ id }) => id === node.command)) throw new Error('Choose an available extension command.');
          const reply = await raceWithAbort(executeExtensionCommand<unknown>(extension, node.command!, value, {
            signal, projectPath: system.projectPath,
          }), signal);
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
        results.set(node.id, value);
        step.status = 'done';
        step.output = diagnosticText(value);
        saveBuildRun(trace);
        onNode(node.id, 'done', value);
      } catch (error) {
        step.status = signal.aborted ? 'cancelled' : 'error';
        step.error = diagnosticText(error instanceof Error ? error.message : error);
        saveBuildRun(trace);
        onNode(node.id, 'error', error instanceof Error ? error.message : String(error));
        throw error;
      }
    }
  }
}
