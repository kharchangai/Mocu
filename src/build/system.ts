import { emitEvent } from '../triggers/events';
import { checkBranch, decide, validateDecision, type Decision } from './decision';
import { renderInputTemplate, upstreamNodes } from './input-template';
import { evaluate, routeMatches, type Rule } from './conditions';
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

export type Kind = 'input' | 'agent' | 'extension' | 'skill' | 'tool' | 'mcp' | 'system' | 'condition' | 'decision';
export type Node = { id: string; kind: Kind; ref: string; title: string; x: number; y: number; decision?: Decision; rule?: Rule; command?: string; input?: string; canvasCapabilities?: boolean; inputFields?: Record<string, string> };
export type Edge = { from: string; to: string; kind: 'flow' | 'capability' | 'call'; branch?: string; route?: string; returnPath?: string; returnField?: string; field?: string; outputPath?: string; orderOnly?: boolean };
export type System = { id: string; name: string; projectPath: string; nodes: Node[]; edges: Edge[] };
export type Catalog = { agents: AvailableAgent[]; skills: AvailableSkill[]; extensions: InstalledExtension[]; servers: McpServerSummary[] };

export function nodeFor(kind: Kind, ref: string, title: string, index: number, command?: string): Node {
  return { id: crypto.randomUUID(), kind, ref, title, command, x: 30 + (index % 3) * 238, y: 30 + Math.floor(index / 3) * 123 };
}

export function acceptsEdge(from: Node, to: Node, kind: Edge['kind']): boolean {
  if (from.id === to.id) return false;
  const executable = ['agent', 'extension', 'mcp', 'system', 'tool'];
  if (kind === 'call') return executable.includes(from.kind) && executable.includes(to.kind);
  if (kind === 'flow') return [...executable, 'input', 'condition', 'decision'].includes(from.kind) && [...executable, 'condition', 'decision'].includes(to.kind);
  return to.kind === 'agent' && ['agent', 'extension', 'skill', 'tool', 'mcp', 'system'].includes(from.kind);
}

export function executionOrder(system: System): Node[] {
  const runnable = system.nodes.filter(({ id }) =>
    system.edges.some((edge) => (edge.kind === 'flow' && (edge.from === id || edge.to === id)) || (edge.kind === 'call' && edge.from === id)));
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
    if(trace.status!=='cancelled') emitEvent(trace.status==='completed'?'system.completed':'system.failed',trace.output||trace.error||system.name,{id:trace.id,origin:system.id,path:system.projectPath,chain});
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
    const sinks = order.filter(({ id }) => results.has(id) && !system.edges.some(({ from, kind }) => kind === 'flow' && from === id));
    if (!sinks.length) return null;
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
      const active = incoming.filter(edge => results.has(edge.from) &&
        routeMatches(edge, results.get(edge.from), trace.steps[edge.from]?.branch));
      const calls = system.edges.filter(edge => edge.kind === 'call' && edge.from === node.id);
      if ((triggerNode && node.kind==='input' && node.ref==='trigger' && node.id!==triggerNode) || (incoming.length && !active.length)) {
        skip(node.id);
        for (const edge of calls) skip(edge.to);
        return;
      }
      onNode(node.id, 'running');
      try {
        const runInput = (node.kind === 'input' || incoming.length === 0) && (typeof input !== 'string' || input.trim()) ? input : undefined;
        let value = resolveNodeInput(node, active, results, runInput);
        if (node.input?.trim()) {
          value = renderInputTemplate(node.input, value, input, results, new Set(upstreamNodes(system, node.id).map(n => n.id)));
        }
        step.input = diagnosticText(value);
        const original = value;
        value = await invoke(node, value);
        const first = value;
        const chosen = calls.filter(edge => routeMatches(edge, first));
        for (const edge of calls) if (!chosen.includes(edge)) skip(edge.to);
        if (chosen.length) {
          step.beforeCall = diagnosticText(first);
          const replies = new Map<string, unknown>();
          const outcomes = await Promise.allSettled(chosen.map(async edge => {
            const child = system.nodes.find(n => n.id === edge.to)!;
            const childStep = trace.steps[child.id] = { status: 'running' as const };
            onNode(child.id, 'running');
            try {
              let args = resolveNodeInput(child, [edge], new Map([[node.id, first]]), undefined);
              if (child.input?.trim()) {
                args = renderInputTemplate(child.input, args, input, new Map([...results, [node.id, first]]),
                  new Set(upstreamNodes(system, child.id).map(n => n.id)));
              }
              trace.steps[child.id].input = diagnosticText(args);
              const reply = await invoke(child, args);
              replies.set(child.id, reply);
              Object.assign(childStep, { status: 'done', output: diagnosticText(reply) });
              onNode(child.id, 'done', reply);
            } catch (error) {
              Object.assign(childStep, { status: signal.aborted ? 'cancelled' : 'error', error: String(error) });
              onNode(child.id, 'error', String(error));
              throw error;
            }
          }));
          const failed = outcomes.find(r => r.status === 'rejected');
          if (failed?.status === 'rejected') throw failed.reason;
          const returned = resolveNodeInput({ ...node, inputFields: undefined }, chosen.map(edge => ({
            from: edge.to, to: node.id, kind: 'flow', field: edge.returnField, outputPath: edge.returnPath,
          })), replies, undefined);
          const resume = node.kind === 'agent'
            ? { instruction: 'Continue the original task using these returned results. Produce the final output.', original, first, returned }
            : returned;
          step.returned = diagnosticText(resume);
          value = await invoke(node, resume);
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

    function skip(id: string) {
      trace.steps[id] = { status: 'skipped' };
      onNode(id, 'skipped');
    }

    async function invoke(node: Node, value: unknown): Promise<unknown> {
        throwIfAborted(signal);
        if (node.kind === 'decision') {
          const result = await decide(node.decision, value, signal);
          const step = trace.steps[node.id];
          step.branch = result.branch;
          step.branchLabel = result.label;
          step.decision = diagnosticText(result.answer);
          if (node.decision?.includeResult) value = { input: value, decision: result.answer, branch: result.branch, label: result.label };
        } else if (node.kind === 'condition') {
          trace.steps[node.id].branch = evaluate(node, value) ? 'yes' : 'no';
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
            config: { signal, configurable: { mocuChatId: scope + node.id, buildWorkflow: true, triggerChain:chain, buildSystemId: system.id, selectedMcpServers, workflowStack, selectedBuildSystems: include('system', []) } },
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
          let reply = await raceWithAbort(executeExtensionCommand<unknown>(extension, node.command!, value, {
            signal, projectPath: system.projectPath,
          }), signal);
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
}
