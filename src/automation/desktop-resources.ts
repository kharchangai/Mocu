import { z } from 'zod';
import { writeFile } from '@tauri-apps/plugin-fs';
import { absolutePath, command, confirmId, empty, found, id, withId } from './command';
import { startJob } from './desktop-jobs';
import { BUILD_SYSTEMS_CHANGED, loadSystems } from '../build/storage';
import { createResource, readExtensionCode, saveExtensionEdits } from '../build/resources';
import { findAvailableAgent, listAvailableAgents } from '../chat/agent/agent-loader';
import { deleteAgentDefinition, exportAgentPackage, installAgentPackage, saveEditedAgent } from '../chat/agent/agent-storage';
import { runAgentByName } from '../chat/agent/agent-runner';
import { getAgentRunLog, listAgentRunLogs } from '../chat/agent/run-diagnostics';
import { deleteSkill, loadProjectSkills, saveSkill } from '../chat/services/skills/projectSkillService';
import { installSkillFromZip } from '../chat/services/skillInstaller';
import { scanInstalledExtensions } from '../extensions/services/extension-scanner';
import { installExtensionFromFolder, installExtensionFromZip, uninstallExtension } from '../extensions/services/extension-installer';
import { executeExtensionCommand } from '../extensions/services/extension-service';
import { readExtensionConfigValues, saveExtensionConfigValues } from '../extensions/services/extension-config';
import { stopExtension } from '../extensions/services/extension-client';
import * as mcp from '../mcp/manager';
import { assignMcpToolToAgent, unassignMcpToolFromAgent } from '../mcp/agent-assignment';
import { REASONING_EFFORTS } from '../services/ai/reasoning';

import { DESKTOP_RESOURCES_CHANGED } from './desktop-events';

function changed() {
  window.dispatchEvent(new Event(DESKTOP_RESOURCES_CHANGED));
  window.dispatchEvent(new Event(BUILD_SYSTEMS_CHANGED));
}
const agent = async (ref: string) => found(await findAvailableAgent(ref), 'Agent');
const extension = async (ref: string) => found((await scanInstalledExtensions()).find(item => item.manifest.id === ref), 'Extension');
const skills = async () => (await loadProjectSkills()).skills;
const skill = async (name: string) => found((await skills()).find(item => item.skill.name === name), 'Skill');
const metadata = z.strictObject({ description: z.string().trim().min(1), content: z.string().min(1) });
const agentFields = z.strictObject({
  agentName: id, description: z.string(), mainInstruction: id,
  tools: z.array(id), extensions: z.array(id), agents: z.array(id), skills: z.array(id),
  buildSystemIds: z.array(id).optional(),
  llm: id.nullable(), reasoningEffort: z.enum(REASONING_EFFORTS).nullish(),
});
const mcpCommand = withId.extend({ tool: id });
const mcpAssignment = mcpCommand.extend({ agent: id });
function checkReferences(kind: string, ref: string) {
  if (loadSystems().some(item => item.nodes.some(node => node.kind === kind && node.ref === ref))) {
    throw new Error('Remove this resource from its Build graphs first');
  }
}
const publicMcp = (item: Awaited<ReturnType<typeof mcp.listMcpServers>>[number]) => {
  const { id, name, enabled, transport } = item.config;
  return { id, name, enabled, transport, status: item.status, toolCount: item.toolCount, capabilities: item.capabilities };
};

import { modelCalls } from '../chat/agent/run-diagnostics';
import { executionLimits } from '../services/ai/execution-limits';
import { assistantExtensionFiles } from '../build/assistant-extension-files';

