import { downloadDir, join } from '@tauri-apps/api/path';
import { lstat, readDir, readTextFile } from '@tauri-apps/plugin-fs';
import { fetch } from '@tauri-apps/plugin-http';
import { MAX_PLUGIN_CONFIG_BYTES, preparePluginImport } from './plugin-import';

type RegistryInput = { name?: string; type?: string; value?: string; default?: string; isRequired?: boolean };
type RegistryServer = {
  name?: string;
  title?: string;
  version?: string;
  remotes?: { type?: string; url?: string; headers?: RegistryInput[] }[];
  packages?: {
    registryType?: string;
    registryBaseUrl?: string;
    identifier?: string;
    version?: string;
    runtimeHint?: string;
    transport?: { type?: string };
    runtimeArguments?: RegistryInput[];
    packageArguments?: RegistryInput[];
    environmentVariables?: RegistryInput[];
  }[];
};

export type PluginCandidate = {
  title: string;
  source: string;
  version?: string;
  text?: string;
  root?: string;
  issue?: string;
  localFile?: boolean;
};

const registryUrl = 'https://registry.modelcontextprotocol.io/v0.1/servers';
const safeArgument = /^[a-zA-Z0-9@_./:=+-]+$/;
const packageVersion = /^[0-9]+(?:\.[0-9]+){1,3}(?:[-+][0-9A-Za-z.-]+)?$/;

export function registryCandidate(server: RegistryServer): PluginCandidate {
  const name = server.name || '';
  const title = server.title || name;
  const source = `MCP Registry: ${name}`;
  const base = { title, source, version: server.version };
  const entry = (settings: object) => JSON.stringify({ mcpServers: { [name]: { name: title, ...settings } } });

  for (const remote of server.remotes ?? []) {
    if (!remote.url || /[{}]/.test(remote.url) || remote.headers?.some((header) => header.isRequired)) continue;
    if (remote.type !== 'streamable-http' && remote.type !== 'sse') continue;
    try {
      const url = new URL(remote.url);
      if (url.protocol !== 'https:' || url.username || url.password) continue;
      return { ...base, text: entry({ url: url.href, type: remote.type }) };
    } catch {
      continue;
    }
  }

  for (const pack of server.packages ?? []) {
    const npm = pack.registryType === 'npm';
    if ((!npm && pack.registryType !== 'pypi') || pack.transport?.type !== 'stdio') continue;
    if (pack.runtimeHint && pack.runtimeHint !== (npm ? 'npx' : 'uvx')) continue;
    if (pack.registryBaseUrl && pack.registryBaseUrl.replace(/\/$/, '') !== (npm ? 'https://registry.npmjs.org' : 'https://pypi.org')) continue;
    if (!pack.identifier || !(npm ? /^(?:@[a-z0-9_-]+\/)?[a-z0-9_][a-z0-9_.-]*$/ : /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/).test(pack.identifier)
      || !pack.version || !packageVersion.test(pack.version)) continue;
    if (pack.runtimeArguments?.length || pack.environmentVariables?.some((variable) => variable.isRequired)) continue;
    const args: string[] = [];
    let supported = true;
    for (const argument of pack.packageArguments ?? []) {
      const value = argument.value ?? argument.default;
      if (value === undefined && !argument.isRequired) continue;
      if (!value || value.startsWith('-') || !safeArgument.test(value)) { supported = false; break; }
      if (argument.type === 'named' && argument.name && /^--?[a-zA-Z][\w-]*$/.test(argument.name)) {
        args.push(argument.name, value);
      } else if (argument.type === 'positional') {
        args.push(value);
      } else { supported = false; break; }
    }
    if (!supported) continue;
    const command = npm ? 'npx' : 'uvx';
    const versioned = `${pack.identifier}${npm ? '@' : '=='}${pack.version}`;
    return { ...base, text: entry({ command, args: npm ? ['--yes', versioned, ...args] : [versioned, ...args] }) };
  }
  return { ...base, issue: 'This listing needs extra setup, credentials, or an unsupported runtime. Follow the provider’s setup instructions.' };
}

export async function searchPluginRegistry(query: string, signal?: AbortSignal): Promise<PluginCandidate[]> {
  const url = new URL(registryUrl);
  url.search = new URLSearchParams({ search: query, limit: '16', version: 'latest' }).toString();
  const response = await fetch(url, { signal, connectTimeout: 8000, maxRedirections: 0 });
  if (!response.ok) throw new Error(`MCP Registry returned HTTP ${response.status}.`);
  const result = await response.json() as { servers?: { server?: RegistryServer }[] };
  return (result.servers ?? []).flatMap(({ server }) => server?.name ? [registryCandidate(server)] : []);
}

const configNames = new Set(['.mcp.json', 'mcp.json']);
const skippedFolders = new Set(['.git', '.mocu', 'node_modules', 'target', 'dist', 'vendor']);
const key = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export async function searchLocalPlugins(query: string, projectPath?: string, signal?: AbortSignal): Promise<PluginCandidate[]> {
  const roots = [projectPath, await downloadDir().catch(() => undefined)];
  const queue = [...new Set(roots.filter((root): root is string => Boolean(root)))].map((path) => ({ path, depth: 0 }));
  const needle = key(query);
  if (!needle) return [];
  const found: PluginCandidate[] = [];
  let scanned = 0;
  while (queue.length && found.length < 6 && scanned++ < 100) {
    signal?.throwIfAborted();
    const directory = queue.shift()!;
    const metadata = await lstat(directory.path).catch(() => null);
    if (!metadata?.isDirectory || metadata.isSymlink) continue;
    const files = await readDir(directory.path).catch(() => []);
    for (const file of files) {
      if (file.isSymlink) continue;
      if (file.isDirectory && directory.depth < 3 && !skippedFolders.has(file.name.toLowerCase()) && queue.length < 200) {
        queue.push({ path: await join(directory.path, file.name), depth: directory.depth + 1 });
      }
      if (found.length >= 6 || !file.isFile || !configNames.has(file.name.toLowerCase())) continue;
      const path = await join(directory.path, file.name);
      try {
        const info = await lstat(path);
        if (!info.isFile || info.isSymlink || info.size > MAX_PLUGIN_CONFIG_BYTES) continue;
        const text = await readTextFile(path);
        const prepared = preparePluginImport(text, directory.path);
        const folder = directory.path.split(/[\\/]/).filter(Boolean).pop() ?? '';
        const match = prepared.servers.find(({ id, name }) => key(id).includes(needle) || key(name).includes(needle));
        if (match || key(folder).includes(needle)) {
          found.push({ title: match?.name ?? folder, source: path, text, root: directory.path, localFile: true });
        }
      } catch {
        continue;
      }
    }
  }
  return found;
}
