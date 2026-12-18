import { REASONING_EFFORTS } from "../services/ai/reasoning";
import { selectionFields, selectionGuide, selectCapabilities } from './agent-capabilities';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { BUILD_SYSTEMS_CHANGED } from './storage';
import { createResource, loadCatalog, readExtensionCode, saveExtensionEdits } from './resources';
import { readBuildRuns } from './run-history';
import { saveEditedAgent } from '../chat/agent/agent-storage';
import { BaseDirectory, readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';

const agentModelFields = {
  model: z.string().trim().min(1).nullable().optional().describe('Agent only. Explicit model ID or null for default.'),
  reasoningEffort: z.enum(REASONING_EFFORTS).nullable().optional().describe('Agent only. Set only when requested. Use null for the model default.'),
};

export const createBuildResource = tool(async ({ kind, name, description, content, commands, ...selection }) => {
  if (kind === 'extension' && !commands?.length) throw new Error('Declare at least one command.');
  if (commands && new Set(commands.map(({ id }) => id)).size !== commands.length) throw new Error('Use unique command IDs.');
  const ref = await createResource(kind, name, { description, content, commands, ...selection, model:selection.model ?? undefined });
  window.dispatchEvent(new Event(BUILD_SYSTEMS_CHANGED));
  return JSON.stringify({ kind, ref, commands });
}, {
  name: 'install_build_resource',
  description: 'Install a complete new resource for a requested workflow. Agent content is its full system prompt. Skill content is its Markdown procedure without front matter. Extension content is Node JavaScript declaring const handlers with one async function per command ID. Each receives (input, {config, context}) and returns JSON-serializable data. Mocu supplies the JSON-RPC runtime. Use built-in Node modules and no extra permissions. Call build_system resources before selecting agent capabilities. ' + selectionGuide,
  schema: z.object({
    kind: z.enum(['agent', 'skill', 'extension']),
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().min(1),
    content: z.string().trim().min(1),
    ...selectionFields, ...agentModelFields,
    commands: z.array(z.object({
      id: z.string().regex(/^[\w.-]+$/), title: z.string().trim().min(1),
      description: z.string().optional(), workflowInputs: z.array(z.string()).optional(),
    })).optional(),
  }),
});

export const inspectRun = tool(({ systemId, runId, nodeId }, config) => {
  const scope = config?.configurable?.buildSystemId;
  const id = typeof scope === 'string' ? scope : systemId;
  if (!id) throw new Error('Provide the system ID from build_system list.');
  const runs = readBuildRuns(id);
  if (!runId) return JSON.stringify(runs.map(({ id, startedAt, status, error, steps }) => ({
    id, startedAt, status, error, steps: Object.entries(steps).map(([id, step]) => ({ id, status: step.status, error: step.error })),
  })));
  const run = runs.find(({ id }) => id === runId);
  if (!run) throw new Error('Run not found. List runs first.');
  if (nodeId) return JSON.stringify({ node: run.graph.nodes.find(({ id }) => id === nodeId), step: run.steps[nodeId] });
  return JSON.stringify({ graph: run.graph, status: run.status, error: run.error, output: run.output,
    steps: Object.entries(run.steps).map(([id, { status, error }]) => ({ id, status, error })) });
}, {
  name: 'inspect_build_run',
  description: 'List recorded workflow runs by systemId. Use runId to view the exact graph and run failure. Add nodeId to read resolved step input, output, error, and tool results from within the agent step.',
  schema: z.object({ systemId: z.string().optional(), runId: z.string().optional(), nodeId: z.string().optional() }),
});

export const editResource = tool(async ({ kind, ref, content, ...selection }) => {
  const catalog = await loadCatalog();
  if (kind === 'extension') {
    const extension = catalog.extensions.find(({ manifest }) => manifest.id === ref);
    if (!extension) throw new Error('Extension not found.');
    if (content === undefined) return JSON.stringify({ manifest: extension.manifest, content: await readExtensionCode(extension) });
    await saveExtensionEdits(extension, JSON.stringify(extension.manifest), content);
  } else if (kind === 'agent') {
    const agent = catalog.agents.find(({ agentName }) => agentName === ref);
    if (!agent) throw new Error('Agent not found.');
    if (content === undefined && !Object.keys(selection).length) return JSON.stringify(agent);
    const llm = selection.model === undefined ? agent.llm : selection.model;
    await saveEditedAgent(agent, {
      ...agent, ...selectCapabilities(selection,catalog,ref,agent), llm,
      reasoningEffort: selection.reasoningEffort !== undefined ? selection.reasoningEffort
        : llm === agent.llm ? agent.reasoningEffort : null,
      toolSelectionConfigured:selection.tools ? true : agent.toolSelectionConfigured,
      mainInstruction: content ?? agent.mainInstruction,
    });
  } else {
    const skill = catalog.skills.find(({ name }) => name === ref);
    if (!skill) throw new Error('Skill not found.');
    const options = { baseDir: BaseDirectory.AppData };
    if (content === undefined) return await readTextFile(skill.path, options);
    await writeTextFile(skill.path, content, options);
  }
  window.dispatchEvent(new Event(BUILD_SYSTEMS_CHANGED));
  return JSON.stringify({ saved: ref });
}, {
  name: 'edit_build_resource',
  description: 'Inspect an installed resource by exact kind and ref, then replace its full source or instructions by supplying content if the user requests a repair. An installed resource may be shared across workflows. Preserve its identity, commands and host interfaces. For agents you may update capability lists independently. ' + selectionGuide,
  schema: z.object({ ...selectionFields, ...agentModelFields, kind: z.enum(['agent', 'skill', 'extension']), ref: z.string(), content: z.string().trim().min(1).optional() }),
});

