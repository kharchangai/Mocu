import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { buildEdgeSchema, buildNodeSchema } from '../services/ai/tools/build-system-tool';
import { AGENT_TOOL_CATALOG } from '../chat/agent/agent-tool-catalog';
import { dataCommands } from '../runtime/core/data-tools';
import { getMcpServerTools } from '../mcp/manager';
import { loadSystems, storeSystems, validateGraph, BUILD_SYSTEMS_CHANGED } from './storage';
import { loadCatalog } from './resources';
import { executeSystem, validateExecution, type Node, type System } from './system';
import { applyEdits } from './workshop';
import type { BuildRun } from './run-history';

const nodeChanges = buildNodeSchema.omit({ id:true }).partial().strict();
const edgeChanges = buildEdgeSchema.partial().strict();
const edit = z.discriminatedUnion('op', [
  z.object({ op:z.literal('rename'), name:z.string().trim().min(1).max(150) }),
  z.object({ op:z.literal('set_project_path'), projectPath:z.string() }),
  z.object({ op:z.literal('add_node'), node:buildNodeSchema }),
  z.object({ op:z.literal('update_node'), id:z.string(), changes:nodeChanges,
    clear:z.array(z.enum(['rule','decision','command','input','inputFields','canvasCapabilities','placement','portableAgent'])).optional() }),
  z.object({ op:z.literal('edit_node_input'), id:z.string(),
    edits:z.array(z.object({find:z.string().min(1),replace:z.string()})).min(1) }),
  z.object({ op:z.literal('remove_node'), id:z.string() }),
  z.object({ op:z.literal('add_edge'), edge:buildEdgeSchema }),
  z.object({ op:z.literal('update_edge'), index:z.number().int().nonnegative(), changes:edgeChanges,
    clear:z.array(z.enum(['branch','route','field','outputPath','returnPath','returnField','orderOnly'])).optional() }),
  z.object({ op:z.literal('remove_edge'), index:z.number().int().nonnegative() }),
]);

export function applyGraphEdits(graph: System, edits: z.infer<typeof edit>[]): System {
  const next = { ...graph, nodes:[...graph.nodes], edges:[...graph.edges] };
  for (const operation of edits) {
    switch (operation.op) {
      case 'rename': next.name = operation.name; break;
      case 'set_project_path': next.projectPath = operation.projectPath; break;
      case 'add_node': next.nodes.push(operation.node); break;
      case 'update_node':
      case 'edit_node_input':
      case 'remove_node': {
        const index = next.nodes.findIndex(node => node.id === operation.id);
        if (index < 0) throw new Error('Unknown node ID: ' + operation.id);
        if (operation.op === 'remove_node') {
          next.nodes.splice(index, 1);
          next.edges = next.edges.filter(edge => edge.from !== operation.id && edge.to !== operation.id);
        } else if (operation.op === 'edit_node_input') {
          const node = next.nodes[index];
          next.nodes[index] = { ...node, input:applyEdits(node.input ?? '',operation.edits) };
        } else {
          const node = { ...next.nodes[index], ...operation.changes };
          for (const key of operation.clear ?? []) delete node[key];
          next.nodes[index] = node;
        }
        break;
      }
      case 'add_edge': next.edges.push(operation.edge); break;
      case 'update_edge':
      case 'remove_edge': {
        if (!next.edges[operation.index]) throw new Error('Unknown edge index: ' + operation.index);
        if (operation.op === 'remove_edge') next.edges.splice(operation.index, 1);
        else {
          const edge = { ...next.edges[operation.index], ...operation.changes };
          for (const key of operation.clear ?? []) delete edge[key];
          next.edges[operation.index] = edge;
        }
        break;
      }
    }
  }
  return next;
}

