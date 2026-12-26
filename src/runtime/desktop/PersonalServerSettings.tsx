import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { readSettings } from '../../store';
import { desktopClient, disconnectDesktop, pairedConnection, redeemDesktop, remoteVoiceEnabled, setRemoteVoiceEnabled, syncRemote, syncStatus } from './remote-sync';
import { desktopWorkerConfig, pairDesktopWorker, unpairDesktopWorker } from './desktop-worker';
import { refreshServerStatus } from './server-status';

interface Address { host: string; port: number; user: string }
interface HostIdentity { key: string; algorithm: string; fingerprint: string }
interface ManagedVps { address: Address; localPort: number }
interface InstalledVps { url: string; pairingCode: string; desktopPairingCode?: string; desktopModel?: string }
interface PendingVps extends InstalledVps { expiresAt: number }
interface Grant { devices: string[]; capabilities: string[] }
interface ModelCredentials { name: string; base: string; key: string }
const pendingKey='mocu-server-pending-pairing-v1';

function readPending(managed:ManagedVps|null):PendingVps|undefined {
  try {
    const saved=JSON.parse(localStorage.getItem(pendingKey)||'null') as PendingVps|null;
    if(saved && managed && saved.url===`http://127.0.0.1:${managed.localPort}` && saved.expiresAt>Date.now() && /^[a-f0-9]{48}$/.test(saved.pairingCode)) return saved;
  } catch { /* discard invalid or expired tickets */ }
  localStorage.removeItem(pendingKey);
  return undefined;
}

async function savedModels(): Promise<ModelCredentials[]> {
  const settings = await readSettings();
  if (!settings.apiKey.trim()) throw new Error('Save your model provider API key in Models first, or install without model access.');
  const models = new Map<string, ModelCredentials>();
  for (const [name, base] of [
    [settings.llmModel, settings.gatewayBaseUrl],
    [settings.cheapModel, settings.cheapBaseUrl],
    [settings.mediumModel, settings.mediumBaseUrl],
    [settings.expensiveModel, settings.expensiveBaseUrl],
    [settings.summarizeModel, settings.gatewayBaseUrl],
    [settings.extractModel, settings.gatewayBaseUrl],
  ]) {
    if (!name || models.has(name)) continue;
    if (new URL(base).protocol !== 'https:') throw new Error('Automatic VPS model setup requires an HTTPS model provider.');
    models.set(name, { name, base, key: settings.apiKey });
  }
  return [...models.values()];
}

async function savedVision():Promise<ModelCredentials>{
  const settings=await readSettings();
  const key=settings.visionApiKey||settings.apiKey;
  const base=settings.visionBaseUrl||settings.mediumBaseUrl;
  const name=settings.visionModel||settings.mediumModel;
  if(!key||!name||new URL(base).protocol!=='https:')throw Error('Configure an HTTPS vision model in Models first.');
  return {name,base,key};
}

