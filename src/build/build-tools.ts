import { extensionHostGuide, newExtensionGuide } from './extension-authoring';
import { REASONING_EFFORTS } from "../services/ai/reasoning";
import { selectionFields, selectionGuide, selectCapabilities } from './agent-capabilities';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { BUILD_SYSTEMS_CHANGED } from './storage';
import { createResource, loadCatalog, readExtensionCode, saveExtensionEdits } from './resources';
import { findArchivedBuildRun, listArchivedBuildRuns } from './run-archive';
import { applyEdits } from './workshop';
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
  description: 'Install a complete new resource for a requested workflow. Agent content is its full system prompt. Skill content is its Markdown procedure without front matter. Call build_system resources before selecting agent capabilities. ' + newExtensionGuide + ' ' + extensionHostGuide + ' ' + selectionGuide,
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

export const inspectRun = tool(async ({ systemId, runId, nodeId, field, toolId, resource, offset = 0, limit = 20 }, config) => {
  const scope = config?.configurable?.buildSystemId;
  const id = typeof scope === 'string' ? scope : systemId;
  const page = <Item>(items: Item[]) => ({items:items.slice(offset,offset + limit),total:items.length,
    nextOffset:offset + limit < items.length ? offset + limit : null});
  if (!runId) {
    const runs = await listArchivedBuildRuns(id);
    if (!resource) return JSON.stringify(page(runs));
    const matches = [];
    let index = offset;
    for (; index < runs.length && matches.length < limit; index++) {
      const run = await findArchivedBuildRun(runs[index].id,id);
      config?.signal?.throwIfAborted();
      const nodes = run?.graph.nodes.filter(item => item.kind === resource.kind && item.ref === resource.ref && run.steps[item.id]);
      if (nodes?.length) matches.push({ ...runs[index], nodes:nodes.map(item => ({id:item.id,command:item.command,status:run!.steps[item.id].status})) });
    }
    return JSON.stringify({items:matches,nextOffset:index < runs.length ? index : null});
  }
  const run = await findArchivedBuildRun(runId,id);
  if (!run) throw new Error('Run not found. List runs first.');
  if (nodeId && !run.graph.nodes.some(item => item.id === nodeId)) throw new Error('Node is absent from this run.');
  const step = nodeId ? run.steps[nodeId] : undefined;
  const recordedTool = toolId ? step?.tools?.find(item => item.id === toolId) : undefined;
  if (toolId && !recordedTool) throw new Error('Tool call not found. Inspect the run step for tool call IDs.');
  if (field && field !== 'tools') {
    const data = recordedTool ? (field === 'input' || field === 'output' ? recordedTool[field] : undefined)
      : nodeId ? step?.[field] : field === 'output' || field === 'error' ? run[field] : undefined;
    const content = data ?? '';
    const end = offset + 8000;
    return JSON.stringify({content:content.slice(offset,end),total:content.length,nextOffset:end < content.length ? end : null});
  }
  if (field === 'tools') return JSON.stringify(page((step?.tools ?? []).map(({id,name,status}) => ({id,name,status}))));
  if (nodeId) {
    const node = run.graph.nodes.find(item => item.id === nodeId)!;
    const { input, inputFields, portableAgent, ...details } = node;
    const { tools, ...record } = step ?? {};
    return JSON.stringify({ node:details, inputLength:input?.length, inputFields:Object.keys(inputFields ?? {}),
      hasPortableAgent:!!portableAgent, step:Object.fromEntries(Object.entries(record).map(([key,value]) => [key,value?.slice(0,2000)])),
      tools:page((tools ?? []).map(item => ({...item,input:item.input?.slice(0,400),output:item.output?.slice(0,400)}))) });
  }
  return JSON.stringify({id:run.id, systemId:run.graph.id, name:run.graph.name, startedAt:run.startedAt,status:run.status,
    error:run.error?.slice(0,2000), outputLength:run.output?.length,
    nodes:page(run.graph.nodes.map(({id,kind,ref,title,command}) => ({id,kind,ref,title,command,status:run.steps[id]?.status,error:run.steps[id]?.error?.slice(0,300)}))),
    edges:page(run.graph.edges) });
}, {
  name: 'inspect_build_run',
  description: 'List recorded runs, optionally by system ID or resource kind/ref. Use runId for the workflow snapshot and step statuses. Add nodeId for step previews or field to page input, output, error, beforeCall, returned, decision or tools. With nodeId and toolId, read that tool call input or output. Follow nextOffset for remaining data.',
  schema: z.object({ systemId: z.string().optional(), runId: z.string().optional(), nodeId: z.string().optional(), toolId:z.string().optional(),
    field:z.enum(['input','output','error','beforeCall','returned','decision','tools']).optional(),
    resource:z.object({kind:z.string(),ref:z.string()}).optional(),
    offset:z.number().int().nonnegative().optional(), limit:z.number().int().min(1).max(40).optional() }),
});

