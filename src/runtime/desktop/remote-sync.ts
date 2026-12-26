import { initializeOutbox, pendingOutbox, enqueueOutbox, removeOutbox } from './remote-outbox';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { invoke } from '@tauri-apps/api/core';
import { Client, ServerResponseError } from '../contracts/client';
import { connectionSchema, sendOutbox, receiveInbox, type Connection, type OutboxEntry, type ScopedRun } from '../sync/connection';
import { readBuildRuns, saveBuildRun } from '../../build/run-history';

const voiceKey='mocu-server-voice-enabled-v1';
export function remoteVoiceEnabled(){return localStorage.getItem(voiceKey)==='true'&&!!pairedConnection();}
export function setRemoteVoiceEnabled(enabled:boolean){localStorage.setItem(voiceKey,String(enabled));}
const profileKey='mocu-server-paired-profile-v1';
const resultKey='mocu-server-inbox-v1';
const routesKey='mocu-server-routes-v1';
type RemoteRoute=NonNullable<OutboxEntry['target']>&{submissionId?:string;connectionId?:string;url?:string};
const read=<T>(key:string,fallback:T):T=>{
  try{return JSON.parse(localStorage.getItem(key)??'null')??fallback;}catch{return fallback;}
};
export function pairedConnection():Connection|undefined{
  const result=connectionSchema.safeParse(read(profileKey,null));
  return result.success?result.data:undefined;
}
export function desktopClient(profile:Pick<Connection,'url'|'token'|'managed'>){
  return new Client(profile.url,profile.token,async (request,init)=>{
    if(profile.managed){
      init?.signal?.throwIfAborted();
      const target=new URL(String(request));
      if(target.origin!==new URL(profile.url).origin)throw new Error('Invalid personal server request');
      const result=await invoke<{status:number;contentType:string;body:string}>('vps_http',{request:{
        url:profile.url,path:target.pathname+target.search,method:init?.method??'GET',token:profile.token,body:init?.body,
      }});
      init?.signal?.throwIfAborted();
      return new Response([101,103,204,205,304].includes(result.status)?null:result.body,{status:result.status,headers:{'Content-Type':result.contentType}});
    }
    return tauriFetch(request,{...init,maxRedirections:0});
  });
}
export async function redeemDesktop(url:string,code:string,managed=false){
  const ticket=await desktopClient({url,token:'',managed}).call<{id:string;scope:string;token:string;role:string}>('POST','/v1/pairings/redeem',{code});
  if(ticket.role!=='client')throw new Error('Client pairing code required');
  const profile=connectionSchema.parse({url,id:ticket.id,scope:ticket.scope,token:ticket.token,managed});
  // Redemption already registered this device. Persist before another network
  // request so a temporary disconnect cannot lose a one-time credential.
  localStorage.setItem(profileKey,JSON.stringify(profile));
  window.dispatchEvent(new Event('mocu-server-connection'));
  return profile;
}
export async function disconnectDesktop(){
  const profile=pairedConnection();
  if(profile?.managed)await invoke('vps_disconnect');
  localStorage.removeItem(profileKey);
  window.dispatchEvent(new Event('mocu-server-connection'));
}
export const enqueueRemote = enqueueOutbox;
export const pendingRemote = pendingOutbox;
export function receivedRemote(){return read<ScopedRun[]>(resultKey,[]);}
export function submittedRemoteRun(submissionId:string){
  return Object.entries(read<Record<string,RemoteRoute>>(routesKey,{})).find(([,route])=>route.submissionId===submissionId)?.[0];
}
export function remoteRunChat(runId:string,profile:Connection){
  const route=read<Record<string,RemoteRoute>>(routesKey,{})[runId];
  return route?.connectionId===profile.id&&route.url===profile.url?route.chatId:undefined;
}
export function latestRemoteChatSubmission(chatId:string,profile:Connection){
  const pendingEntries=pendingRemote().filter(item=>item.connectionId===profile.id&&item.url===profile.url&&item.target?.chatId===chatId);
  const pending=pendingEntries[pendingEntries.length-1];
  if(pending)return {id:pending.id,chatId};
  const submitted=Object.values(read<Record<string,RemoteRoute>>(routesKey,{})).reverse().find(route=>route.chatId===chatId&&route.connectionId===profile.id&&route.url===profile.url&&route.submissionId);
  return submitted?.submissionId?{id:submitted.submissionId,chatId}:undefined;
}
let active: Promise<void> | undefined;
let lastError='';
type DeliveryFailure = { message: string; attempts: number; retryAt: number; blocked: boolean };
const deliveryFailures = new Map<string, DeliveryFailure>();
export function deliveryFailure(id: string) { return deliveryFailures.get(id); }
export function syncStatus(){
  const profile=pairedConnection();
  return pendingRemote().filter(item=>item.connectionId===profile?.id&&item.url===profile?.url).map(item=>deliveryFailures.get(item.id)?.message).find(Boolean) || lastError;
}
export function syncRemote(force = false): Promise<void> {
  if (active) return force ? active.then(() => syncRemote(true)) : active;
  const task = syncRemoteCycle(force);
  active = task;
  void task.finally(() => { if (active === task) active = undefined; });
  return task;
}
async function syncRemoteCycle(force: boolean){
  const profile=pairedConnection();
  if(!profile)return;
  let cycleError='';
  try{
    const client=desktopClient(profile);
    await initializeOutbox();
    for(const entry of pendingRemote().filter(item=>item.connectionId===profile.id&&item.url===profile.url)){
      if(pairedConnection()?.token!==profile.token)break;
      const previous = deliveryFailures.get(entry.id);
      if (!force && previous && (previous.blocked || previous.retryAt > Date.now())) continue;
      try {
        const run: ScopedRun = await sendOutbox(client,entry);
        if(entry.target){
          const routes=read<Record<string,RemoteRoute>>(routesKey,{});
          routes[run.id]={...entry.target,submissionId:entry.id,connectionId:profile.id,url:profile.url};
          localStorage.setItem(routesKey,JSON.stringify(routes));
        }
        await removeOutbox(entry.id);
        deliveryFailures.delete(entry.id);
      } catch (error) {
        const attempts = (previous?.attempts ?? 0) + 1;
        const blocked = error instanceof ServerResponseError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
        deliveryFailures.set(entry.id, { message: String(error), attempts, blocked, retryAt: Date.now() + Math.min(300_000, 10_000 * 2 ** Math.min(attempts - 1, 5)) });
      }
    }
    const {syncSchedules}=await import('./schedule-handoff');
    try{await syncSchedules(profile);}catch(error){cycleError=String(error);}
    try{const {syncSelectedProjects}=await import('./project-sync');await syncSelectedProjects(profile);}catch(error){cycleError=String(error);}
    try{const {syncRuleHandoffs}=await import('./trigger-handoff');await syncRuleHandoffs(profile);}catch(error){cycleError=String(error);}
    await receiveInbox(client,async run=>{
      if(pairedConnection()?.token!==profile.token)return false;
      const runs=receivedRemote();
      if(!runs.some(item=>item.id===run.id)){
        if(runs.length>=200) return false;
        const target=read<Record<string,RemoteRoute>>(routesKey,{})[run.id];
        localStorage.setItem(resultKey,JSON.stringify([...runs,{...run,target}]));
      }
      const trace=run.result?.trace;
      if(trace?.id===run.id&&!readBuildRuns(trace.graph.id).some(item=>item.id===trace.id))saveBuildRun(trace);
      return receivedRemote().some(item=>item.id===run.id);
    });
  }catch(error){cycleError=error instanceof Error?error.message:String(error);}
  finally{lastError=cycleError;}
}
export function startRemoteSync(){
  void initializeOutbox().then(()=>syncRemote()).catch(error=>{lastError=String(error);});
  const timer=setInterval(()=>void syncRemote(),5000);
  const syncShares=()=>{const profile=pairedConnection();if(profile)void import('./live-shares').then(({syncLiveShares})=>syncLiveShares(profile)).catch(()=>{});};
  syncShares();const shareTimer=setInterval(syncShares,5000);
  let stopForwarding:(()=>void)|undefined,closed=false;
  void import('./trigger-handoff').then(module=>{if(!closed)stopForwarding=module.startRuleForwarding();});
  return ()=>{closed=true;clearInterval(timer);clearInterval(shareTimer);stopForwarding?.();};
}
