import { useCallback, useEffect, useMemo, useState } from 'react';
import { confirm } from '@tauri-apps/plugin-dialog';
import { Cable, ChevronDown, FileJson, Globe, LoaderCircle, MessageSquare, Plug, Plus, RefreshCw, Search } from 'lucide-react';
import { IntegrationActions, IntegrationEmpty, IntegrationSearch } from '../../components/IntegrationControls';
import { ResourceDeleteDialog } from '../../components/ResourceDeleteDialog';

import { normalizeMcpServerId } from '../config';
import { PluginDialog, PluginImportDialog } from './PluginImportDialog';
import {
  connectMcpServer,
  disconnectMcpServer,
  ensureMcpRuntime,
  getMcpServerDiagnostics,
  listMcpServers,
  refreshServerTools,
  removeMcpServer,
  saveMcpServer,
  subscribeToMcpManager,
} from '../manager';
import {
  McpApprovalRequiredError,
  type McpServerConfig,
  type McpServerSummary,
  type McpToolInfo,
} from '../types';
import './mcp.css';

type FormState = {
  id: string;
  name: string;
  description: string;
  transport: 'stdio' | 'streamable-http' | 'sse';
  enabled: boolean;
  command: string;
  args: string;
  cwd: string;
  url: string;
  allowInsecureHttp: boolean;
  authType: 'none' | 'bearer' | 'headers';
  bearerToken: string;
  headers: string;
  env: string;
  timeoutSeconds: string;
  connectTimeoutSeconds: string;
};

const emptyForm = (): FormState => ({
  id: '',
  name: '',
  description: '',
  transport: 'streamable-http',
  enabled: true,
  command: '',
  args: '',
  cwd: '',
  url: '',
  allowInsecureHttp: false,
  authType: 'none',
  bearerToken: '',
  headers: '',
  env: '',
  timeoutSeconds: '',
  connectTimeoutSeconds: '',
});

function parseJsonRecord(text: string): Record<string, string> {
  const trimmed = text.trim();
  if (!trimmed) {
    return {};
  }
  const parsed = JSON.parse(trimmed) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Expected a JSON object of string values.');
  }
  const record: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value !== 'string') {
      throw new Error(`"${key}" must be a string.`);
    }
    record[key] = value;
  }
  return record;
}

function formToDraft(form: FormState): { config: McpServerConfig; secrets: Record<string, string> } {
  const timeout = Number(form.timeoutSeconds);
  const connectTimeout = Number(form.connectTimeoutSeconds);

  const config: McpServerConfig = {
    id: form.id.trim() || normalizeMcpServerId(form.name),
    name: form.name.trim() || form.id.trim(),
    transport: form.transport,
    enabled: form.enabled,
    authType: form.authType,
  };

  if (form.description.trim()) {
    config.description = form.description.trim();
  }

  if (form.transport === 'stdio') {
    config.command = form.command.trim();
    config.args = form.args
      .split('\n')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    if (form.cwd.trim()) {
      config.cwd = form.cwd.trim();
    }
  } else {
    config.url = form.url.trim();
    if (form.allowInsecureHttp) {
      config.allowInsecureHttp = true;
    }
  }

  if (Number.isFinite(timeout) && timeout > 0) {
    config.timeoutSeconds = Math.round(timeout);
  }
  if (Number.isFinite(connectTimeout) && connectTimeout > 0) {
    config.connectTimeoutSeconds = Math.round(connectTimeout);
  }

  // Everything secret-shaped goes to the secrets store, never the config.
  const secrets: Record<string, string> = {};
  if (form.bearerToken.trim()) {
    secrets['__bearerToken'] = form.bearerToken;
  }
  for (const [key, value] of Object.entries(parseJsonRecord(form.headers))) {
    secrets[`__header:${key}`] = value;
  }
  for (const [key, value] of Object.entries(parseJsonRecord(form.env))) {
    secrets[`__env:${key}`] = value;
  }

  return { config, secrets };
}

