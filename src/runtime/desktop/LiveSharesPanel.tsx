import { useEffect, useState } from 'react';
import { confirm, open } from '@tauri-apps/plugin-dialog';
import type { Connection } from '../sync/connection';
import type { ShareDirection } from '../sync/live-share';
import { createLiveShare, editLiveShare, liveShares, reconnectLiveShare, removeLiveShare, resolveShareConflict, syncLiveShares, type LiveShare } from './live-shares';

const directions: Record<ShareDirection, string> = { both: 'Two-way', push: 'PC → Server', pull: 'Server → PC' };
const directionOptions = Object.entries(directions).map(([value, label]) => <option key={value} value={value}>{label}</option>);

function shareStatus(item: LiveShare, connected: boolean) {
  if (!connected) return 'Connection unavailable';
  if (item.paused) return 'Paused';
  if (item.error) return 'Sync error';
  if (item.conflicts.length) return 'Needs review';
  return item.lastSync ? 'Last sync ' + new Date(item.lastSync).toLocaleString() : 'Waiting for first sync';
}

export function LiveSharesPanel({ profile }: { profile?: Connection }) {
  const [items, setItems] = useState(liveShares);
  const [kind, setKind] = useState<LiveShare['kind']>('folder');
  const [path, setPath] = useState('');
  const [serverPath, setServerPath] = useState('');
  const [direction, setDirection] = useState<ShareDirection>('both');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const refresh = () => setItems(liveShares());
    window.addEventListener('mocu-live-shares', refresh);
    return () => window.removeEventListener('mocu-live-shares', refresh);
  }, []);
  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try { await work(); }
    catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }
  return <section className="server-section">
    <div className="server-section-heading">
      <div><h2>Live file shares</h2><p>Automatically mirror selected files or folders between this PC and the server.</p></div>
      <button className="server-action" disabled={busy || !profile} onClick={() => profile && void act(() => syncLiveShares(profile))}>Sync now</button>
    </div>
    <div className="server-panel server-share-panel">
      {items.map(item => {
        const connected = item.profileId === profile?.id && item.url === profile?.url;
        const name = item.fileName ?? item.localPath.replace(/[\\/]$/, '').split(/[\\/]/).pop();
        return <article className="server-share" key={item.id}>
          <div><strong>{name}</strong><span className="server-muted">{shareStatus(item, connected)}</span></div>
          <dl><dt>This PC</dt><dd>{item.localPath}</dd><dt>Server</dt><dd>{item.serverRoot}{item.fileName ? '/' + item.fileName : ''}</dd></dl>
          <div className="server-actions">
            <select aria-label="Sync direction" value={item.direction} onChange={event => editLiveShare(item.id, { paused: item.paused, direction: event.target.value as ShareDirection })}>{directionOptions}</select>
            <button className="server-action" onClick={() => editLiveShare(item.id, { direction: item.direction, paused: !item.paused })}>{item.paused ? 'Resume' : 'Pause'}</button>
            {profile && !connected && <button className="server-action" disabled={busy} onClick={() => void act(() => reconnectLiveShare(profile, item))}>Reconnect</button>}
            <button className="server-action" disabled={!connected || busy} onClick={() => profile && void act(async () => {
              if (await confirm('Stop sharing this path? Files already present on either device will be retained.')) await removeLiveShare(profile, item.id);
            })}>Remove</button>
          </div>
          {item.error && <p className="server-error-text">{item.error}</p>}
          {item.conflicts.map(conflict => {
            const typeConflict = conflict.local !== null && conflict.remote !== null && (conflict.local === 'directory') !== (conflict.remote === 'directory');
            const disabled = busy || !connected || item.paused || typeConflict;
            return <div className="server-review" key={conflict.path}>
              <strong>{conflict.path}</strong>
              <small>{typeConflict ? 'A file and folder occupy the same path. Rename or move one of them before syncing.' : 'Conflicting changes. Choose which version to keep.'}</small>
              <div className="server-actions">
                <button disabled={disabled} className="server-action" onClick={() => profile && void act(() => resolveShareConflict(profile, item.id, conflict.path, 'local'))}>Keep PC {conflict.local === null ? 'deletion' : 'version'}</button>
                <button disabled={disabled} className="server-action" onClick={() => profile && void act(() => resolveShareConflict(profile, item.id, conflict.path, 'remote'))}>Keep server {conflict.remote === null ? 'deletion' : 'version'}</button>
              </div>
            </div>;
          })}
        </article>;
      })}
      {!items.length && <p className="server-muted">No live shares yet.</p>}
      {profile && <form className="server-share-form" onSubmit={event => {
        event.preventDefault();
        void act(async () => {
          await createLiveShare(profile, path, kind, direction, serverPath);
          setPath('');
          setServerPath('');
          void syncLiveShares(profile);
        });
      }}>
        <label>Type<select value={kind} onChange={event => setKind(event.target.value as LiveShare['kind'])}><option value="folder">Folder</option><option value="file">File</option></select></label>
        <label>Local path<span>
          <input value={path} onChange={event => setPath(event.target.value)} placeholder="Choose a file or folder" required/>
          <button type="button" className="server-action" onClick={() => void act(async () => {
            const selected = await open({ directory: kind === 'folder', multiple: false });
            if (typeof selected === 'string') setPath(selected);
          })}>Browse</button>
        </span></label>
        <label>Server path (relative, optional)<input value={serverPath} onChange={event => setServerPath(event.target.value)} placeholder="e.g. economic/data.db"/></label>
        <label>Direction<select value={direction} onChange={event => setDirection(event.target.value as ShareDirection)}>{directionOptions}</select></label>
        <button type="submit" className="server-primary" disabled={busy || !path.trim()}>Add share</button>
      </form>}
      {error && <p role="alert" className="server-error-text">{error}</p>}
      <small className="server-muted">Changes sync while Mocu is running. Each share has a server path for agents and other processes.</small>
    </div>
  </section>;
}
