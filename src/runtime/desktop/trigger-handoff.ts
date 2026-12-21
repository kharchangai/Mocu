import { rules,save,db } from '../../triggers/store';
import { matches,type Rule,type Signal } from '../../triggers/types';
import { subscribeEvents } from '../../triggers/events';
import type { RemoteRule } from '../contracts/triggers';
import type { Connection } from '../sync/connection';
import type { RunRequest } from '../contracts/execution';
import { desktopClient,pairedConnection } from './remote-sync';

type Mapping={id:string;profileId:string;url:string;local:Rule;remote:RemoteRule;state:'pending'|'frozen'|'server'|'returning'};
type Pending={profileId:string;url:string;ruleId:string;signal:Signal};
const key='mocu-server-rule-handoffs-v1',outboxKey='mocu-server-signal-outbox-v1';
const read=<T>(key:string,fallback:T):T=>{try{return JSON.parse(localStorage.getItem(key)??'null')??fallback;}catch{return fallback;}};
export function ruleHandoffs(){return read<Mapping[]>(key,[]);}
const store=(item:Mapping)=>localStorage.setItem(key,JSON.stringify([...ruleHandoffs().filter(entry=>entry.id!==item.id||entry.profileId!==item.profileId),item]));
export async function beginRuleHandoff(profile:Connection,rule:Rule,request:RunRequest,conditionModel?:string){
  if(rule.mode!=='active'||rule.action!=='system')throw new Error('Choose an active Build trigger');
  const existing=ruleHandoffs().find(mapping=>mapping.id===rule.id&&mapping.profileId===profile.id);
  if(existing)throw new Error('Rule already has a handoff');
  const remote={id:rule.id,rule:{...rule,path:'rule-'+rule.id,folder:rule.source.startsWith('file.')?'rule-'+rule.id:rule.folder},request,conditionModel};
  store({id:rule.id,profileId:profile.id,url:profile.url,local:rule,remote,state:'pending'});
}
export async function returnRuleHandoff(profile:Connection,id:string){
  const mapping=ruleHandoffs().find(item=>item.id===id&&item.profileId===profile.id&&item.url===profile.url);
  if(!mapping)throw new Error('Rule belongs to another connection');
  store({...mapping,state:'returning'});
}
export function startRuleForwarding(){
  return subscribeEvents(async event=>{
    const profile=pairedConnection();
    if(!profile)return;
    const pending=read<Pending[]>(outboxKey,[]);
    for(const mapping of ruleHandoffs().filter(item=>item.profileId===profile.id&&item.url===profile.url&&['frozen','server'].includes(item.state))){
      if(!matches(mapping.local,event))continue;
      if(pending.length>=1000)throw new Error('Server signal outbox full');
      const path='rule-'+mapping.id;
      const signal={...event,id:mapping.id+'/'+event.id,path,origin:event.type.startsWith('file.')?path:event.origin};
      if(!pending.some(item=>item.signal.id===signal.id))pending.push({profileId:profile.id,url:profile.url,ruleId:mapping.id,signal});
    }
    localStorage.setItem(outboxKey,JSON.stringify(pending));
  });
}
export async function syncRuleHandoffs(profile:Connection){
  const client=desktopClient(profile);
  for(let mapping of ruleHandoffs().filter(item=>item.profileId===profile.id&&item.url===profile.url)){
    if(mapping.state==='pending'){
      const current=(await rules()).find(rule=>rule.id===mapping.id);
      if(!current)throw new Error('Local rule missing');
      if(current.mode==='active'){
        if(current.updated!==mapping.local.updated)throw new Error('Local rule changed before handoff');
        await save({...current,mode:'paused'});
      }else if(current.mode!=='paused')throw new Error('Local rule cannot be transferred');
      mapping={...mapping,state:'frozen'};store(mapping);
    }
    if(mapping.state==='frozen'){
      const running=await (await db()).select<unknown[]>("SELECT id FROM runs WHERE rid=? AND status='running' LIMIT 1",[mapping.id]);
      if(running.length)continue;
      await client.call('PUT','/v1/client/rules',mapping.remote);
      mapping={...mapping,state:'server'};store(mapping);
    }
    if(mapping.state==='returning'){
      // Idempotently create/disable the pending rule even if its first acknowledgement was lost.
      const registered=await client.call<{id:string}[]>('GET','/v1/client/rules');
      if(!registered.some(rule=>rule.id===mapping.id))await client.call('PUT','/v1/client/rules',mapping.remote);
      await client.call('POST','/v1/client/rules/disable',{id:mapping.id});
      const current=(await rules()).find(rule=>rule.id===mapping.id);
      if(current?.mode==='paused')await save({...current,mode:'active'});
      localStorage.setItem(key,JSON.stringify(ruleHandoffs().filter(item=>item.id!==mapping.id||item.profileId!==profile.id)));
      localStorage.setItem(outboxKey,JSON.stringify(read<Pending[]>(outboxKey,[]).filter(item=>item.ruleId!==mapping.id||item.profileId!==profile.id)));
      continue;
    }
  }
  for(const pending of read<Pending[]>(outboxKey,[]).filter(item=>item.profileId===profile.id&&item.url===profile.url)){
    if(!ruleHandoffs().some(mapping=>mapping.id===pending.ruleId&&mapping.profileId===profile.id&&mapping.state==='server'))continue;
    await client.call('POST','/v1/client/signals',pending.signal);
    localStorage.setItem(outboxKey,JSON.stringify(read<Pending[]>(outboxKey,[]).filter(item=>item.signal.id!==pending.signal.id||item.profileId!==profile.id)));
  }
}
