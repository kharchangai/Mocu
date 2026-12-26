import { useSyncExternalStore } from 'react';
import type { ServerStatus } from '../contracts/server-status';
import type { Connection } from '../sync/connection';
import { desktopClient, pairedConnection,syncRemote } from './remote-sync';

export type LiveServerState = {
  profile?: Connection;
  connection: 'disconnected' | 'connecting' | 'connected' | 'unreachable' | 'update-required';
  status?: ServerStatus;
  legacyDevices?: string[];
  lastUpdated?: number;
  error?: string;
};

let state: LiveServerState = {connection:'disconnected'};
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let inFlight: Promise<void> | undefined;
let activeKey = '';
const keyOf = (profile?: Connection) => profile ? `${profile.url}\n${profile.id}\n${profile.token}` : '';

function publish(next: LiveServerState) {
  state = next;
  listeners.forEach(listener => listener());
}

export function refreshServerStatus(): Promise<void> {
  const profile = pairedConnection();
  const key = keyOf(profile);
  if (key !== activeKey) {
    activeKey = key;
    inFlight = undefined;
    publish(profile ? {profile,connection:'connecting'} : {connection:'disconnected'});
  }
  if (!profile) return Promise.resolve();
  if (inFlight) return inFlight;
  const request = (async () => {
    try {
      const client = desktopClient(profile);
      let status: ServerStatus;
      try {
        status = await client.call<ServerStatus>('GET','/v1/client/status');
      } catch (error) {
        // Older coordinators return forbidden for a route they do not recognize.
        if (!/forbidden|HTTP 404/.test(String(error))) throw error;
        const grant = await client.call<{devices:string[]}>('GET','/v1/client/me');
        if (key === activeKey) publish({profile,connection:'update-required',legacyDevices:grant.devices,lastUpdated:Date.now()});
        return;
      }
      if (status.version !== 1 || !Array.isArray(status.workers) || !Array.isArray(status.runs)) throw new Error('Unsupported server status response.');
      if (key === activeKey) publish({profile,connection:'connected',status,lastUpdated:Date.now()});
    } catch (error) {
      if (key === activeKey) publish({...state,profile,connection:'unreachable',error:String(error)});
    }
  })();
  inFlight = request;
  void request.finally(() => { if (inFlight === request) inFlight = undefined; });
  return request;
}

export async function cancelServerRun(profile:Connection,runId:string){
  if(keyOf(pairedConnection())!==keyOf(profile))throw new Error('The personal server connection changed.');
  await desktopClient(profile).call('POST',`/v1/client/runs/${encodeURIComponent(runId)}/cancel`);
  await refreshServerStatus();
  void syncRemote().catch(()=>{});
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    window.addEventListener('mocu-server-connection', refreshServerStatus);
    void refreshServerStatus();
    timer = setInterval(() => void refreshServerStatus(), 3000);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.removeEventListener('mocu-server-connection', refreshServerStatus);
      clearInterval(timer);
    }
  };
}

export function useServerStatus() {
  return useSyncExternalStore(subscribe, () => state, () => state);
}