export function PersonalServerSettings({updateRequired=false}: {updateRequired?:boolean}) {
  const [profile, setProfile] = useState(pairedConnection);
  const [managed, setManaged] = useState<ManagedVps | null>(null);
  const [address, setAddress] = useState<Address>({ host: '', port: 22, user: 'root' });
  const [auth, setAuth] = useState<'password' | 'key'>('password');
  const [password, setPassword] = useState('');
  const [sudoPassword, setSudoPassword] = useState('');
  const [identityFile, setIdentityFile] = useState('');
  const [hostIdentity, setHostIdentity] = useState<HostIdentity>();
  const [trusted, setTrusted] = useState(false);
  const [useExtensions,setUseExtensions]=useState(false);
  const [useVision,setUseVision]=useState(false);
  const [useModels, setUseModels] = useState(false);
  const [useDesktop, setUseDesktop] = useState(false);
  const [voiceEnabled,setVoiceEnabled]=useState(remoteVoiceEnabled);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [grant, setGrant] = useState<Grant>();
  const [pending, setPending] = useState<PendingVps>();
  const [directUrl, setDirectUrl] = useState('');
  const [directCode, setDirectCode] = useState('');

  async function loadManaged() {
    const connection=await invoke<ManagedVps | null>('vps_profile');
    setManaged(connection);
    if(connection) {
      setAddress(connection.address);
      if(desktopWorkerConfig()?.url===`http://127.0.0.1:${connection.localPort}`)setUseDesktop(true);
    }
    if(pairedConnection())clearPending();
    else setPending(readPending(connection));
  }
  function rememberPending(installation:InstalledVps) {
    const saved={...installation,expiresAt:Date.now()+9*60_000};
    localStorage.setItem(pendingKey,JSON.stringify(saved));
    setPending(saved);
  }
  function clearPending() { localStorage.removeItem(pendingKey);setPending(undefined); }
  useEffect(() => {
    void loadManaged().catch(error => setMessage(String(error)));
    const changed = () => setProfile(pairedConnection());
    window.addEventListener('mocu-server-connection', changed);
    return () => window.removeEventListener('mocu-server-connection', changed);
  }, []);
  useEffect(() => {
    if (!profile) { setGrant(undefined); return; }
    let stopped = false;
    void desktopClient(profile).call<Grant>('GET', '/v1/client/me').then(value => {
      if (!stopped) { setGrant(value); setMessage('Connected to personal server.'); }
    }).catch(error => { if (!stopped) setMessage(String(error)); });
    return () => { stopped = true; };
  }, [profile?.id, profile?.url]);

  function updateAddress(value: Partial<Address>) {
    setAddress(previous => ({ ...previous, ...value }));
    setHostIdentity(undefined);
    setTrusted(false);
  }
  async function action(work: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try { await work(); }
    catch (error) { setMessage(String(error)); }
    finally { setBusy(false); }
  }
  async function pair(installation: InstalledVps) {
    try {
      const health=await desktopClient({url:installation.url,token:'',managed:true}).call<{status:string;v:number}>('GET','/health');
      if(health.status!=='ok'||health.v!==1)throw new Error('The private connection did not reach a compatible Mocu coordinator.');
      const worker = desktopWorkerConfig();
      if (installation.desktopPairingCode && !(worker?.managed && worker.url === installation.url)) {
        await pairDesktopWorker(installation.url, installation.desktopPairingCode, installation.desktopModel || '', '', [], true);
      }
      const connection = await redeemDesktop(installation.url, installation.pairingCode, true);
      setProfile(connection);
      clearPending();
      await loadManaged();
      await syncRemote();
      setMessage(syncStatus() || 'Server installed, connected and ready.');
    } catch(error) {
      if(String(error).includes('invalid_pairing')) {
        clearPending();
        throw new Error('The pairing ticket expired or was already used. Select Repair pairing to create a fresh ticket on the existing VPS.');
      }
      throw error;
    }
  }
  async function install() {
    if (!hostIdentity || !trusted) throw new Error('Verify and trust the VPS fingerprint first.');
    const models = useModels ? await savedModels() : [];
    const desktopModel = useDesktop && useModels ? (await readSettings()).expensiveModel : undefined;
    setMessage('Installing Mocu services, graphical desktop and Google Chrome, then opening the private connection. This may take several minutes.');
    try {
      const installation = await invoke<InstalledVps>('vps_install', { request: {
        address: { ...address, host: address.host.trim(), user: address.user.trim() },
        hostKey: hostIdentity.key,
        password: password || undefined,
        useKey: auth === 'key',
        sudoPassword: address.user.trim() !== 'root' ? sudoPassword : undefined,
        identityFile: auth === 'key' ? identityFile : undefined,
        models,
        vision:useVision?await savedVision():undefined,
        extensionProfile:useExtensions?await (await import('./extension-profile')).extensionProfile():undefined,
        desktopWorker: useDesktop,
        desktopModel,
      } });
      rememberPending(installation);
      await loadManaged();
      setMessage('Services are ready. Connecting this Mocu device…');
      await pair(installation);
    } finally { setPassword(''); setSudoPassword(''); }
  }

  async function repairPairing() {
    if(!managed)throw new Error('The managed server is missing.');
    const existing = desktopWorkerConfig();
    const localWorker = existing?.managed && existing.url===`http://127.0.0.1:${managed.localPort}` ? existing : undefined;
    const desktopModel = useDesktop ? localWorker?.model || (useModels ? (await readSettings()).expensiveModel : undefined) : undefined;
    setMessage('Creating a fresh pairing ticket on the existing server…');
    try {
      const installation = await invoke<InstalledVps>('vps_repair_pairing',{request:{
        password:password||undefined,useKey:auth==='key',identityFile:auth==='key'?identityFile:undefined,
        sudoPassword:managed.address.user!=='root'?sudoPassword:undefined,
        desktopWorker:useDesktop,desktopModel,existingDesktopId:useDesktop?localWorker?.id:undefined,
      }});
      if(localWorker && installation.desktopPairingCode)unpairDesktopWorker();
      rememberPending(installation);
      await pair(installation);
    } finally {setPassword('');setSudoPassword('');}
  }

  async function updateServer() {
    setMessage('Updating server software. Existing jobs and data are preserved.');
    try {
      await invoke('vps_update_server',{request:{clientId:profile?.id,vision:useVision?await savedVision():undefined,extensionProfile:useExtensions?await (await import('./extension-profile')).extensionProfile(profile?.id):undefined,password:password||undefined,useKey:auth==='key',identityFile:auth==='key'?identityFile:undefined,
        sudoPassword:managed?.address.user!=='root'?sudoPassword:undefined}});
      if(profile)await desktopClient(profile).call('GET','/v1/client/status');
      await refreshServerStatus();
      setMessage('Server software updated. Live worker status is available.');
    } finally {setPassword('');setSudoPassword('');}
  }

  const sshCredentials=<>
    <div className="settings-field"><label className="settings-label" htmlFor="vps-auth">Authentication</label><select id="vps-auth" className="settings-input" value={auth} onChange={event => { setAuth(event.target.value as typeof auth); setPassword(''); }} disabled={busy}><option value="password">SSH password</option><option value="key">SSH key or agent</option></select></div>
    {auth === 'password' ? <div className="settings-field"><label className="settings-label" htmlFor="vps-password">SSH password</label><input id="vps-password" className="settings-input" type="password" autoComplete="off" value={password} onChange={event => setPassword(event.target.value)} disabled={busy}/></div> : <div className="settings-field"><label className="settings-label" htmlFor="vps-key">Private key file (optional if an SSH agent or default key is available)</label><input id="vps-key" className="settings-input" value={identityFile} onChange={event => setIdentityFile(event.target.value)} disabled={busy}/><button type="button" className="settings-button-secondary" disabled={busy} onClick={() => void action(async () => { const selected = await open({ multiple: false, directory: false }); if (typeof selected === 'string') setIdentityFile(selected); })}>Browse</button></div>}
    {auth === 'key' && <div className="settings-field"><label className="settings-label" htmlFor="key-passphrase">Key passphrase (if encrypted)</label><input id="key-passphrase" className="settings-input" type="password" autoComplete="off" value={password} onChange={event=>setPassword(event.target.value)} disabled={busy}/></div>}
    {(managed?.address.user??address.user.trim()) !== 'root' && <div className="settings-field"><label className="settings-label" htmlFor="sudo-password">Sudo password (leave empty for passwordless sudo)</label><input id="sudo-password" className="settings-input" type="password" autoComplete="off" value={sudoPassword} onChange={event=>setSudoPassword(event.target.value)} disabled={busy}/></div>}
  </>;

  const visionOption=<><label className="settings-label"><input type="checkbox" checked={useVision} onChange={event=>setUseVision(event.target.checked)} disabled={busy}/> Preload my saved vision model (optional)</label><p className="settings-card-description">Copies the vision model credentials to the VPS in advance. Selecting a server task with screen vision also prepares this provider when needed. Screenshots are sent to the selected provider only when the tool is called.</p></>;
  const extensionOption=<label className="settings-label"><input type="checkbox" checked={useExtensions} onChange={event=>setUseExtensions(event.target.checked)} disabled={busy}/> Preload bundled extensions (optional)</label>;
  return <section className="settings-section">
    <h5 className="settings-section-label" data-settings-section="server" tabIndex={-1}>Personal Server</h5>
    <div className="settings-card">
      <div className="settings-card-header">
        <h4 className="settings-card-title">{profile ? 'Connection management' : 'Set up a Linux VPS'}</h4>
        <p className="settings-card-description">Run supported Build workflows and text requests on your server, even when your PC is off. Mocu installs the services, Google Chrome and lightweight graphical desktop, and manages the private SSH connection.</p>
        <p className="settings-card-description">When you select a server task, Mocu prepares its missing compatible tools, models and extensions, including custom extensions. It transfers the required code and saved provider settings, installs declared dependencies and reuses installed versions. Only connect a server you trust with this data and executable code.</p>
      </div>
      {profile ? <>
        <p>{managed ? `${managed.address.user}@${managed.address.host}:${managed.address.port}` : profile.url}</p>
        {grant&&<p className="settings-card-description">{grant.devices.length} permitted devices · {grant.capabilities.length} permitted capabilities</p>}
        <div className="settings-update-actions">
          <button type="button" className="settings-button-secondary" disabled={busy} onClick={() => void action(async () => {
            setGrant(await desktopClient(profile).call<Grant>('GET', '/v1/client/me'));
            await syncRemote();
            await refreshServerStatus();
            setMessage(syncStatus() || 'Connected and synchronized.');
          })}>Check connection and sync</button>
          <button type="button" className="settings-button-secondary" disabled={busy} onClick={() => void action(async () => {
            if (desktopWorkerConfig()?.managed) unpairDesktopWorker();
            clearPending();await disconnectDesktop(); setProfile(undefined); setGrant(undefined); await loadManaged();
            setMessage('Disconnected from this app. Server services and accepted work continue running.');
          })}>Disconnect</button>
        </div>
        <label className="settings-label"><input type="checkbox" checked={voiceEnabled} onChange={event=>{setVoiceEnabled(event.target.checked);setRemoteVoiceEnabled(event.target.checked);}}/> Use server for voice response text</label>
        <p className="settings-card-description">Microphone input and audio playback stay on this PC.</p>
        {managed&&<details open={updateRequired||undefined}>
          <summary>{updateRequired?'Update server to enable live monitoring':'Update server software'}</summary>
          <p className="settings-card-description">Sign in to update the existing VPS from the bundled server software. The update restarts the server services and preserves registrations and data. Wait for running jobs to finish first.</p>
          {sshCredentials}
          {extensionOption}
          {visionOption}
          <button type="button" className="settings-button-primary" disabled={busy||(auth==='password'&&!password)} onClick={()=>void action(updateServer)}>Update server</button>
        </details>}
        {updateRequired&&!managed&&<p className="settings-card-description">The connected HTTPS coordinator needs the current Mocu server software before live monitoring is available.</p>}
      </> : managed ? <>
        <p>Mocu created a private connection to {managed.address.host}, but pairing is incomplete.</p>
        <div className="settings-update-actions">
          {pending && <button type="button" className="settings-button-primary" disabled={busy} onClick={() => void action(() => pair(pending))}>Retry pairing</button>}
          <button type="button" className="settings-button-secondary" disabled={busy} onClick={() => void action(async () => {
            if (desktopWorkerConfig()?.managed) unpairDesktopWorker();
            await invoke('vps_disconnect'); clearPending(); await loadManaged(); setTrusted(false); setHostIdentity(undefined);
          })}>Reset connection setup</button>
        </div>
        <details open={!pending}>
          <summary>Repair pairing on the existing VPS</summary>
          <p className="settings-card-description">If the pairing ticket expired or was already used, sign in again to issue fresh tickets. Existing server services and data are preserved.</p>
          {sshCredentials}
          <label className="settings-label"><input type="checkbox" checked={useDesktop} onChange={event=>setUseDesktop(event.target.checked)} disabled={busy}/> Also pair this PC as a worker</label>
          {useDesktop&&<label className="settings-label"><input type="checkbox" checked={useModels} onChange={event=>setUseModels(event.target.checked)} disabled={busy}/> Enable the saved desktop text model</label>}
          <button type="button" className="settings-button-primary" disabled={busy||(auth==='password'&&!password)} onClick={()=>void action(repairPairing)}>Repair pairing</button>
        </details>
      </> : <>
        <p className="settings-card-description">Use an Ubuntu or Debian VPS with SSH access as root or a sudo-enabled user. SSH forwarding must be enabled. Mocu uses Windows' OpenSSH client in the background.</p>
        <div className="settings-field"><label className="settings-label" htmlFor="vps-host">VPS IP or hostname</label><input id="vps-host" className="settings-input" value={address.host} onChange={event => updateAddress({ host: event.target.value })} placeholder="server.example.com" disabled={busy}/></div>
        <div className="settings-field"><label className="settings-label" htmlFor="vps-port">SSH port</label><input id="vps-port" className="settings-input" type="number" min="1" max="65535" value={address.port} onChange={event => updateAddress({ port: Number(event.target.value) })} disabled={busy}/></div>
        <div className="settings-field"><label className="settings-label" htmlFor="vps-user">SSH username</label><input id="vps-user" className="settings-input" value={address.user} onChange={event => updateAddress({ user: event.target.value })} disabled={busy}/></div>
        {sshCredentials}
        <label className="settings-label"><input type="checkbox" checked={useModels} onChange={event => setUseModels(event.target.checked)} disabled={busy}/> Preload my saved AI models (optional)</label>
        {visionOption}
        {extensionOption}
        {useModels && <p className="settings-card-description">Your saved provider API key and text model names will be copied over SSH to protected server configuration. The VPS administrator can access them.</p>}
        <label className="settings-label"><input type="checkbox" checked={useDesktop} onChange={event => setUseDesktop(event.target.checked)} disabled={busy}/> Also use this PC as a worker while Mocu is open</label>
        {useDesktop && <p className="settings-card-description">This permits data execution and, if enabled above, the saved primary text model on both devices. Desktop tools require their own grants.</p>}
        {hostIdentity ? <div className="settings-field">
          <p>SSH host fingerprint ({hostIdentity.algorithm})</p><code style={{ overflowWrap: 'anywhere' }}>{hostIdentity.fingerprint}</code>
          <label><input type="checkbox" disabled={busy} checked={trusted} onChange={event => setTrusted(event.target.checked)}/> Trust this host key for this VPS.</label>
          <p className="settings-card-description">Compare the fingerprint with your VPS provider or administrator when available.</p>
          <button type="button" className="settings-button-primary" disabled={busy || !trusted || (auth === 'password' && !password)} onClick={() => void action(install)}>Install and connect</button>
        </div> : <button type="button" className="settings-button-primary" disabled={busy || !address.host.trim() || !address.user.trim() || !(address.port > 0 && address.port <= 65535)} onClick={() => void action(async () => {
          setMessage('Checking SSH host identity…');
          setHostIdentity(await invoke<HostIdentity>('vps_probe', { address: { ...address, host: address.host.trim(), user: address.user.trim() } }));
          setMessage('Verify the fingerprint before connecting.');
        })}>Check VPS</button>}
        <details>
          <summary>Connect an existing HTTPS server</summary>
          <div className="settings-field"><label className="settings-label" htmlFor="server-url">Server URL</label><input id="server-url" className="settings-input" type="url" value={directUrl} onChange={event => setDirectUrl(event.target.value)} placeholder="https://mocu.example.com" disabled={busy}/></div>
          <div className="settings-field"><label className="settings-label" htmlFor="server-code">One-time pairing code</label><input id="server-code" className="settings-input" type="password" value={directCode} onChange={event => setDirectCode(event.target.value)} disabled={busy}/></div>
          <button type="button" className="settings-button-secondary" disabled={busy || !directUrl || !directCode} onClick={() => void action(async () => {
            setProfile(await redeemDesktop(directUrl.trim(), directCode.trim())); setDirectCode(''); await syncRemote(); setMessage(syncStatus() || 'Connected.');
          })}>Connect existing server</button>
        </details>
      </>}
      {busy && <progress aria-label="Server operation in progress"/>}
      {message && <p className="settings-update-status" role="status" aria-live="polite">{message}</p>}
    </div>
  </section>;
}
