import type { GatewayReasoningEffort } from '../services/ai/reasoning';
import { selectCapabilities, type Selection } from './agent-capabilities';
import { appDataDir, dirname, join } from '@tauri-apps/api/path';
import { exists, lstat, mkdir, readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';
import { listAvailableAgents } from '../chat/agent/agent-loader';
import { listAvailableSkills } from '../chat/services/skillService';
import { scanInstalledExtensions } from '../extensions/services/extension-scanner';
import { stopExtension } from '../extensions/services/extension-client';
import type { ExtensionCommand, ExtensionManifest, InstalledExtension } from '../extensions/types/extension';
import { listMcpServers } from '../mcp/manager';

export async function loadCatalog() {
  const [agents, skills, extensions, servers] = await Promise.all([
    listAvailableAgents(), listAvailableSkills(), scanInstalledExtensions(), listMcpServers(),
  ]);
  return { agents, skills, extensions, servers };
}

export type ResourceDraft = Selection & { description: string; content: string; commands?: ExtensionCommand[]; model?: string; reasoningEffort?: GatewayReasoningEffort | null };

export async function createResource(kind: 'agent' | 'skill' | 'extension', title: string, draft?: ResourceDraft) {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  if (!slug || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(slug)) throw new Error('Use a name with letters or numbers.');
  const root = await appDataDir();
  const folder = await join(root, kind === 'agent' ? 'agents' : kind === 'skill' ? 'skills' : 'extensions', kind === 'extension' ? `com.mocu.${slug}` : slug);
  if (await exists(folder)) throw new Error('A resource with that name already exists.');
  if (kind === 'agent' && (await listAvailableAgents()).some((agent) => agent.agentName.toLowerCase() === title.toLowerCase())) throw new Error('An agent with that name already exists.');
  const selected = kind === 'agent' && draft ? selectCapabilities(draft, await loadCatalog(), title) : {};
  await mkdir(folder, { recursive: true });
  if (kind === 'agent') {
    await writeTextFile(await join(folder, `${slug}.json`), JSON.stringify({
      agentName: title, description: draft?.description ?? '', mainInstruction: draft?.content || 'Describe what this agent should do with the input and what it should return.',
      agents: [], extensions: [], skills: [], tools: [], ...selected, toolSelectionConfigured: true, llm: draft?.model || null, reasoningEffort:draft?.reasoningEffort ?? null,
    }, null, 2));
    return title;
  }
  if (kind === 'skill') {
    await writeTextFile(await join(folder, 'SKILL.md'), `---\nname: ${JSON.stringify(slug)}\ndescription: ${JSON.stringify(draft?.description || "When to apply this skill.")}\n---\n\n# ${title.replace(/[\r\n]/g, ' ')}\n\n${draft?.content || "Describe the steps the agent should follow."}\n`);
    return slug;
  }
  const id = `com.mocu.${slug}`;
  const commands = draft?.commands?.length ? draft.commands : [{ id: 'transform', title: 'Transform input' }];
  const handlers = draft?.content || "const handlers = { transform: async (input) => input };";
  await writeTextFile(await join(folder, 'index.cjs'), `const readline = require('node:readline');\n\n${handlers}\n\nreadline.createInterface({ input: process.stdin }).on('line', async (line) => {\n  let request;\n  try { request = JSON.parse(line); } catch { return; }\n  if (request.id === undefined) return;\n  const reply = (result) => console.log(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }));\n  try {\n    const { command, input, config, context } = request.params || {};\n    if (request.method !== 'extension.execute' || !Object.hasOwn(handlers, command) || typeof handlers[command] !== 'function') {\n      throw new Error('Unknown command');\n    }\n    reply({ success: true, output: await handlers[command](input, { config, context }) });\n  } catch (error) {\n    reply({ success: false, error: String(error.message || error) });\n  }\n});\n`);
  await writeTextFile(await join(folder, 'manifest.json'), JSON.stringify({
    id, manifestVersion: 1, name: title, version: '0.1.0', runtime: 'node', entry: 'index.cjs',
    description: draft?.description || 'Transforms a workflow input.', commands,
  }, null, 2));
  return id;
}

async function entryPath(extension: InstalledExtension) {
  const parts = extension.manifest.entry.split('\\').join('/').split('/');
  let path = await dirname(extension.manifestPath);
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || part.includes(':')) throw new Error('Invalid extension entry path.');
    path = await join(path, part);
    if ((await lstat(path)).isSymlink) throw new Error('Cannot edit a linked extension file.');
  }
  return path;
}

export async function readExtensionCode(extension: InstalledExtension) {
  return readTextFile(await entryPath(extension));
}

export async function saveExtensionEdits(extension: InstalledExtension, manifestText: string, code: string) {
  const next = JSON.parse(manifestText) as ExtensionManifest;
  const previous = extension.manifest;
  if (!next || next.id !== previous.id || next.runtime !== previous.runtime || next.entry !== previous.entry ||
    typeof next.name !== 'string' || !next.name.trim() || typeof next.description !== 'string' || !next.description.trim() ||
    typeof next.version !== 'string' || !next.version.trim() ||
    JSON.stringify(next.permissions ?? []) !== JSON.stringify(previous.permissions ?? []) ||
    !Array.isArray(next.commands) || next.commands.some((command) => !command || !/^[\w.-]+$/.test(command.id) || !command.title?.trim()) ||
    new Set(next.commands.map(({ id }) => id)).size !== next.commands.length) {
    throw new Error('Keep identity, runtime, entry and permissions. Give each command a unique ID and title.');
  }
  const path = await entryPath(extension);
  if ((await lstat(extension.manifestPath)).isSymlink) throw new Error('Cannot edit a linked manifest.');
  const original = await readTextFile(path);
  await stopExtension(previous.id);
  await writeTextFile(path, code);
  try { await writeTextFile(extension.manifestPath, JSON.stringify(next, null, 2)); }
  catch (error) { await writeTextFile(path, original); throw error; }
}

