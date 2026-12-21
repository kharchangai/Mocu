import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { connectMcpClient } from '../../src/mcp/connection';
import { createNodeStdioSpawnHost } from '../../src/mcp/runtime-node';
import type { ModelHost } from './model';
import {toolCapability} from './model';

const processSpec=z.object({
  executable:z.string().refine(isAbsolute),args:z.array(z.string()).max(50).default([]),
  cwd:z.string().refine(isAbsolute).optional(),env:z.record(z.string(),z.string()).default({}),
}).strict();
const common=z.object({kind:z.enum(['tool','mcp','extension']),ref:z.string().min(1),command:z.string().min(1)});
const profileSchema=z.object({tools:z.array(z.discriminatedUnion('driver',[
  common.extend({driver:z.literal('process'),process:processSpec,sessionProbe:processSpec.optional()}).strict(),
  common.extend({driver:z.literal('extension'),process:processSpec,configEnv:z.record(z.string(),z.string()).default({}),allowModel:z.boolean().default(false)}).strict(),
  common.extend({driver:z.literal('http'),url:z.string().url(),tokenEnv:z.string().optional(),format:z.enum(['json','binary','multipart']).default('json'),fixed:z.record(z.string(),z.json()).default({})}).strict(),
  common.extend({driver:z.literal('mcp'),transport:z.enum(['stdio','streamable-http','sse']),process:processSpec.optional(),url:z.string().url().optional(),tokenEnv:z.string().optional()}).strict(),
])).max(60)}).strict();
type Entry=z.infer<typeof profileSchema>['tools'][number];
type ProcessSpec=z.infer<typeof processSpec>;
export type { ToolHost } from '../../src/runtime/core/portable-execution-types';
import type { ToolHost } from '../../src/runtime/core/portable-execution-types';

function env(spec:Record<string,string>){
  const values:Record<string,string>={};
  for(const name of ['PATH','PATHEXT','SYSTEMROOT','WINDIR','HOME','USERPROFILE','TMP','TEMP','LANG','TZ','DISPLAY','WAYLAND_DISPLAY','XAUTHORITY','DBUS_SESSION_BUS_ADDRESS']){
    if(process.env[name]!==undefined)values[name]=process.env[name]!;
  }
  for(const [key,source] of Object.entries(spec)){
    if(process.env[source]===undefined)throw new Error('Configured tool environment variable is missing');
    values[key]=process.env[source]!;
  }
  return values;
}

