import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname,delimiter} from 'node:path';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {toolCapability,type ModelHost} from './model';
import type {ToolHost} from '../../src/runtime/core/portable-execution-types';

type Bundle={code:string;commands:string[];agents:boolean};
export type ExtensionLaunch={dir:string;executable:string;args:string[]};
declare const MOCU_NODE_CATALOG:Record<string,Bundle>;
const installed=typeof MOCU_NODE_CATALOG==='undefined'?{}:MOCU_NODE_CATALOG;
const schema=z.object({
  extensions:z.array(z.object({id:z.string(),commands:z.array(z.string()),config:z.record(z.string(),z.union([z.string(),z.number(),z.boolean()]))})).max(32),
  agents:z.array(z.object({name:z.string(),instruction:z.string().max(128000),model:z.string()})).max(64),
});
type Profile=z.infer<typeof schema>;

export function session(bundle:Pick<Bundle,'agents'> & {code?:string},config:Profile['extensions'][number]['config'],agents:Profile['agents'],model:ModelHost|undefined,stop:AbortSignal,launch?:ExtensionLaunch){
  const dir=launch?.dir??mkdtempSync(join(tmpdir(),'mocu-extension-'));
  const entry=join(dir,'entry.mjs');
  if(!launch)writeFileSync(entry,bundle.code!,{mode:0o600});
  const child=spawn(launch?.executable??process.execPath,launch?.args??['--experimental-permission','--allow-fs-read='+dir,'--allow-fs-write='+dir,entry],
    {cwd:dir,env:{HOME:dir,USERPROFILE:dir,TMPDIR:dir,TEMP:dir,TMP:dir,SystemRoot:process.env.SystemRoot,
      PATH:dirname(launch?.executable??process.execPath)+delimiter+(process.env.PATH??'')},windowsHide:true,stdio:['pipe','pipe','ignore']});
  let buffer='',callbacks=0,closing=false;
  let killTimer:ReturnType<typeof setTimeout>|undefined;
  let pending:{id:string;resolve:(value:unknown)=>void;reject:(error:Error)=>void}|undefined;
  const close=()=>{
    if(closing)return;
    closing=true;
    if(process.platform==='win32'&&launch?.args[0]==='-u'){
      // Give a Windows Python virtual environment launcher time to pass EOF
      // to its interpreter. Kill the whole tree if it is still running.
      child.stdin.end();
      killTimer=setTimeout(()=>{
        if(child.exitCode!==null||!child.pid)return;
        const killer=spawn('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
        killer.once('error',()=>child.kill());
        killer.once('exit',code=>{if(code!==0)child.kill();});
      },1000);
    }else{
      child.stdin.destroy();
      child.kill();
      child.stdout.destroy();
    }
    pending?.reject(new Error('Extension process stopped'));
  };
  const closed=new Promise<void>(resolve=>{
    child.once('exit',()=>resolve());
    child.once('close',()=>resolve());
    child.once('error',()=>resolve());
  });
  stop.addEventListener('abort',close,{once:true});
  child.on('error',close);
  child.stdin.on('error',close);
  child.once('close',()=>{
    if(killTimer)clearTimeout(killTimer);
    stop.removeEventListener('abort',close);
    pending?.reject(new Error('Extension process exited'));
    try{if(!launch)rmSync(dir,{recursive:true,force:true});}catch{/* system temporary directory */}
  });
  const send=(message:unknown)=>{if(child.stdin.writable)child.stdin.write(JSON.stringify(message)+'\n');};
  async function callback(method:string,params:unknown){
    if(method==='mocu.agents.list'&&bundle.agents)return agents.map(a=>({id:a.name,name:a.name}));
    if(!model)throw Error();
    const signal=AbortSignal.any([stop,AbortSignal.timeout(60000)]);
    if(method==='mocu.llm.generate'){
      const input=z.object({prompt:z.string().max(64000),systemPrompt:z.string().max(16000).optional(),model:z.string().optional()}).parse(params);
      const selected=input.model&&input.model!==model.name?model.select?.(input.model):model;
      if(!selected)throw Error();
      return {text:await selected.complete({prompt:input.prompt,system:input.systemPrompt},signal)};
    }
    if(method==='mocu.summarize.text'){
      const input=z.object({text:z.string().max(64000),instructions:z.string().max(16000).optional()}).parse(params);
      return {summary:await model.complete({prompt:input.text,system:'Summarize the supplied text. '+(input.instructions??'')},signal)};
    }
    if(method==='mocu.agents.run'&&bundle.agents){
      const input=z.object({agentId:z.string(),input:z.string().max(64000)}).parse(params);
      const agent=agents.find(a=>a.name===input.agentId);
      const selected=agent&&(agent.model===model.name?model:model.select?.(agent.model));
      if(!agent||!selected)throw Error();
      const text=await selected.complete({system:agent.instruction+'\nThis is a text-only callback from an active extension. Do not start another listener or claim access to tools.',prompt:input.input},signal);
      return {agentId:agent.name,name:agent.name,text};
    }
    throw Error();
  }
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',(chunk:string)=>{
    buffer+=chunk;
    if(buffer.length>1024*1024)return close();
    while(buffer.includes('\n')){
      const end=buffer.indexOf('\n'),line=buffer.slice(0,end);
      buffer=buffer.slice(end+1);
      if(!line.trim())continue;
      try{
        const {id,method,params,error,result}=JSON.parse(line);
        if(method&&id!==undefined){
          if(callbacks>=4)return close();
          callbacks++;
          void callback(method,params).then(value=>send({jsonrpc:'2.0',id,result:value}),
            ()=>send({jsonrpc:'2.0',id,error:{code:-32603,message:'Host callback unavailable'}})).finally(()=>callbacks--);
        }else if(pending&&id===pending.id){
          if(error||result?.success!==true)pending.reject(new Error('Extension command failed'));
          else pending.resolve(result.output??null);
        }
      }catch{close();return;}
    }
  });
  return {
    active:()=>!closing&&child.exitCode===null&&!child.killed&&child.signalCode===null,
    closed,
    async run(command:string,input:unknown,signal:AbortSignal){
      signal.throwIfAborted();
      if(pending)throw new Error('Extension is busy');
      const id=randomUUID();
      const timer=setTimeout(close,120000);
      signal.addEventListener('abort',close,{once:true});
      try{
        return await new Promise<unknown>((resolve,reject)=>{
          pending={id,resolve,reject};
          send({jsonrpc:'2.0',id,method:'extension.execute',params:{command,input,context:{headless:true},config}});
        });
      }finally{clearTimeout(timer);signal.removeEventListener('abort',close);pending=undefined;}
    },
  };
}

