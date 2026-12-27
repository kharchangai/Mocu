import { operators } from '../../../build/conditions';
import { executeSystem } from '../../../build/system';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { loadSystems, storeSystems, validateGraph, BUILD_SYSTEMS_CHANGED } from '../../../build/storage';
import { createResource, loadCatalog } from '../../../build/resources';
import { AGENT_TOOL_CATALOG } from '../../../chat/agent/agent-tool-catalog';
import { dataCommands } from '../../../runtime/core/data-tools';
import { portableAgentSchema } from '../../../runtime/contracts/portable';

export const buildNodeSchema = z.object({
  id: z.string().min(1).max(100),
  kind: z.enum(['input', 'agent', 'extension', 'skill', 'tool', 'mcp', 'system', 'condition', 'decision']),
  ref: z.string(),
  title: z.string().trim().min(1).max(150),
  x: z.number().finite(),
  y: z.number().finite(),
  decision: z.object({
    type: z.enum(['noul','choice','score']), question: z.string().trim().min(1), path: z.string().optional(),
    threshold: z.number().min(0).max(1).optional(), includeResult: z.boolean().optional(),
    options: z.array(z.object({id:z.string().trim().min(1),label:z.string().trim().min(1)})).min(2).optional(),
  }).optional(),
  rule: z.object({ op: z.enum(operators), path: z.string().optional(), expected: z.string().optional() }).optional(),
  command: z.string().optional(),
  input: z.string().optional(),
  canvasCapabilities: z.boolean().optional(),
  inputFields: z.record(z.string(), z.string()).optional(),
  placement: z.object({ mode: z.enum(['desktop_only','server_only','auto']).optional(),
    deviceId: z.string().optional(), prefer: z.enum(['desktop','server']).optional() }).optional(),
  portableAgent: portableAgentSchema.optional(),
});

export const buildEdgeSchema = z.object({
  from: z.string(), to: z.string(), kind: z.enum(['flow', 'capability', 'call']),
  branch: z.string().trim().min(1).optional(), route: z.string().trim().min(1).optional(),
  field: z.string().trim().min(1).max(100).optional(),
  outputPath: z.string().trim().min(1).max(160).optional(),
  returnPath: z.string().trim().min(1).optional(), returnField: z.string().trim().min(1).optional(),
  orderOnly: z.boolean().optional(),
});