export async function checkAssistantGraph(graph: System, systems: System[], runnable: boolean, available?: Awaited<ReturnType<typeof loadCatalog>>, draftIds?: ReadonlySet<string>) {
  validateGraph(graph);
  const catalog = available ?? await loadCatalog();
  const systemMap = new Map(systems.map(item => [item.id, item]));
  systemMap.set(graph.id, graph);
  const done = new Set<string>();
  const active = new Set<string>();
  const executableTools: Node[] = [];
  const mcpCommands: Node[] = [];
  function check(system: System) {
    if (active.has(system.id)) throw new Error('Circular workflow reference: ' + system.name);
    if (done.has(system.id)) return;
    active.add(system.id);
    const draft = draftIds?.has(system.id);
    const checkRunnable = runnable && !draft;
    if (checkRunnable || draftIds) {
      validateGraph(system);
    }
    if (checkRunnable) {
      validateExecution(system, catalog);
    }
    for (const node of system.nodes) {
      const { kind, ref, command } = node;
      if (checkRunnable && system.edges.some(edge => edge.kind !== 'capability' && (edge.from === node.id || edge.to === node.id))) {
        if (kind === 'tool') executableTools.push(node);
        if (kind === 'mcp') mcpCommands.push(node);
      }
      if (kind === 'system') {
        const nested = systemMap.get(ref);
        if (!nested && !draft) throw new Error('Unknown nested workflow: ' + ref);
        if (nested) check(nested);
      }
      const valid = kind === 'agent' ? Boolean(node.portableAgent || catalog.agents.some(agent => agent.agentName === ref))
        : kind === 'skill' ? catalog.skills.some(skill => skill.name === ref)
        : kind === 'extension' ? catalog.extensions.some(({ manifest }) => manifest.id === ref &&
          (!command || manifest.commands?.some(item => item.id === command)))
        : kind === 'mcp' ? catalog.servers.some(({ config }) => config.enabled && config.id === ref)
        : kind === 'tool' ? ref === 'model' || (ref === 'data' && dataCommands.some(item => item === command)) ||
          AGENT_TOOL_CATALOG.some(item => item.name === ref) : true;
      if (!valid && !draft) throw new Error('Unavailable resource on card ' + node.id + ': ' + ref);
    }
    active.delete(system.id);
    done.add(system.id);
  }
  check(graph);
  if (executableTools.length) {
    const { buildBuiltinTools } = await import('../chat/agent/agent-runner');
    const tools = buildBuiltinTools(graph.projectPath);
    for (const {ref,command,id} of executableTools) {
      if (ref === 'data') continue;
      if (ref === 'model' ? !command : !tools[ref]?.some(item => item.name === command) && (Boolean(command) || tools[ref]?.length !== 1)) {
        throw new Error('Choose a valid tool command or model for card ' + id + '.');
      }
    }
  }
  for (const {ref,command,id} of mcpCommands) {
    const known = await getMcpServerTools(ref);
    if (known.length && !known.some(item => item.name === command)) throw new Error('Unknown MCP tool on card ' + id + ': ' + command);
  }
  return catalog;
}

function nodeSummary({ id, kind, ref, title, x, y, command, input, inputFields, placement }: Node) {
  return { id, kind, ref, title, x, y, command, placement, inputLength:input?.length, inputFields:Object.keys(inputFields ?? {}) };
}

export function graphSnapshot(graph: System, systems: System[]): string {
  const byId = new Map(systems.map(system => [system.id,system]));
  const visited = new Set<string>();
  const graphs: System[] = [];
  function visit(system: System) {
    if (visited.has(system.id)) return;
    visited.add(system.id);
    graphs.push(system);
    for (const node of system.nodes) {
      const child = node.kind === 'system' ? byId.get(node.ref) : undefined;
      if (child) visit(child);
    }
  }
  visit(graph);
  return JSON.stringify(graphs);
}