export function managedTools(base:ToolHost,model:ModelHost|undefined,stop:AbortSignal,filename=process.env.MOCU_EXTENSION_PROFILE,catalog=installed):ToolHost{
  if(!filename)return base;
  const profile=schema.parse(JSON.parse(readFileSync(filename,'utf8')));
  const sessions=new Map<string,ReturnType<typeof session>>();
  const allowed=new Map<string,Profile['extensions'][number]>();
  for(const entry of profile.extensions){
    if(!Object.hasOwn(catalog,entry.id))continue;
    for(const command of entry.commands){
      const key=toolCapability('extension',entry.id,command);
      if(catalog[entry.id].commands.includes(command)&&!base.capabilities.includes(key))allowed.set(key,entry);
    }
  }
  return {capabilities:[...base.capabilities,...allowed.keys()],invoke(kind,ref,command,input,signal,nodePath){
    const entry=allowed.get(toolCapability(kind,ref,command));
    if(!entry)return base.invoke(kind,ref,command,input,signal,nodePath);
    stop.throwIfAborted();
    let host=sessions.get(ref);
    if(!host?.active()){
      host=session(catalog[ref],entry.config,profile.agents,model,stop);
      sessions.set(ref,host);
    }
    return host.run(command,input,signal);
  }};
}
