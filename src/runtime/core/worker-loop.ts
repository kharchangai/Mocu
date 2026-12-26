import { encodeBase64 } from '../sync/project';
import { Client,ServerResponseError } from '../contracts/client';
import type { System } from './graph';
import type { BuildRunStep } from './graph-trace';
import type { ModelHost,ToolHost } from './portable-execution-types';
import { executeRelease } from './portable-execution';


export type Progress={nodeId:string;position:number;kind:'model'|'tool'|'read';value:unknown};
export function agentJournal(progress:Progress[],save:(entry:Omit<Progress,'kind'>&{kind:Progress['kind']|'begin'})=>Promise<void>){
  const positions=new Map<string,number>();
  const saved=new Map(progress.map(entry=>[`${entry.nodeId}:${entry.position}`,entry]));
  return async <T>(nodeId:string,kind:Progress['kind'],execute:()=>Promise<T>):Promise<T>=>{
    const position=positions.get(nodeId)??0;
    positions.set(nodeId,position+1);
    const previous=saved.get(`${nodeId}:${position}`);
    if(previous){
      if(previous.kind!==kind&&!(previous.kind==='tool'&&kind==='read'))throw new Error('Agent checkpoint mismatch');
      return previous.value as T;
    }
    if(kind==='tool')await save({nodeId,position,kind:'begin',value:null});
    const value=await execute();
    await save({nodeId,position,kind,value:value??null});
    return value;
  };
}

type Claim = {progress?:Progress[];approval?:'effectful'|'none';id:string;epoch:number;leaseMs:number;graph:unknown;input:unknown;workspaceInput?:unknown;workspaceManifest?:{path:string;encoding:'utf8'|'base64';hash:string;size:number}[];dependencies:Record<string,System>;checkpoints:{nodeId:string;payload:{step:BuildRunStep;hasValue:boolean;value:unknown}}[]};