const seconds = z.int().min(0).max(2147483);
export const resourceCommands = {
  'timeout.get': command('Read desktop agent and tool limits and extension command deadlines', empty, async () => ({
    ...executionLimits(),
    extensions: (await scanInstalledExtensions()).flatMap(({manifest}) =>
      (manifest.commands ?? []).map(action => ({ id: manifest.id, action: action.id, seconds: Math.min(action.timeoutSeconds ?? 900, 86400) }))),
  })),
  'timeout.set': command('Set desktop limits or one installed extension command deadline', z.union([
    z.strictObject({ agentSeconds: seconds.optional(), toolSeconds: seconds.min(1).optional(), confirm: z.literal(true) })
      .refine(value => value.agentSeconds !== undefined || value.toolSeconds !== undefined),
    withId.extend({ action: id, seconds: seconds.max(86400), confirm: z.literal(true) }),
  ]), async args => {
    if ('action' in args) {
      const installed = await extension(args.id);
      found(installed.manifest.commands?.find(item => item.id === args.action), 'Command').timeoutSeconds = args.seconds;
      await saveExtensionEdits(installed, JSON.stringify(installed.manifest), await readExtensionCode(installed));
      changed();
      return extension(args.id);
    }
    for (const key of ['agentSeconds', 'toolSeconds'] as const) {
      if (args[key] !== undefined) localStorage.setItem('mocu.timeout.' + key, String(args[key]));
    }
    return executionLimits();
  }),
  'extension.file': command('List, read or edit relative extension files', z.discriminatedUnion('action', [
    withId.extend({ action: z.literal('list'), path: id.optional(), offset: z.int().nonnegative().optional() }),
    withId.extend({ action: z.literal('read'), path: id, offset: z.int().nonnegative().optional() }),
    withId.extend({ action: z.literal('edit'), path: id, confirm: z.literal(true), content: z.string().optional(),
      edits: z.array(z.strictObject({ find: z.string().min(1), replace: z.string() })).min(1).optional() }),
  ]), async ({ id, ...args }) => {
    if (args.action === 'edit' && (args.content === undefined) === (args.edits === undefined)) {
      throw new Error('Provide either content or edits.');
    }
    const result = await assistantExtensionFiles.invoke({ ...args, ref: id });
    if (args.action === 'edit') return { saved: args.path };
    return typeof result === 'string' ? JSON.parse(result) : result;
  }),

  'agent.list': command('List saved agents', empty, listAvailableAgents),
  'agent.get': command('Read a saved agent', withId, ({ id }) => agent(id)),
  'agent.create': command('Create a saved agent with exact instructions', agentFields, async fields => {
    const { agentName, description, mainInstruction, llm, reasoningEffort, ...selection } = fields;
    await createResource('agent', agentName, { description, content: mainInstruction, model: llm ?? undefined, reasoningEffort, ...selection });
    changed();
    return agent(agentName);
  }),
  'agent.update': command('Edit a saved agent', withId.extend({ changes: agentFields.partial() }), async ({ id, changes }) => {
    const current = await agent(id);
    const { agentName, description, mainInstruction, agents, skills, tools, extensions, buildSystemIds, llm, reasoningEffort } = current;
    if (changes.agentName && changes.agentName !== agentName) checkReferences('agent', agentName);
    const next = { agentName, description, mainInstruction, agents, skills, tools, extensions, buildSystemIds, llm, reasoningEffort, ...changes, toolSelectionConfigured: true };
    await saveEditedAgent(current, next);
    changed();
    return agent(next.agentName);
  }),
  'agent.delete': command('Delete a saved agent package', confirmId, async ({ id }) => {
    const current = await agent(id);
    checkReferences('agent', current.agentName);
    await deleteAgentDefinition(current);
    changed();
    return { deleted: current.id };
  }),
  'agent.import': command('Install an agent ZIP package', z.strictObject({ path: absolutePath, confirm: z.literal(true) }),
    async ({ path }) => { const result = await installAgentPackage(path); changed(); return result; }),
  'agent.export': command('Export an agent to a new ZIP file', withId.extend({ path: absolutePath }),
    async ({ id, path }) => { await writeFile(path, await exportAgentPackage(await agent(id)), { createNew: true }); return { path }; }),
  'agent.run': command('Run a saved agent with its configured tools', withId.extend({ text: id }),
    ({ id, text }) => startJob('agent.run', signal => runAgentByName(id, text, '', { signal }))),
  'model.calls': command('Read recent saved-agent model usage per call', z.strictObject({
    agentId: id.optional(), extensionId: id.optional(), buildRunId: id.optional(),
  }), filters => modelCalls(filters)),
  'agent.logs': command('List recent local agent diagnostics, including runs called by extensions',
    z.strictObject({
      agentId: id.optional(), extensionId: id.optional(), buildRunId: id.optional(),
      since: z.iso.datetime({ offset: true }).optional(), until: z.iso.datetime({ offset: true }).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }), filters => {
      if (filters.since && filters.until && Date.parse(filters.since) > Date.parse(filters.until)) {
        throw new Error('The since time cannot be after the until time.');
      }
      return listAgentRunLogs(filters);
    }),
  'agent.log': command('Read a local agent diagnostic timeline by log ID', withId,
    ({ id }) => found(getAgentRunLog(id), 'Agent run log')),
  'skill.list': command('List installed skills and their resource files', empty, skills),
  'skill.get': command('Read an installed skill', withId, ({ id }) => skill(id)),
  'skill.install': command('Install a skill package', z.strictObject({ path: absolutePath, confirm: z.literal(true) }),
    ({ path }) => startJob('skill.install', async () => {
      const result = await installSkillFromZip({ zipPath: path });
      changed();
      return result;
    })),
  'skill.create': command('Create a global skill', metadata.extend({ name: id }), async ({ name, ...fields }) => {
    const ref = await createResource('skill', name, fields);
    changed();
    return skill(ref);
  }),
  'skill.update': command('Edit a skill description or instructions', withId.extend({ markdown: id, description: id }),
    async ({ id, markdown, description }) => {
      const current = await skill(id);
      const result = await saveSkill({ ...current, skill: { ...current.skill, description, instructions: markdown } });
      changed();
      return result;
    }),
  'skill.delete': command('Delete a skill and its bundled files', confirmId, async ({ id }) => {
    checkReferences('skill', id);
    await deleteSkill(await skill(id));
    changed();
    return { deleted: id };
  }),
  'extension.list': command('List installed extensions', empty, scanInstalledExtensions),
  'extension.create': command('Scaffold a local Node extension with a transform command',
    metadata.extend({ name: id, confirm: z.literal(true) }), async ({ name, description, content }) => {
      const ref = await createResource('extension', name, { description, content });
      changed();
      return extension(ref);
    }),
  'extension.get': command('Read an installed extension manifest', withId, ({ id }) => extension(id)),
  'extension.source': command('Read the installed extension entry source', withId,
    async ({ id }) => ({ code: await readExtensionCode(await extension(id)) })),
  'extension.update': command('Edit extension entry and manifest using Build workshop rules',
    withId.extend({ code: id, manifest: z.record(z.string(), z.json()), confirm: z.literal(true) }),
    async ({ id, code, manifest }) => { await saveExtensionEdits(await extension(id), JSON.stringify(manifest), code); changed(); return extension(id); }),
  'extension.install': command('Install an extension from a local ZIP or folder', z.strictObject({
    path: absolutePath, kind: z.enum(['zip', 'folder']), confirm: z.literal(true),
  }), ({ path, kind }) => startJob('extension.install', async () => {
    const result = await (kind === 'zip' ? installExtensionFromZip : installExtensionFromFolder)(path);
    changed();
    return result;
  })),
  'extension.delete': command('Uninstall an extension', confirmId, async ({ id }) => {
    const installed = await extension(id);
    checkReferences('extension', installed.manifest.id);
    await uninstallExtension(installed.manifest.id);
    changed();
    return { deleted: id };
  }),
  'extension.run': command('Run an installed extension command', withId.extend({ action: id, input: z.json().optional() }),
    ({ id, action, input }) => startJob('extension.run', async signal => {
      const installed = await extension(id);
      found(installed.manifest.commands?.find(command => command.id === action), 'Extension command');
      return executeExtensionCommand(installed, action, input, { signal });
    })),
  'extension.stop': command('Stop an installed extension process', withId,
    async ({ id }) => stopExtension((await extension(id)).manifest.id)),
  'extension.config': command('Read extension configuration, omitting password fields', withId, async ({ id }) => {
    const { manifest } = await extension(id);
    const values = await readExtensionConfigValues(id);
    return Object.fromEntries((manifest.config ?? []).filter(field => field.type !== 'password')
      .filter(field => Object.prototype.hasOwnProperty.call(values, field.key)).map(field => [field.key, values[field.key]]));
  }),
  'extension.configure': command('Set declared extension configuration values', withId.extend({
    values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  }), async ({ id, values }) => {
    const fields = (await extension(id)).manifest.config ?? [];
    if (Object.keys(values).some(key => !fields.some(field => field.key === key))) throw new Error('Unknown configuration field');
    await saveExtensionConfigValues(id, fields, { ...await readExtensionConfigValues(id), ...values });
    return { updated: id };
  }),
  'mcp.list': command('List MCP servers without credentials', empty, async () => (await mcp.listMcpServers()).map(publicMcp)),
  'mcp.import': command('Import or replace MCP configurations without running them',
    z.strictObject({ document: z.record(z.string(), z.json()), confirm: z.literal(true) }),
    ({ document }) => mcp.importMcpServers(JSON.stringify(document))),
  'mcp.delete': command('Remove a configured MCP server', confirmId, async ({ id }) => {
    await mcp.removeMcpServer(id);
    return { deleted: id };
  }),
  'mcp.connect': command('Connect a configured MCP server using its existing approval',
    withId, ({ id }) => startJob('mcp.connect', async () => publicMcp(found(await mcp.connectMcpServer(id), 'MCP server')))),
  'mcp.disconnect': command('Disconnect an MCP server', withId, ({ id }) => mcp.disconnectMcpServer(id)),
  'mcp.tools': command('List tools exposed by an MCP server', withId, ({ id }) => mcp.getMcpServerTools(id)),
  'mcp.refresh': command('Refresh tools exposed by an MCP server', withId,
    ({ id }) => startJob('mcp.refresh', () => mcp.refreshServerTools(id))),
  'mcp.call': command('Call a tool on a connected MCP server', mcpCommand.extend({ arguments: z.record(z.string(), z.json()).default({}) }),
    ({ id, tool, arguments: args }) => startJob('mcp.call', signal => mcp.callMcpTool(id, tool, args, { signal }))),
  'mcp.resources': command('List MCP resources', withId, ({ id }) => startJob('mcp.resources', () => mcp.listMcpResources(id))),
  'mcp.read': command('Read a resource from a connected MCP server', withId.extend({ uri: id }),
    ({ id, uri }) => startJob('mcp.read', () => mcp.readMcpResource(id, uri))),
  'mcp.prompts': command('List MCP prompts', withId, ({ id }) => startJob('mcp.prompts', () => mcp.listMcpPrompts(id))),
  'mcp.assign': command('Assign an MCP tool to a saved agent', mcpAssignment,
    async ({ agent: ref, id, tool }) => { await assignMcpToolToAgent((await agent(ref)).agentName, { serverId: id, toolName: tool }); changed(); return { assigned: true }; }),
  'mcp.unassign': command('Remove an MCP tool assignment', mcpAssignment,
    async ({ agent: ref, id, tool }) => { await unassignMcpToolFromAgent((await agent(ref)).agentName, { serverId: id, toolName: tool }); changed(); return { assigned: false }; }),
};