function launch(spec:ProcessSpec,signal:AbortSignal,stdin:unknown,extension?:{command:string;config:Record<string,string>;model?:ModelHost}):Promise<unknown>{
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const child=spawn(spec.executable,spec.args,{cwd:spec.cwd,env:env(spec.env),shell:false,stdio:['pipe','pipe','pipe'],windowsHide:true});
    let stdout='',stderr=0,settled=false,handling=Promise.resolve(),callbacks=0;
    const finish=(error?:Error,result?:unknown)=>{
      if(settled)return;
      settled=true;clearTimeout(timer);signal.removeEventListener('abort',cancel);
      child.stdin.destroy();
      if(child.exitCode===null)child.kill();
      if(error)reject(error);else resolve(result);
    };
    const cancel=()=>finish(new Error('Tool execution cancelled'));
    const timer=setTimeout(()=>finish(new Error('Tool timeout')),30_000);
    const send=(message:unknown)=>{if(!settled)child.stdin.write(JSON.stringify(message)+'\n');};
    signal.addEventListener('abort',cancel,{once:true});
    child.stdin.on('error',()=>finish(new Error('Tool process closed input')));
    child.on('error',()=>finish(new Error('Tool process could not start')));
    child.stderr.on('data',chunk=>{
      stderr+=chunk.length;
      if(stderr>512*1024)finish(new Error('Tool diagnostics exceeded limit'));
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',(chunk:string)=>{
      stdout+=chunk;
      if(Buffer.byteLength(stdout)>512*1024){finish(new Error('Tool output exceeded limit'));return;}
      if(!extension)return;
      let end=stdout.indexOf('\n');
      while(end>=0){
        const line=stdout.slice(0,end);stdout=stdout.slice(end+1);end=stdout.indexOf('\n');
        if(!line.trim())continue;
        handling=handling.then(async()=>{
          if(settled)return;
          const message=JSON.parse(line);
          if(message.method&&message.id!==undefined){
            if(message.method==='mocu.llm.generate'&&extension.model&&++callbacks<=4){
              try{
                const args=z.object({prompt:z.string().max(64_000),systemPrompt:z.string().max(16_000).optional(),model:z.string().optional()}).parse(message.params);
                if(args.model&&args.model!==extension.model.name)throw new Error('Requested model not permitted');
                const text=await extension.model.complete({prompt:args.prompt,system:args.systemPrompt},signal);
                send({jsonrpc:'2.0',id:message.id,result:{text}});
              }catch{send({jsonrpc:'2.0',id:message.id,error:{code:-32603,message:'Model call failed'}});}
            }else send({jsonrpc:'2.0',id:message.id,error:{code:-32601,message:'Host permission denied'}});
          }else if(message.id==='mocu-run'){
            if(message.error||message.result?.success!==true)finish(new Error('Extension command failed'));
            else finish(undefined,message.result.output??null);
          }
        }).catch(()=>finish(new Error('Invalid extension protocol')));
      }
    });
    child.on('close',code=>{
      void handling.then(()=>{
        if(settled)return;
        if(extension||code!==0){finish(new Error('Tool process exited without success'));return;}
        try{finish(undefined,JSON.parse(stdout));}catch{finish(undefined,stdout);}
      });
    });
    if(extension)send({jsonrpc:'2.0',id:'mocu-run',method:'extension.execute',params:{command:extension.command,input:stdin,context:{headless:true},config:extension.config}});
    else child.stdin.end(JSON.stringify(stdin??null)+'\n');
  });
}

function endpointAllowed(url:URL){
  return url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname);
}
async function callMcp(entry:Extract<Entry,{driver:'mcp'}>,input:unknown,signal:AbortSignal){
  const url=entry.url?new URL(entry.url):undefined;
  if(entry.transport==='stdio'&&!entry.process||entry.transport!=='stdio'&&(!url||!endpointAllowed(url)||url.username||url.password))
    throw new Error('Invalid approved MCP endpoint');
  const token=entry.tokenEnv?process.env[entry.tokenEnv]:undefined;
  if(entry.tokenEnv&&!token)throw new Error('MCP token unavailable');
  const bundle=await connectMcpClient({
    id:entry.ref,name:entry.ref,enabled:true,transport:entry.transport,authType:token?'bearer':'none',
    url:entry.url,command:entry.process?.executable,args:entry.process?.args,cwd:entry.process?.cwd,
  },{bearerToken:token,env:entry.process?env(entry.process.env):undefined},{
    spawnHost:createNodeStdioSpawnHost(),
    fetchImpl:async(request,options)=>{
      const target=new URL(request instanceof Request?request.url:request.toString());
      if(!url||target.origin!==url.origin)throw new Error('MCP endpoint changed origin');
      return fetch(request,{...options,redirect:'error',signal:options?.signal?AbortSignal.any([signal,options.signal]):signal});
    },
  },10);
  const close=()=>void bundle.closeTransport().catch(()=>{});
  signal.addEventListener('abort',close,{once:true});
  try {
    signal.throwIfAborted();
    const result=await bundle.client.callTool({name:entry.command,arguments:z.record(z.string(),z.json()).parse(input??{})},undefined,{signal,timeout:30_000});
    if(result.isError)throw new Error('MCP tool failed');
    if(JSON.stringify(result).length>256_000)throw new Error('MCP result too large');
    return result;
  }finally{signal.removeEventListener('abort',close);await bundle.client.close().catch(()=>{});await bundle.closeTransport().catch(()=>{});}
}