export function assistantGraph(selectedId: string | undefined | (() => string | undefined), originalInput: string, onSaved: (id: string) => void,
  onActivity?: (label: string) => void, onVerified?: (id:string,snapshot:string) => void,
  onFinished?: (run:BuildRun,snapshot:string) => void) {
  const revisions = new Map<string, { token:string; snapshot:string }>();
  const successfulRuns = new Map<string, {snapshot:string; input:string; reply:string}>();
  function revision(graph: System) {
    const snapshot = JSON.stringify(graph);
    const known = revisions.get(graph.id);
    if (known?.snapshot === snapshot) return known.token;
    const token = crypto.randomUUID();
    revisions.set(graph.id, { token, snapshot });
    return token;
  }
  return tool(async (request, config) => {
    const systems = loadSystems();
    const signal = config?.signal ?? new AbortController().signal;
    signal.throwIfAborted();
    const offset = request.offset ?? 0;
    const limit = request.limit ?? 30;
    const id = request.id ?? (typeof selectedId === 'function' ? selectedId() : selectedId);
    const graph = systems.find(item => item.id === id);
    if (request.action === 'list') {
      const query = request.query?.toLowerCase() ?? '';
      const items = systems.filter(item => [item.id,item.name].some(value => value.toLowerCase().includes(query)))
        .map(item => ({ id:item.id, name:item.name, nodes:item.nodes.length, edges:item.edges.length }));
      return JSON.stringify({ items:items.slice(offset,offset + limit), total:items.length });
    }
    if (request.action !== 'create' && !graph) throw new Error('Workflow not found. List workflows first or select a canvas.');
    if (request.action === 'inspect' && graph) {
      const meta = { id:graph.id, name:graph.name, projectPath:graph.projectPath, revision:revision(graph) };
      if (request.nodeId) {
        const node = graph.nodes.find(item => item.id === request.nodeId);
        if (!node) throw new Error('Unknown node ID: ' + request.nodeId);
        if (request.field) {
          const content = typeof node[request.field] === 'string' ? node[request.field] as string : JSON.stringify(node[request.field] ?? null);
          const end = offset + (request.characters ?? 6000);
          return JSON.stringify({ ...meta, nodeId:node.id, content:content.slice(offset,end), total:content.length, nextOffset:end < content.length ? end : null });
        }
        const { input, inputFields, portableAgent, ...details } = node;
        return JSON.stringify({ ...meta, node:{ ...details, inputLength:input?.length, inputFields:Object.keys(inputFields ?? {}), hasPortableAgent:!!portableAgent } });
      }
      return JSON.stringify({ ...meta, nodeCount:graph.nodes.length, edgeCount:graph.edges.length,
        nodes:graph.nodes.slice(offset,offset + limit).map(nodeSummary),
        edges:graph.edges.slice(offset,offset + limit).map((edge, index) => ({ index:offset + index, ...edge })) });
    }
    if (request.action === 'run' && graph) {
      const input = request.input ?? originalInput;
      const snapshot = graphSnapshot(graph,systems);
      const prior = successfulRuns.get(graph.id);
      if (prior?.snapshot === snapshot && prior.input === input) return prior.reply;
      const catalog = await checkAssistantGraph(graph, systems, true);
      onVerified?.(graph.id,snapshot);
      let runId: string | undefined;
      try {
        const output = await executeSystem(graph, catalog, input, signal, (nodeId,status) => {
          onActivity?.(graph.name + ' · ' + (graph.nodes.find(item => item.id === nodeId)?.title ?? nodeId) + ' · ' + status);
        }, [], undefined, [], record => { runId = record.id; onFinished?.(record,snapshot); });
        const content = typeof output === 'string' ? output : JSON.stringify(output ?? null);
        const reply = JSON.stringify({ id:graph.id, runId, completed:true, output:content.slice(0,8000), clipped:content.length > 8000 });
        successfulRuns.set(graph.id,{snapshot,input,reply});
        return reply;
      } catch (error) {
        signal.throwIfAborted();
        throw new Error((runId ? 'Run ' + runId + ' failed: ' : '') + (error instanceof Error ? error.message : String(error)));
      }
    }
    if (request.action === 'validate' && graph) {
      await checkAssistantGraph(graph, systems, true);
      onVerified?.(graph.id,graphSnapshot(graph,systems));
      return JSON.stringify({ id:graph.id, valid:true });
    }
    const creating = request.action === 'create';
    if (creating && !request.name) throw new Error('Provide a workflow name.');
    if (!creating && (!graph || !request.revision || request.revision !== revision(graph))) {
      throw new Error('Workflow changed or revision missing. Inspect it again before applying edits.');
    }
    if (!creating && !request.edits?.length) throw new Error('Provide at least one edit.');
    const base = creating ? { id:crypto.randomUUID(), name:request.name!, projectPath:'', nodes:[], edges:[] } : graph!;
    const next = applyGraphEdits(base, request.edits ?? []);
    await checkAssistantGraph(next, systems, request.requireRunnable ?? false);
    signal.throwIfAborted();
    const current = loadSystems();
    if (!creating && JSON.stringify(current.find(item => item.id === next.id)) !== JSON.stringify(base)) {
      throw new Error('Workflow changed while validating. Inspect it again and reapply your edits.');
    }
    storeSystems(creating ? [...current,next] : current.map(item => item.id === next.id ? next : item));
    window.dispatchEvent(new Event(BUILD_SYSTEMS_CHANGED));
    onSaved(next.id);
    if (request.requireRunnable) onVerified?.(next.id,graphSnapshot(next,systems));
    return JSON.stringify({ saved:next.id, name:next.name, revision:revision(next), nodes:next.nodes.length, edges:next.edges.length });
  }, {
    name:'manage_build_graph',
    description:'List or inspect saved workflows, create one, apply ordered incremental edits, statically validate, or explicitly run a workflow. Inspect gives node IDs, edge indexes and a revision for patch. Edge indexes reflect preceding edits in the batch. Create/patch allow incomplete drafts; validate before declaring ready. Read large node fields separately and use edit_node_input with unique exact anchors for long templates. Selected canvas is the default.',
    schema:z.object({ action:z.enum(['list','inspect','create','patch','validate','run']), id:z.string().optional(),
      query:z.string().optional(), name:z.string().trim().min(1).max(150).optional(), revision:z.string().optional(),
      nodeId:z.string().optional(), field:z.enum(['input','inputFields','portableAgent']).optional(),
      offset:z.number().int().nonnegative().optional(), limit:z.number().int().min(1).max(100).optional(),
      characters:z.number().int().min(1).max(16000).optional(), input:z.string().optional(),
      edits:z.array(edit).optional(), requireRunnable:z.boolean().optional().describe('Validate that the graph is runnable before saving this batch. Omit for incremental drafts.') }),
  });
}