function wait(ms:number,signal:AbortSignal){
  return new Promise<void>(resolve=>{
    const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve();};
    const timer=setTimeout(done,ms);
    signal.addEventListener('abort',done,{once:true});
    if(signal.aborted)done();
  });
}
export async function runWorkerLoop(client:Client,stop:AbortSignal,capabilities:string[]|(()=>Promise<string[]>),model?:ModelHost,tools?:ToolHost,lifecycle?:{begin:(id:string)=>void;renew:()=>Promise<void>;end:(completed:boolean)=>Promise<void>}){
  while (!stop.aborted) {
    try {
      await client.call('POST','/v1/workers/heartbeat',{capabilities:typeof capabilities==='function'?await capabilities():capabilities},stop);
      const claimStarted=Date.now();
      const job = await client.call<Claim|null>('POST','/v1/leases/claim',undefined,stop);
      if (job) {
        const abort = new AbortController();
        const signal = AbortSignal.any([abort.signal,stop]);
        let deadline = claimStarted+job.leaseMs-5000;
        if (Date.now()>=deadline) continue;
        let completed=false;
        lifecycle?.begin(job.id+':'+job.epoch);
        let renewing=false;
        let nextRenew=Date.now()+3000;
        const renew = setInterval(async () => {
          if(renewing||signal.aborted||Date.now()<nextRenew)return;
          renewing=true;
          try {
            const start = Date.now();
            await client.call('POST','/v1/leases/renew',{id:job.id,epoch:job.epoch},AbortSignal.any([signal,AbortSignal.timeout(5000)]));
            deadline = Math.max(deadline,start+job.leaseMs-5000);
            nextRenew=Date.now()+3000;
            await lifecycle?.renew().catch(()=>{});
          } catch(error) {
            if(error instanceof ServerResponseError&&error.status>=400&&error.status<500&&error.status!==429)abort.abort();
            nextRenew=Date.now()+1000;
          }finally{renewing=false;}
        },1000);
        const guard = setInterval(()=>{if (Date.now()>=deadline) abort.abort();},500);
        try {
          const saveProgress=async(path:string,body:unknown)=>{
            for(let attempt=0;;attempt++){
              try{return await client.call('POST',path,body,AbortSignal.any([signal,AbortSignal.timeout(5000)]));}
              catch(error){
                signal.throwIfAborted();
                if(attempt>=2||Date.now()+1000>=deadline||error instanceof ServerResponseError&&error.status>=400&&error.status<500&&error.status!==429)throw error;
                await wait(1000,signal);
              }
            }
          };
          const scopedHost:ToolHost={capabilities:tools?.capabilities??[],async invoke(kind,ref,command,input,toolSignal,nodePath){
            if(kind==='tool'&&ref==='schedule_action'&&command==='schedule_action')return client.call('POST','/v1/workers/schedules',{id:job.id,epoch:job.epoch,nodeId:nodePath,input},toolSignal);
            if(kind==='tool'&&ref==='execution_policy'&&command==='explain')return client.call('POST','/v1/workers/policy',{id:job.id,epoch:job.epoch},toolSignal);
            if(!tools)throw new Error('Tool host unavailable');
            return tools.invoke(kind,ref,command,input,toolSignal,nodePath);
          }};
          let result: unknown = null;
          let error: string | undefined;
          try {
            let workspaceInput=job.workspaceInput??job.input;
            if(job.workspaceManifest){
              const files=[];
              for(const file of job.workspaceManifest){
                const bytes=new Uint8Array(file.size);
                for(let index=0;index*256*1024<file.size;index++){
                  const part=await client.call<{data:string}>('POST','/v1/workers/blobs',{id:job.id,epoch:job.epoch,hash:file.hash,index},signal);
                  bytes.set(Uint8Array.from(atob(part.data),char=>char.charCodeAt(0)),index*256*1024);
                }
                const actual=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
                if(actual!==file.hash)throw new Error('Snapshot blob hash mismatch');
                const content=file.encoding==='utf8'?new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes):encodeBase64(bytes);
                files.push({...file,content});
              }
              workspaceInput={files:files.map(({size,...file})=>file),input:job.input};
            }
            result = await executeRelease(job.graph,job.input,signal,job.id,undefined,{
              journal:job.progress?agentJournal(job.progress,async entry=>{
                try{
                  await saveProgress('/v1/steps/progress',{id:job.id,epoch:job.epoch,...entry});
                }catch(error){abort.abort();throw error;}
              }):undefined,
              restore: nodeId => {
                const checkpoint = job.checkpoints.find(item=>item.nodeId===nodeId)?.payload;
                return checkpoint && {step:checkpoint.step,value:checkpoint.hasValue ? checkpoint.value : undefined};
              },
              checkpoint: async (nodeId,step,value) => {
                if (new TextEncoder().encode(JSON.stringify(value??null)).length>512*1024) throw new Error('step_output_too_large');
                try {
                  await saveProgress('/v1/steps/checkpoint',{id:job.id,epoch:job.epoch,nodeId,payload:{step,hasValue:value!==undefined,value:value??null}});
                } catch (error) { abort.abort(); throw error; }
              },
            },model,async (nodeId,parameters)=>{
              const response=await client.call<{approved:boolean}>('POST','/v1/steps/intent',{id:job.id,epoch:job.epoch,nodeId,journal:Boolean(job.progress),parameters:parameters??null},signal);
              if(!response.approved)abort.abort();
              if (Date.now()>=deadline) abort.abort();
              signal.throwIfAborted();
            },job.dependencies,[],scopedHost,workspaceInput,'',job.approval==='effectful'); }
          catch (err) { error = (err instanceof Error ? err.message : String(err)).slice(0,8000); }
          if (new TextEncoder().encode(JSON.stringify(result)).length>800*1024) { result=null;error='output_too_large'; }
          if (!signal.aborted && Date.now()<deadline){
            const finished=await client.call<{status:string}>('POST','/v1/steps/finish',{id:job.id,epoch:job.epoch,result,error},signal);
            completed=finished.status==='succeeded'||finished.status==='failed';
          }
        } finally { clearInterval(renew); clearInterval(guard); await lifecycle?.end(completed).catch(()=>{}); }
      }
    } catch { if (!stop.aborted) console.error('Worker communication failed; retrying'); }
    await wait(1000,stop);
  }
}