async function callHttp(entry:Extract<Entry,{driver:'http'}>,input:unknown,signal:AbortSignal){
  const url=new URL(entry.url);
  if(!endpointAllowed(url)||url.username||url.password)throw new Error('Unapproved provider endpoint');
  const args=z.record(z.string(),z.json()).parse(input??{});
  const token=entry.tokenEnv?process.env[entry.tokenEnv]:undefined;
  if(entry.tokenEnv&&!token)throw new Error('Configured provider credential unavailable');
  const headers:Record<string,string>=token?{Authorization:'Bearer '+token}:{};
  let body:BodyInit;
  if(entry.format==='multipart'){
    const audio=z.object({content:z.string().max(512*1024),filename:z.string().regex(/^[A-Za-z0-9_.-]+$/),mime:z.string().regex(/^audio\/[A-Za-z0-9_.+-]+$/)}).strict().parse(args.file);
    const data=Buffer.from(audio.content,'base64');
    if(data.toString('base64')!==audio.content)throw new Error('Invalid media base64');
    const form=new FormData();
    form.set('file',new Blob([data],{type:audio.mime}),audio.filename);
    for(const [name,value] of Object.entries({...args,...entry.fixed}))if(name!=='file')form.set(name,typeof value==='string'?value:JSON.stringify(value));
    body=form;
  }else{
    headers['Content-Type']='application/json';
    body=JSON.stringify({...args,...entry.fixed});
  }
  const response=await fetch(url,{method:'POST',redirect:'error',headers,body,signal:AbortSignal.any([signal,AbortSignal.timeout(30_000)])});
  if(!response.ok)throw new Error('Provider request failed ('+response.status+')');
  const chunks:Buffer[]=[];let total=0;
  if(response.body){
    const reader=response.body.getReader();
    try{
      while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>384*1024){await reader.cancel();throw new Error('Provider result exceeds artifact limit');}chunks.push(Buffer.from(value));}
    }finally{reader.releaseLock();}
  }
  const result=Buffer.concat(chunks);
  if(entry.format==='binary')return {encoding:'base64',mime:response.headers.get('content-type')??'application/octet-stream',content:result.toString('base64')};
  try{return JSON.parse(result.toString('utf8'));}catch{throw new Error('Provider returned invalid JSON');}
}

export async function configuredTools(model?:ModelHost):Promise<ToolHost>{
  const filename=process.env.MOCU_HOST_PROFILE;
  const entries=filename?profileSchema.parse(JSON.parse(readFileSync(filename,'utf8').replace(/^\uFEFF/,''))).tools:[];
  const approved=new Map<string,Entry>();
  for(const entry of entries){
    const capability=toolCapability(entry.kind,entry.ref,entry.command);
    if(approved.has(capability))throw new Error('Duplicate host profile tool');
    if(entry.driver==='process'&&entry.sessionProbe){
      const session=process.platform==='win32'?process.env.SESSIONNAME&&process.env.SESSIONNAME.toLowerCase()!=='services':process.env.DISPLAY||process.env.WAYLAND_DISPLAY;
      if(!session)continue;
      try{await launch(entry.sessionProbe,AbortSignal.timeout(10_000),null);}catch{continue;}
    }
    if(entry.driver==='extension'&&entry.allowModel&&!model)continue;
    approved.set(capability,entry);
  }
  return {capabilities:[...approved.keys()],async invoke(kind,ref,command,input,signal){
    const entry=approved.get(toolCapability(kind,ref,command));
    if(!entry)throw new Error('Tool is not approved on this worker');
    if(entry.driver==='mcp')return callMcp(entry,input,signal);
    if(entry.driver==='http')return callHttp(entry,input,signal);
    if(entry.driver==='extension'){
      const config:Record<string,string>={};
      for(const [name,source] of Object.entries(entry.configEnv)){
        if(process.env[source]===undefined)throw new Error('Extension configuration unavailable');
        config[name]=process.env[source]!;
      }
      return launch(entry.process,signal,input,{command,config,model:entry.allowModel?model:undefined});
    }
    if(entry.sessionProbe)await launch(entry.sessionProbe,signal,null);
    return launch(entry.process,signal,input);
  }};
}
