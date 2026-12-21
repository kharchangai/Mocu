import type { RunRequest } from '../contracts/execution';
import type { Connection } from '../sync/connection';
import type { LiveServerState } from './server-status';
import { desktopWorkerConfig } from './desktop-worker';

export function taskPlacement(profile:Connection,live:LiveServerState,backup=false):RunRequest['placement']{
  if(!backup)return {mode:'server_only',strategy:'once'};
  if(live.connection!=='connected'||live.profile?.token!==profile.token)throw new Error('Connect your server before starting a protected task.');
  if(!live.status?.liveRuns)throw new Error('Update the server to enable live checkpoints.');
  if(live.status.recoveryHold)throw new Error('Server recovery is paused.');
  const local=desktopWorkerConfig();
  const workers=live.status.workers;
  if(!local||local.url!==profile.url||!workers.some(w=>w.kind==='desktop'&&w.id===local.id&&!['unregistered','revoked'].includes(w.state)))
    throw new Error('Pair this PC as a worker in Server to enable backup.');
  const servers=workers.filter(w=>w.kind==='server'&&!['unregistered','revoked'].includes(w.state));
  if(!servers.length)throw new Error('No approved server worker.');
  return {mode:'auto',strategy:'once',prefer:'desktop',allowedDevices:[local.id,...servers.map(w=>w.id)]};
}