export const buildSystemTool = tool(async (request, config) => {
  if (request.action === 'create_resource') {
    if (!request.resource) throw new Error('Provide a resource type and name.');
    const { kind, name } = request.resource;
    const ref = await createResource(kind, name);
    window.dispatchEvent(new Event(BUILD_SYSTEMS_CHANGED));
    return JSON.stringify({ kind, ref, ...(kind === 'extension' ? { command: 'transform' } : {}) });
  }
  const systems = loadSystems();
  const selected = config?.configurable?.selectedBuildSystems;
  const available = Array.isArray(selected) ? systems.filter(({ id }) => selected.includes(id)) : systems;
  if (request.action === 'list') return JSON.stringify(available);
  const catalog = await loadCatalog();
  if (request.action === 'run') {
    const system = available.find(({ id }) => id === request.id);
    if (!system) throw new Error('System ID was not found. Use list first.');
    validateGraph(system);
    const report = config?.configurable?.reportBuildStep;
    const originalRequest = config?.configurable?.buildRequestInput;
    const input = request.input?.trim() ? request.input
      : typeof originalRequest === 'string' ? originalRequest : request.input ?? '';
    const value = await executeSystem(system, catalog, input, config?.signal ?? new AbortController().signal, (id, status) => {
      if (typeof report === "function") report([system.name, system.nodes.find(node => node.id === id)?.title ?? id, status].join(" · "));
    }, Array.isArray(config?.configurable?.workflowStack) ? config.configurable.workflowStack : []);
    return JSON.stringify({ id: system.id, name: system.name, output: value ?? null });
  }
  if (request.action === 'resources') return JSON.stringify({
    systems: available.map(({ id, name }) => ({ id, name })),
    agents: catalog.agents.map(({ agentName }) => agentName),
    skills: catalog.skills.map(({ name }) => name),
    extensions: catalog.extensions.map(({ manifest }) => ({ id: manifest.id, commands: manifest.commands })),
    tools: AGENT_TOOL_CATALOG,
    mcp: catalog.servers.filter(({ config }) => config.enabled).map(({ config }) => ({ id: config.id, name: config.name })),
  });
  const graph = request.system;
  if (!graph) throw new Error('Provide the full system definition.');
  const found = request.id ? systems.find((item) => item.id === request.id) : undefined;
  if (request.id && !found) throw new Error('System ID was not found. Use list first.');
  const saved = { ...graph, projectPath: graph.projectPath ?? found?.projectPath ?? '', id: request.id ?? crypto.randomUUID() };
  validateGraph(saved);
  for (const entry of saved.nodes) {
    const valid = entry.kind === 'decision' || entry.kind === 'condition' || entry.kind === 'input'
      || (entry.kind === 'system' && entry.ref !== saved.id && systems.some(({ id }) => id === entry.ref))
      || (entry.kind === 'agent' && catalog.agents.some(({ agentName }) => agentName === entry.ref))
      || (entry.kind === 'skill' && catalog.skills.some(({ name }) => name === entry.ref))
      || (entry.kind === 'tool' && (entry.ref === 'model' || (entry.ref === 'data' && dataCommands.some(command => command === entry.command))
        || AGENT_TOOL_CATALOG.some(({ name }) => name === entry.ref)))
      || (entry.kind === 'mcp' && Boolean(entry.command) && catalog.servers.some(({ config }) => config.enabled && config.id === entry.ref))
      || (entry.kind === 'extension' && catalog.extensions.some(({ manifest }) =>
        manifest.id === entry.ref && (!entry.command || manifest.commands?.some(({ id }) => id === entry.command))));
    if (!valid) throw new Error(`Resource not found: ${entry.ref}. Call resources before saving.`);
  }
  // Resource discovery awaits the filesystem, so read again before saving to merge other changes.
  const current = loadSystems();
  const next = request.id ? current.map((item) => item.id === request.id ? saved : item) : [...current, saved];
  if (request.id && !next.some((item) => item === saved)) throw new Error('The system was removed during editing.');
  storeSystems(next);
  window.dispatchEvent(new Event(BUILD_SYSTEMS_CHANGED));
  return JSON.stringify({ saved: saved.id, name: saved.name });
}, {
  name: 'build_system',
  description: 'List visual Build systems, discover real resources, or save a complete graph on request. Use create_agent for an agent with real instructions. Use create_resource to scaffold a missing skill or extension in Mocu, then follow mocu-build and the resource development guide. Flow supports inputs, agents, extensions, built-in tools, MCP, systems and condition nodes. Use rule.op and optional rule.path and rule.expected. Use separate decision nodes with decision.question and decision.type noul (yes/no), choice or score (ordered). For choice and score supply decision.options with unique id and label; use the option id as branch. Set branch yes/no on condition outputs. A route matches a name in output.routes. A call edge invokes a dedicated child and runs its caller again with the returned value. Use capability edges from skills, tools, extensions or child agents to agents. Use list before editing and keep the existing id. Use run with the saved id and optional input to execute a system requested by the user and obtain its output.',
  schema: z.object({
    action: z.enum(['list', 'resources', 'save', 'run', 'create_resource']),
    resource: z.object({ kind: z.enum(['skill', 'extension']), name: z.string().trim().min(1).max(100) }).optional(),
    id: z.string().optional(),
    input: z.string().optional().describe('Workflow input. For user-message workflows pass the original user request verbatim. If omitted, the current chat request is used when available.'),
    system: z.object({
      name: z.string().trim().min(1).max(150),
      projectPath: z.string().optional(),
      nodes: z.array(buildNodeSchema),
      edges: z.array(buildEdgeSchema),
    }).optional(),
  }),
});
