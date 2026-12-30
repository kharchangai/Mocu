import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { FileJson, FolderOpen } from 'lucide-react';
import { installMcpPlugin } from '../manager';
import { MAX_PLUGIN_CONFIG_BYTES, preparePluginImport } from '../plugin-import';
import type { McpServerSummary } from '../types';

export function PluginDialog({ titleId, busy = false, onClose, children }: {
  titleId: string;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const opener = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog ref={dialog} className="mcp-modal plugins-dialog" aria-labelledby={titleId} onCancel={(event) => {
      event.preventDefault();
      if (!busy) onClose();
    }}>
      <div className="plugins-dialog-content">{children}</div>
    </dialog>
  );
}

export function PluginImportDialog({ servers, onClose, onInstalled }: {
  servers: McpServerSummary[];
  onClose: () => void;
  onInstalled: (message: string) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState('');
  const [root, setRoot] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const preview = useMemo(() => {
    if (!source.trim()) return null;
    try {
      return { result: preparePluginImport(source, root) };
    } catch (reason) {
      return { error: reason instanceof Error ? reason.message : String(reason) };
    }
  }, [source, root]);
  const alreadyInstalled = new Set(servers.map(({ config }) => config.id));
  const newCount = preview?.result?.servers.filter((config) => !alreadyInstalled.has(config.id)).length ?? 0;

  return (
    <PluginDialog titleId="plugin-import-title" busy={busy} onClose={onClose}>
      <h2 id="plugin-import-title">Install from MCP configuration</h2>
      <p className="plugins-dialog-intro">Choose a plugin’s <code>.mcp.json</code> file or paste its MCP configuration. Installation saves the connections. You connect them separately.</p>
      <div className="plugins-file-actions">
        <input type="file" accept=".json,application/json" ref={fileInput} hidden onChange={async (event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!file) return;
          setError('');
          try {
            if (file.size > MAX_PLUGIN_CONFIG_BYTES) throw new Error('Choose an MCP configuration smaller than 256 KB.');
            setSource(await file.text());
            setRoot(undefined);
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : String(reason));
          }
        }} />
        <button type="button" className="mcp-button" disabled={busy} onClick={() => fileInput.current?.click()}>
          <FileJson size={16} aria-hidden="true" /> Choose JSON file
        </button>
        {source.trim() && <button type="button" className="mcp-button" disabled={busy} onClick={async () => {
          setError('');
          try {
            const folder = await open({ directory: true, title: 'Choose plugin folder' });
            if (typeof folder === 'string') setRoot(folder);
          } catch {
            setError('Could not open the folder picker. Use the Mocu desktop app to resolve plugin paths.');
          }
        }}><FolderOpen size={16} aria-hidden="true" /> Choose plugin folder</button>}
      </div>
      {root && <p className="plugins-dialog-intro">Plugin folder: <bdi>{root}</bdi></p>}
      <div className="mcp-field">
        <label htmlFor="plugin-import-source">MCP configuration</label>
        <textarea id="plugin-import-source" spellCheck={false} value={source} disabled={busy}
          placeholder={'{\n  "mcpServers": {\n    "my-tools": { "url": "https://example.com/mcp" }\n  }\n}'}
          onChange={(event) => { setSource(event.target.value); setError(''); }} />
      </div>
      {(error || preview?.error) && <p className="mcp-error" role="alert">{error || preview?.error}</p>}
      {preview?.result && (
        <ul className="plugins-preview" aria-label="Connections to install">
          {preview.result.servers.map((config) => (
            <li key={config.id}>
              <strong>{config.name}</strong>
              <span>{alreadyInstalled.has(config.id) ? 'Already installed' : config.transport === 'stdio' ? 'Local command' : 'Remote server'}</span>
            </li>
          ))}
        </ul>
      )}
      {preview?.result?.servers.some((config) => config.notes?.length) && (
        <details className="plugins-import-notes">
          <summary>Configuration notes</summary>
          <ul>
            {preview.result.servers.flatMap((config) => (config.notes ?? []).map((note, index) => (
              <li key={`${config.id}-${index}`}>{config.name}: {note}</li>
            )))}
          </ul>
        </details>
      )}
      <div className="mcp-modal-actions">
        <button type="button" className="mcp-button" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="mcp-button mcp-button--primary" disabled={busy || !newCount} onClick={async () => {
          setBusy(true);
          setError('');
          try {
            const { imported } = await installMcpPlugin(source, root);
            onInstalled(imported ? `Installed ${imported} ${imported === 1 ? 'connection' : 'connections'}.` : 'These connections are already installed.');
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : String(reason));
            setBusy(false);
          }
        }}>{busy ? 'Installing…' : newCount > 1 ? `Install ${newCount} connections` : 'Install connection'}</button>
      </div>
    </PluginDialog>
  );
}