export function McpPage({ onFindInChat }: { onFindInChat: (name: string) => void }) {
  const [servers, setServers] = useState<McpServerSummary[]>([]);
  const [pluginName, setPluginName] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [busyMessages, setBusyMessages] = useState<Record<string, string>>({});
  const [serverToDelete, setServerToDelete] = useState<McpServerSummary | null>(null);

  const [showImport, setShowImport] = useState(false);
  const [installMessage, setInstallMessage] = useState('');

  const [editorTarget, setEditorTarget] = useState<
    { mode: 'add' } | { mode: 'edit'; serverId: string } | null
  >(null);

  const [form, setForm] = useState<FormState>(emptyForm());
  const [diagnostics, setDiagnostics] = useState<
    Record<string, string[]>
  >({});
  const [toolCache, setToolCache] = useState<Record<string, McpToolInfo[]>>(
    {},
  );

  /*
   * The tool list of a server stays collapsed by default. Clicking
   * "Show tools" loads (once) and reveals every tool the server exposes;
   * "Hide tools" collapses it again.
   */
  const [expandedTools, setExpandedTools] = useState<Set<string>>(
    () => new Set(),
  );

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const summaries = await listMcpServers();
      setServers(summaries);

      // Tool lists are loaded on demand (per-card "Show tools"), so a page
      // refresh never pulls every tool list of every connected server.
      setToolCache((current) => {
        const connectedIds = new Set(
          summaries
            .filter((summary) => summary.status === 'connected')
            .map((summary) => summary.config.id),
        );

        const next: Record<string, McpToolInfo[]> = {};
        for (const [serverId, tools] of Object.entries(current)) {
          if (connectedIds.has(serverId)) {
            next[serverId] = tools;
          }
        }
        return next;
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        await ensureMcpRuntime();
      } catch (error) {
        setPageError(
          error instanceof Error ? error.message : 'MCP runtime is unavailable.',
        );
      }
      await refresh();
    })();
  }, [refresh]);

  useEffect(() => {
    return subscribeToMcpManager(() => {
      void refresh();
    });
  }, [refresh]);

  const withBusy = useCallback(
    async (
      id: string,
      action: () => Promise<unknown>,
      message = 'Working…',
      rethrow = false,
    ): Promise<void> => {
      setBusyIds((current) => {
        const next = new Set(current);
        next.add(id);
        return next;
      });
      setBusyMessages((current) => ({ ...current, [id]: message }));
      setPageError(null);

      try {
        await action();
        await refresh();
      } catch (reason) {
        setPageError(reason instanceof Error ? reason.message : String(reason));
        if (rethrow) throw reason;
      } finally {
        setBusyIds((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
        setBusyMessages((current) => {
          const next = { ...current };
          delete next[id];
          return next;
        });
      }
    },
    [refresh],
  );

  const openAdd = useCallback((transport: FormState['transport'] = 'streamable-http') => {
    setPageError(null);
    setForm({ ...emptyForm(), transport });
    setEditorTarget({ mode: 'add' });
  }, []);

  const openEdit = useCallback((summary: McpServerSummary) => {
    setPageError(null);
    const { config } = summary;
    setForm({
      id: config.id,
      name: config.name,
      description: config.description ?? '',
      transport: config.transport,
      enabled: config.enabled,
      command: config.command ?? '',
      args: (config.args ?? []).join('\n'),
      cwd: config.cwd ?? '',
      url: config.url ?? '',
      allowInsecureHttp: config.allowInsecureHttp === true,
      authType: config.authType,
      bearerToken: '',
      headers: '',
      env: '',
      timeoutSeconds: config.timeoutSeconds ? String(config.timeoutSeconds) : '',
      connectTimeoutSeconds: config.connectTimeoutSeconds
        ? String(config.connectTimeoutSeconds)
        : '',
    });
    setEditorTarget({ mode: 'edit', serverId: config.id });
  }, []);

  const handleSaveForm = useCallback(async (): Promise<void> => {
    if (!editorTarget) {
      return;
    }

    const { config, secrets } = formToDraft(form);
    if (editorTarget.mode === 'add' && (await listMcpServers()).some(
      ({ config: existing }) => existing.id === normalizeMcpServerId(config.id),
    )) {
      throw new Error('A connection with this ID already exists. Choose a different name or server ID.');
    }

    // Encode the secret-shaped values into the secrets record shape used by
    // the storage layer.
    const bearerToken = secrets['__bearerToken'];
    const headers: Record<string, string> = {};
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(secrets)) {
      if (key.startsWith('__header:')) {
        headers[key.slice('__header:'.length)] = value;
      } else if (key.startsWith('__env:')) {
        env[key.slice('__env:'.length)] = value;
      }
    }

    await saveMcpServer(config, {
      ...(bearerToken ? { bearerToken } : {}),
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
      ...(Object.keys(env).length > 0 ? { env } : {}),
    });

    setEditorTarget(null);
    await refresh();
  }, [editorTarget, form, refresh]);

  const handleTest = useCallback(
    (summary: McpServerSummary): Promise<void> =>
      withBusy(summary.config.id, async () => {
        try {
          await connectMcpServer(summary.config.id);
        } catch (error) {
          if (!(error instanceof McpApprovalRequiredError)) {
            throw error;
          }

          const config = summary.config;
          const command = [config.command, ...(config.args ?? [])]
            .filter((part): part is string => Boolean(part))
            .map((part) => (/[\\s"]/.test(part) ? JSON.stringify(part) : part))
            .join(' ');

          const approved = await confirm(
            `Mocu is about to start this local MCP process:\n\n${command}\n\n` +
              'The package may be downloaded and executed on this machine. ' +
              'Only approve it if you trust this command and its package.',
            {
              title: 'Approve MCP server',
              kind: 'warning',
            },
          );

          if (!approved) {
            return;
          }

          await connectMcpServer(summary.config.id, { approve: true });
        }
      }, 'Connecting to MCP server…'),
    [withBusy],
  );

  const handleDisconnect = useCallback(
    (summary: McpServerSummary): Promise<void> =>
      withBusy(summary.config.id, () => disconnectMcpServer(summary.config.id), 'Disconnecting MCP server…'),
    [withBusy],
  );

  const handleRemove = useCallback(
    (summary: McpServerSummary): void => setServerToDelete(summary),
    [],
  );

  const handleToggleEnabled = useCallback(
    (summary: McpServerSummary): Promise<void> =>
      withBusy(summary.config.id, async () => {
        const nextConfig: McpServerConfig = {
          ...summary.config,
          enabled: !summary.config.enabled,
        };
        await saveMcpServer(nextConfig, {});
        if (!nextConfig.enabled) {
          await disconnectMcpServer(summary.config.id);
        }
      }, 'Updating MCP server…'),
    [withBusy],
  );

  const handleLoadDiagnostics = useCallback(
    async (summary: McpServerSummary): Promise<void> => {
      const lines = await getMcpServerDiagnostics(summary.config.id);
      setDiagnostics((current) => ({ ...current, [summary.config.id]: lines }));
    },
    [],
  );

  const handleLoadTools = useCallback(
    async (summary: McpServerSummary): Promise<void> => {
      const tools = await refreshServerTools(summary.config.id);
      setToolCache((current) => ({ ...current, [summary.config.id]: tools }));
    },
    [],
  );

  const handleToggleTools = useCallback(
    async (summary: McpServerSummary): Promise<void> => {
      const serverId = summary.config.id;
      const isExpanded = expandedTools.has(serverId);

      if (isExpanded) {
        setExpandedTools((current) => {
          const next = new Set(current);
          next.delete(serverId);
          return next;
        });
        return;
      }

      setExpandedTools((current) => new Set(current).add(serverId));

      // Load the tool list the first time the card is expanded.
      if ((toolCache[serverId] ?? []).length === 0) {
        try {
          const tools = await refreshServerTools(serverId);
          setToolCache((current) => ({ ...current, [serverId]: tools }));
        } catch (reason) {
          setPageError(reason instanceof Error ? reason.message : String(reason));
        }
      }
    },
    [expandedTools, toolCache],
  );


  const sortedServers = useMemo(
    () => [...servers].sort((first, second) => first.config.name.localeCompare(second.config.name)),
    [servers],
  );

  const search = query.trim().toLocaleLowerCase();
  const visibleServers = sortedServers.filter(({ config, status }) => {
    const matchesStatus = statusFilter === 'all' ||
      (statusFilter === 'disabled' ? !config.enabled : config.enabled && status === statusFilter);
    return matchesStatus && [config.name, config.id, config.description ?? '', config.transport]
      .some((value) => value.toLocaleLowerCase().includes(search));
  });

  return (
    <section className="mcp-page integration-page plugins-page">
      <div className="plugins-workspace">
      <header className="plugins-heading">
        <h1>Plugins</h1>
        <p>Bring tools from other apps into your Mocu chats.</p>
      </header>

      <section className="plugins-discover" aria-labelledby="plugins-discover-title">
        <div className="plugins-discover-heading">
          <span className="plugins-discover-icon" aria-hidden="true"><Search size={20} /></span>
          <div>
            <h2 id="plugins-discover-title">Find a plugin</h2>
            <p>Ask Mocu to look in the MCP Registry and on this computer.</p>
          </div>
        </div>
        <form className="plugins-find-form" onSubmit={(event) => {
          event.preventDefault();
          if (pluginName.trim()) onFindInChat(pluginName.trim());
        }}>
          <label htmlFor="plugin-find-name">Plugin name</label>
          <div className="plugins-find-controls">
            <input id="plugin-find-name" value={pluginName} onChange={(event) => setPluginName(event.target.value)}
              placeholder="e.g. Obsidian" required maxLength={100} autoComplete="off" aria-describedby="plugins-find-hint" />
            <button type="submit" className="mcp-button mcp-button--primary ts-button" disabled={!pluginName.trim()}>
              <MessageSquare size={16} aria-hidden="true" /> Find in chat
            </button>
          </div>
          <p id="plugins-find-hint">Opens a draft in a new chat for you to review and send.</p>
        </form>
        <details className="plugins-manual">
          <summary><Plus size={16} aria-hidden="true" /> Add manually <ChevronDown size={16} aria-hidden="true" /></summary>
          <div className="plugins-manual-actions">
          <button type="button" className="mcp-button mcp-button--primary ts-button" onClick={() => {
            setInstallMessage('');
            setShowImport(true);
          }}><FileJson size={17} aria-hidden="true" /> Import JSON</button>
          <button type="button" className="mcp-button" onClick={() => openAdd()}>
            <Globe size={17} aria-hidden="true" /> Server URL
          </button>
          <button type="button" className="mcp-button" onClick={() => openAdd('stdio')}>
            <Cable size={17} aria-hidden="true" /> Local command
          </button>
          </div>
        </details>
      </section>

      <section className="plugins-library" aria-labelledby="plugins-library-title">
      <header className="plugins-library-heading">
        <div>
          <h2 id="plugins-library-title">Installed plugins</h2>
          <p>Choose a connected plugin in chat with <code>/mcp</code>.</p>
        </div>
        <button type="button" className="mcp-button" disabled={loading} onClick={() => void refresh()}>
          <RefreshCw size={15} aria-hidden="true" /> Refresh
        </button>
      </header>
      {sortedServers.length > 0 && (
      <div className="integration-toolbar">
        <IntegrationSearch label="Search installed plugins" query={query} onChange={setQuery} resultLabel={loading ? undefined : `${visibleServers.length} found`} />
        <label className="integration-filter">
          <span>Status</span>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
            <option value="all">All statuses</option>
            <option value="connected">Connected</option>
            <option value="disconnected">Disconnected</option>
            <option value="connecting">Connecting</option>
            <option value="error">Needs attention</option>
            <option value="disabled">Disabled</option>
          </select>
        </label>
      </div>
      )}
      {installMessage && <p className="plugins-install-status" role="status">{installMessage} Connect a plugin to see its tools.</p>}

      {pageError && !showImport && !editorTarget && <pre className="mcp-error" role="alert">{pageError}</pre>}
      {loading && <p className="mcp-status">Loading MCP servers…</p>}
      {Object.keys(busyMessages).length > 0 && <div className="mcp-operation-status" role="status" aria-live="polite"><LoaderCircle size={16} />{Object.values(busyMessages)[0]}</div>}

      {!loading && visibleServers.length === 0 && (
        sortedServers.length ? (
          <IntegrationEmpty title="No matching plugins">
            <button type="button" className="mcp-button" onClick={() => { setQuery(''); setStatusFilter('all'); }}>Clear filters</button>
          </IntegrationEmpty>
        ) : (
          <div className="plugins-empty">
            <Plug size={19} aria-hidden="true" />
            <p><strong>No plugins installed yet.</strong> Your connections will appear here after installation.</p>
          </div>
        )
      )}

      {visibleServers.length > 0 && <div className="mcp-grid">
        {visibleServers.map((summary) => {
          const { config } = summary;
          const busy = busyIds.has(config.id);
          const tools = toolCache[config.id] ?? [];

          return (
            <article key={config.id} className="mcp-card">
              <header className="mcp-card-header">
                <h3>
                  {config.name}
                </h3>
                <div className="mcp-card-badges">
                  <span className="mcp-badge">{config.transport === 'stdio' ? 'Local' : 'Remote'}</span>
                  <span className={`integration-status integration-status--${config.enabled ? summary.status : 'disabled'}`}>
                    <span className={`mcp-status-dot mcp-status-dot--${config.enabled ? summary.status : 'disconnected'}`} aria-hidden="true" />
                    {!config.enabled ? 'Disabled' : summary.status === 'error' ? 'Needs attention' : summary.status}
                  </span>
                </div>
              </header>

              {config.description?.trim() && (
                <p className="mcp-card-description">{config.description}</p>
              )}

              {summary.status === 'connected' && (
                <div className="mcp-card-meta">
                  <span>{summary.toolCount} {summary.toolCount === 1 ? 'tool' : 'tools'}</span>
                  {summary.capabilities.resources && <span>Resources</span>}
                  {summary.capabilities.prompts && <span>Prompts</span>}
                </div>
              )}

              {summary.error && <pre className="mcp-error">{summary.error}</pre>}

              <div className="mcp-card-actions">
                {!config.enabled ? (
                  <button type="button" className="mcp-button mcp-button--small mcp-button--primary" disabled={busy} onClick={() => void handleToggleEnabled(summary)}>
                    Enable
                  </button>
                ) : summary.status !== 'connected' ? (
                  <button
                    type="button"
                    className="mcp-button mcp-button--small mcp-button--primary"
                    disabled={busy || summary.status === 'connecting'}
                    onClick={() => void handleTest(summary)}
                  >
                    {busy ? 'Connecting…' : summary.status === 'error' ? 'Retry connection' : 'Connect'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="mcp-button mcp-button--small"
                    disabled={busy}
                    onClick={() => void handleDisconnect(summary)}
                  >
                    Disconnect
                  </button>
                )}

                <button type="button" className="mcp-button mcp-button--small" disabled={busy} onClick={() => openEdit(summary)}>
                  Edit server
                </button>
                <IntegrationActions>
                  {config.enabled && (
                    <button type="button" className="mcp-button mcp-button--small" disabled={busy} onClick={() => void handleToggleEnabled(summary)}>
                      Disable
                    </button>
                  )}
                  <button type="button" className="mcp-button mcp-button--small" disabled={busy} onClick={() => void handleLoadDiagnostics(summary)}>
                    Diagnostics
                  </button>
                  <button type="button" className="mcp-button mcp-button--small mcp-button--danger" disabled={busy} onClick={() => handleRemove(summary)}>
                    Remove
                  </button>
                  <details className="integration-help">
                    <summary>{config.transport === 'stdio' ? 'Command and notes' : 'Endpoint and notes'}</summary>
                    <pre className="mcp-card-notes">{config.transport === 'stdio'
                      ? [config.command, ...(config.args ?? [])].join(' ')
                      : config.url}</pre>
                    {!!config.notes?.length && <pre className="mcp-card-notes">{config.notes.join('\n')}</pre>}
                  </details>
                </IntegrationActions>
              </div>

              {diagnostics[config.id]?.length > 0 && (
                <pre className="mcp-diagnostics">
                  {diagnostics[config.id].join('\n')}
                </pre>
              )}

              {summary.status === 'connected' && (
                <div className="mcp-tools">
                  <button
                    type="button"
                    className="mcp-button mcp-button--small"
                    aria-expanded={expandedTools.has(config.id)}
                    onClick={() => void handleToggleTools(summary)}
                  >
                    {expandedTools.has(config.id)
                      ? 'Hide tools'
                      : `Show tools${summary.toolCount > 0 ? ` (${summary.toolCount})` : ''}`}
                  </button>

                  {expandedTools.has(config.id) && (
                    (toolCache[config.id] ?? []).length === 0 ? (
                      <button
                        type="button"
                        className="mcp-button mcp-button--small"
                        onClick={() => void handleLoadTools(summary)}
                      >
                        Load tool list
                      </button>
                    ) : (
                      tools.map((mcpTool) => (
                        <div key={mcpTool.name} className="mcp-tool-row">
                          <div className="mcp-tool-row-top">
                            <span className="mcp-tool-name">{mcpTool.name}</span>
                            <span className="mcp-tool-availability">
                              Available in chat with <code>/mcp</code>
                            </span>
                          </div>
                          {mcpTool.description && (
                            <span className="mcp-tool-description">
                              {mcpTool.description}
                            </span>
                          )}
                        </div>
                      ))
                    )
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>}
      </section>

      <details className="plugins-compatibility">
        <summary><ChevronDown size={15} aria-hidden="true" /> Which plugins work with Mocu?</summary>
        <p>Mocu connects to plugins that provide an MCP server URL or a local MCP command. The ChatGPT app directory, OAuth sign-in, embedded app screens, and plugin skills or hooks are outside this installer.</p>
        <p>Remote servers can use a bearer token or custom headers. Mocu asks before it starts a new local command.</p>
      </details>
      </div>

      {showImport && (
        <PluginImportDialog servers={servers} onClose={() => setShowImport(false)} onInstalled={(message) => {
          setInstallMessage(message);
          setShowImport(false);
        }} />
      )}

      {editorTarget && (
        <PluginDialog titleId="mcp-editor-title" busy={busyIds.has('__form__')} onClose={() => {
          setPageError(null);
          setEditorTarget(null);
        }}>
            <h2 id="mcp-editor-title">
              {editorTarget.mode === 'add' ? (form.transport === 'stdio' ? 'Add local command' : 'Add server URL') : `Edit ${form.name || editorTarget.serverId}`}
            </h2>
            {editorTarget.mode === 'add' && <p className="plugins-dialog-intro">Save the connection, then connect it to discover its tools.</p>}
            {pageError && <pre className="mcp-error" role="alert">{pageError}</pre>}

            <div className="mcp-field-row">
              <div className="mcp-field">
                <label htmlFor="mcp-id">Server ID (optional)</label>
                <input
                  id="mcp-id"
                  value={form.id}
                  disabled={editorTarget.mode === 'edit'}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, id: event.target.value }))
                  }
                  placeholder="chrome-devtools"
                />
              </div>

              <div className="mcp-field">
                <label htmlFor="mcp-name">Display name</label>
                <input
                  id="mcp-name"
                  autoFocus
                  value={form.name}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, name: event.target.value }))
                  }
                />
              </div>
            </div>

            <div className="mcp-field">
              <label htmlFor="mcp-description">Description (shown to the agent)</label>
              <input
                id="mcp-description"
                value={form.description}
                onChange={(event) =>
                  setForm((current) => ({ ...current, description: event.target.value }))
                }
                placeholder="What this server provides, e.g. Browser automation and page inspection"
              />
            </div>

            <div className="mcp-field-row">
              <div className="mcp-field">
                <label htmlFor="mcp-transport">Transport</label>
                <select
                  id="mcp-transport"
                  value={form.transport}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      transport: event.target.value as FormState['transport'],
                    }))
                  }
                >
                  <option value="streamable-http">Streamable HTTP</option>
                  <option value="sse">Legacy HTTP+SSE</option>
                  <option value="stdio">stdio (local command)</option>
                </select>
              </div>

              <label className="mcp-check">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, enabled: event.target.checked }))
                  }
                />
                Enabled
              </label>
            </div>

            {form.transport === 'stdio' ? (
              <>
                <div className="mcp-field">
                  <label htmlFor="mcp-command">Command</label>
                  <input
                    id="mcp-command"
                    value={form.command}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, command: event.target.value }))
                    }
                    placeholder="npx"
                  />
                  <span className="mcp-field-hint">
                    Executed with its arguments as a structured process — never a shell
                    string. node/npx require Node.js; uvx requires uv; docker requires a
                    running daemon. First starts may download packages.
                  </span>
                </div>

                <div className="mcp-field">
                  <label htmlFor="mcp-args">Arguments (one per line)</label>
                  <textarea
                    id="mcp-args"
                    value={form.args}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, args: event.target.value }))
                    }
                    placeholder="Arguments from the plugin’s setup guide"
                  />
                </div>

                <div className="mcp-field">
                  <label htmlFor="mcp-cwd">Working directory (optional)</label>
                  <input
                    id="mcp-cwd"
                    value={form.cwd}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, cwd: event.target.value }))
                    }
                  />
                </div>

                <div className="mcp-field">
                  <label htmlFor="mcp-env">Environment variables (JSON, secret)</label>
                  <textarea
                    id="mcp-env"
                    value={form.env}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, env: event.target.value }))
                    }
                    placeholder={'{\n  "API_KEY": "..."\n}'}
                  />
                </div>
              </>
            ) : (
              <>
                <div className="mcp-field">
                  <label htmlFor="mcp-url">URL</label>
                  <input
                    id="mcp-url"
                    value={form.url}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, url: event.target.value }))
                    }
                    placeholder="https://example.com/mcp"
                  />
                </div>

                <label className="mcp-check">
                  <input
                    type="checkbox"
                    checked={form.allowInsecureHttp}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        allowInsecureHttp: event.target.checked,
                      }))
                    }
                  />
                  Allow plain HTTP for non-local endpoints (explicit risk override)
                </label>

                <div className="mcp-field-row">
                  <div className="mcp-field">
                    <label htmlFor="mcp-auth">Authentication</label>
                    <select
                      id="mcp-auth"
                      value={form.authType}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          authType: event.target.value as FormState['authType'],
                        }))
                      }
                    >
                      <option value="none">None</option>
                      <option value="bearer">Bearer token</option>
                      <option value="headers">Custom headers</option>
                    </select>
                  </div>

                  {form.authType === 'bearer' && (
                    <div className="mcp-field">
                      <label htmlFor="mcp-bearer">Bearer token (secret)</label>
                      <input
                        id="mcp-bearer"
                        type="password"
                        value={form.bearerToken}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            bearerToken: event.target.value,
                          }))
                        }
                      />
                    </div>
                  )}
                </div>

                {form.authType === 'headers' && (
                  <div className="mcp-field">
                    <label htmlFor="mcp-headers">Headers (JSON, secret)</label>
                    <textarea
                      id="mcp-headers"
                      value={form.headers}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          headers: event.target.value,
                        }))
                      }
                      placeholder={'{\n  "X-Api-Key": "..."\n}'}
                    />
                  </div>
                )}
              </>
            )}

            <div className="mcp-field-row">
              <div className="mcp-field">
                <label htmlFor="mcp-timeout">Request timeout (seconds)</label>
                <input
                  id="mcp-timeout"
                  type="number"
                  min="1"
                  value={form.timeoutSeconds}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      timeoutSeconds: event.target.value,
                    }))
                  }
                  placeholder="60"
                />
              </div>

              <div className="mcp-field">
                <label htmlFor="mcp-connect-timeout">Connect timeout (seconds)</label>
                <input
                  id="mcp-connect-timeout"
                  type="number"
                  min="1"
                  value={form.connectTimeoutSeconds}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      connectTimeoutSeconds: event.target.value,
                    }))
                  }
                  placeholder="60"
                />
              </div>
            </div>

            <div className="mcp-modal-actions">
              <button
                type="button"
                className="mcp-button"
                disabled={busyIds.has('__form__')}
                onClick={() => { setPageError(null); setEditorTarget(null); }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="mcp-button mcp-button--primary"
                disabled={busyIds.has('__form__') || (!form.id.trim() && !form.name.trim())}
                onClick={() => void withBusy('__form__', handleSaveForm, 'Saving MCP server…').catch(() => undefined)}
              >
                {busyIds.has('__form__') ? 'Saving…' : 'Save connection'}
              </button>
            </div>
        </PluginDialog>
      )}

      {serverToDelete ? (
        <ResourceDeleteDialog
          resourceType="MCP server"
          resourceName={serverToDelete.config.name}
          description="This will remove the server configuration and its saved connection details from Mocu."
          onCancel={() => setServerToDelete(null)}
          onConfirm={async () => {
            await withBusy(
              serverToDelete.config.id,
              () => removeMcpServer(serverToDelete.config.id),
              'Removing MCP server…',
              true,
            );
            setServerToDelete(null);
          }}
        />
      ) : null}
      </section>
    );
}
