import { importMcpServersDocument } from './config';

export const MAX_PLUGIN_CONFIG_BYTES = 256 * 1024;

const rootVariable = /\${(?:PLUGIN_ROOT|CODEX_PLUGIN_ROOT|CLAUDE_PLUGIN_ROOT)}/g;

export function preparePluginImport(text: string, root?: string) {
  if (new TextEncoder().encode(text).length > MAX_PLUGIN_CONFIG_BYTES) {
    throw new Error('Choose an MCP configuration smaller than 256 KB.');
  }
  let document: unknown;
  try {
    document = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('This file does not contain valid JSON.');
  }
  const record = asRecord(document);
  if (!record) throw new Error('Choose a JSON object containing MCP connections.');
  const envelope = Object.prototype.hasOwnProperty.call(record, 'mcpServers') ? 'mcpServers'
    : Object.prototype.hasOwnProperty.call(record, 'servers') ? 'servers' : null;
  if (!envelope && ('name' in record || 'interface' in record || 'extensions' in record)) {
    throw new Error('Choose the plugin’s MCP configuration (.mcp.json or mcp.json). The plugin manifest alone does not define its connections.');
  }
  const entries = envelope ? asRecord(record[envelope]) : record;
  if (!entries || Object.keys(entries).length === 0) {
    throw new Error('This configuration does not define any MCP connections.');
  }

  const resolveLocalValue = (value: unknown): unknown => {
    if (typeof value !== 'string') return value;
    return value.replace(rootVariable, () => {
      if (!root) throw new Error('Choose the plugin folder to resolve its local paths.');
      return root;
    });
  };
  const normalized = Object.fromEntries(Object.entries(entries).map(([id, raw]) => {
    const entry = asRecord(raw);
    if (!entry) return [id, raw];
    if ('oauth' in entry || 'oauthClientId' in entry) {
      throw new Error(`“${id}” requires OAuth sign-in, which Mocu does not support for MCP yet.`);
    }
    const headers = asRecord(entry.headers);
    const env = asRecord(entry.env);
    return [id, {
      ...entry,
      ...(entry.command !== undefined ? { command: resolveLocalValue(entry.command) } : {}),
      ...(entry.cwd !== undefined ? { cwd: resolveLocalValue(entry.cwd) } : root && entry.command ? { cwd: root } : {}),
      ...(Array.isArray(entry.args) ? { args: entry.args.map(resolveLocalValue) } : {}),
      ...(env ? { env: Object.fromEntries(Object.entries(env).map(
        ([name, value]) => [name, resolveLocalValue(value)],
      )) } : {}),
      ...(headers && Object.keys(headers).length > 0 && entry.auth === undefined && entry.authentication === undefined
        ? { auth: 'headers' } : {}),
    }];
  }));
  return importMcpServersDocument(JSON.stringify({ mcpServers: normalized }));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}
