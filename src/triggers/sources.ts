import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { event, emitEvent } from './events';
import { configure, enqueue, log, rules, setting } from './store';
import type { AgentToolActivity } from '../chat/services/toolActivity';
import type { Rule } from './types';

type Snapshot=Record<string,string>;
export function differences(before:Snapshot,after:Snapshot){
  return [...new Set([...Object.keys(before),...Object.keys(after)])].flatMap(file=>
    before[file]===after[file]?[]:[{file,type:!(file in before)?'file.created' as const:!(file in after)?'file.deleted' as const:'file.modified' as const}]);
}
export function sources(){
  let disposed=false,scanning=false;
  const failures=new Set<string>();
  async function scan(){
    if(scanning||disposed)return;
    scanning=true;
    try{
      const watchers=(await rules()).filter(r=>r.folder&&r.source.startsWith('file.')&&['active','shadow'].includes(r.mode));
      const folders=new Map<string,Rule[]>();
      for(const rule of watchers)folders.set(rule.folder,[...(folders.get(rule.folder)??[]),rule]);
      for(const [folder,items] of folders){
        if(disposed)return;
        try{
          const key='folder:'+folder;
          const before=await setting<Snapshot|null>(key,null);
          const after=await invoke<Snapshot>('trigger_files',{folder});
          if(disposed)return;
          const changes=before?differences(before,after):[];
          for(const change of changes){
            if(!items.some(r=>r.source===change.type))continue;
            await enqueue(event(change.type,change.file,{origin:folder,data:{path:change.file,folder,type:change.type}}));
          }
          if(!before||changes.length)await configure(key,after);
          failures.delete(folder);
        }catch(error){
          if(!failures.has(folder))for(const r of items)await log(r.id,event(r.source,folder),'error',String(error));
          failures.add(folder);
        }
      }
    }finally{scanning=false}
  }
  const timer=setInterval(()=>void scan().catch(console.error),4000);
  void scan().catch(console.error);
  const hooks=listen<unknown>('mocu-webhook',({payload})=>{
    if(!disposed)emitEvent('webhook.received',JSON.stringify(payload),{data:payload,origin:'localhost'});
  }).catch(console.error);
  const listener=listen<{extensionId:string;message:{method?:string;params?:{name?:string;data?:unknown}}}>('extension://message',({payload})=>{
    if(disposed||payload.message?.method!=='mocu.event')return;
    const {name,data}=payload.message.params??{};
    if(typeof name==='string' && name.trim())emitEvent('extension.event',name+' '+JSON.stringify(data??null),{origin:payload.extensionId,data:{name,data}});
  }).catch(console.error);
  const tool=(raw:Event)=>{
    const a=(raw as CustomEvent<AgentToolActivity>).detail;
    if(!a?.chatId || a.status!=='done'||(a.kind&&a.kind!=='tool')||a.tool==='trigger_manager')return;
    const path=projectChats.get(a.chatId);
    if(path)emitEvent('tool.completed',a.result??'',{chat:a.chatId,path,origin:a.tool,id:'tool:'+a.chatId+':'+a.id});
  };
  window.addEventListener('mocu_tool_activity',tool);
  return ()=>{disposed=true;clearInterval(timer);window.removeEventListener('mocu_tool_activity',tool);void listener.then(fn=>fn?.());void hooks.then(fn=>fn?.())};
}
export const projectChats=new Map<string,string>();