export const editResource = tool(async ({ kind, ref, content, edits, manifest, offset, field, ...selection }, config) => {
  const catalog = await loadCatalog();
  if (kind === 'extension') {
    const extension = catalog.extensions.find(({ manifest }) => manifest.id === ref);
    if (!extension) throw new Error('Extension not found.');
    if (content === undefined && !edits && !manifest) {
      if (field === 'metadata') return JSON.stringify(extension.manifest);
      return resourcePage(await readExtensionCode(extension), offset);
    }
    const next = edits ? applyEdits(await readExtensionCode(extension),edits) : content ?? await readExtensionCode(extension);
    config?.signal?.throwIfAborted();
    await saveExtensionEdits(extension, manifest ?? JSON.stringify(extension.manifest), next);
  } else if (kind === 'agent') {
    const agent = catalog.agents.find(({ agentName }) => agentName === ref);
    if (!agent) throw new Error('Agent not found.');
    if (content === undefined && !edits && !Object.keys(selection).length) {
      if (field === 'source') return resourcePage(agent.mainInstruction,offset);
      const { mainInstruction, ...metadata } = agent;
      return JSON.stringify({ ...metadata, instructionLength:mainInstruction.length });
    }
    const llm = selection.model === undefined ? agent.llm : selection.model;
    await saveEditedAgent(agent, {
      ...agent, ...selectCapabilities(selection,catalog,ref,agent), llm,
      reasoningEffort: selection.reasoningEffort !== undefined ? selection.reasoningEffort
        : llm === agent.llm ? agent.reasoningEffort : null,
      toolSelectionConfigured:selection.tools ? true : agent.toolSelectionConfigured,
      mainInstruction: edits ? applyEdits(agent.mainInstruction,edits) : content ?? agent.mainInstruction,
    });
  } else {
    const skill = catalog.skills.find(({ name }) => name === ref);
    if (!skill) throw new Error('Skill not found.');
    const options = { baseDir: BaseDirectory.AppData };
    if (content === undefined && !edits) return resourcePage(await readTextFile(skill.path, options),offset);
    await writeTextFile(skill.path, edits ? applyEdits(await readTextFile(skill.path,options),edits) : content!, options);
  }
  window.dispatchEvent(new Event(BUILD_SYSTEMS_CHANGED));
  return JSON.stringify({ saved: ref });
}, {
  name: 'edit_build_resource',
  description: 'Inspect or update an installed agent, skill, or extension by exact ref. Use field source for paged source and metadata for agent settings or the extension manifest. Prefer exact edits with unique text anchors over full content. Extension manifest updates preserve identity, runtime, entry and permissions. Agent capability lists can be updated independently. An installed resource may be shared across workflows. ' + extensionHostGuide + ' ' + selectionGuide,
  schema: z.object({ ...selectionFields, ...agentModelFields, kind: z.enum(['agent', 'skill', 'extension']), ref: z.string(), content: z.string().min(1).optional(),
    offset:z.number().int().nonnegative().optional(),field:z.enum(['metadata','source']).optional(),manifest:z.string().optional(),
    edits:z.array(z.object({find:z.string().min(1),replace:z.string()})).min(1).optional(),
  }).refine(request => !request.edits || request.content === undefined, 'Choose exact edits or full content.'),
});

function resourcePage(content: string, offset = 0) {
  const end = offset + 8000;
  return JSON.stringify({content:content.slice(offset,end),total:content.length,nextOffset:end < content.length ? end : null});
}

