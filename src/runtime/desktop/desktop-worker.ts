import { AIMessage,HumanMessage,SystemMessage,ToolMessage } from '@langchain/core/messages';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { z } from 'zod';
import { desktopClient } from './remote-sync';
import { runWorkerLoop } from '../core/worker-loop';
import type { ModelHost,ToolHost } from '../core/portable-execution-types';
import type { AgentModel } from '../core/portable-agent';
import { getAsyncLLMByModel } from '../../services/ai/llm';
import { getTextContent } from '../../services/ai/agent/helpers';
import { buildBuiltinTools } from '../../chat/agent/agent-runner';
import { loadCatalog } from '../../build/resources';
import { callMcpTool, connectMcpServer, getMcpServerTools } from '../../mcp/manager';
import { executeExtensionCommand } from '../../extensions/services/extension-service';

const grantSchema=z.object({kind:z.enum(['tool','extension','mcp']),ref:z.string().min(1),command:z.string().min(1)}).strict();
const configSchema=z.object({url:z.string().url(),id:z.string(),token:z.string().min(32),model:z.string().optional(),managed:z.boolean().optional(),projectPath:z.string().default(''),tools:z.array(grantSchema).max(60)}).strict();
type Config=z.infer<typeof configSchema>;
type Grant=z.infer<typeof grantSchema>;
const key='mocu-desktop-worker-v1';

async function hash(value:string){
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
}
const capability=async(grant:Grant)=>'tool.'+await hash(JSON.stringify([grant.kind,grant.ref,grant.command]));
const gui=(grant:Grant)=>grant.kind==='tool'&&['desktop_vision_action','desktop_notification'].includes(grant.ref);
async function visible(){
  try{return document.visibilityState==='visible'&&await getCurrentWindow().isVisible();}catch{return false;}
}
export function desktopWorkerConfig():Config|undefined{
  try{const parsed=configSchema.safeParse(JSON.parse(localStorage.getItem(key)??'null'));return parsed.success?parsed.data:undefined;}catch{return undefined;}
}
export async function pairDesktopWorker(url:string,code:string,model:string,projectPath:string,grants:unknown,managed=false){
  const tools=z.array(grantSchema).max(60).parse(grants);
  if(tools.some(tool=>tool.kind==='tool'&&tool.ref==='terminal_executor'))throw new Error('Use an isolated fixed command profile for terminal execution');
  const registration=await desktopClient({url,token:'',managed}).call<{id:string;token:string;role:string}>('POST','/v1/pairings/redeem',{code});
  if(registration.role!=='worker')throw new Error('Worker pairing code required');
  const config=configSchema.parse({url,id:registration.id,token:registration.token,model:model.trim()||undefined,managed,projectPath:projectPath.trim(),tools});
  localStorage.setItem(key,JSON.stringify(config));
  return config;
}
export function unpairDesktopWorker(){localStorage.removeItem(key);}

function modelHost(name:string):ModelHost{
  const chat:AgentModel=async(messages,tools,signal,reasoningEffort)=>{
    const llm=await getAsyncLLMByModel(name,{maxTokens:1024,reasoningEffort});
    const bound=tools.length?llm.bindTools(tools.map(tool=>({type:'function' as const,function:{name:tool.name,description:tool.description??tool.ref+'/'+tool.command,parameters:tool.inputSchema??{type:'object',additionalProperties:true}}}))):llm;
    const mapped=messages.map(message=>{
      if(message.role==='system')return new SystemMessage(message.content??'');
      if(message.role==='user')return new HumanMessage(message.content??'');
      if(message.role==='tool')return new ToolMessage({content:message.content??'',tool_call_id:message.tool_call_id!});
      return new AIMessage({content:message.content??'',tool_calls:message.tool_calls?.map(call=>({id:call.id,name:call.function.name,args:JSON.parse(call.function.arguments)}))});
    });
    const result=await bound.invoke(mapped,{signal});
    return {content:getTextContent(result.content),tool_calls:result.tool_calls?.map(call=>({id:call.id??crypto.randomUUID(),type:'function' as const,function:{name:call.name,arguments:JSON.stringify(call.args)}}))};
  };
  return {name,chat,async complete(input,signal){
    const reply=await chat([...(input.system?[{role:'system' as const,content:input.system}]:[]),{role:'user',content:input.prompt}],[],signal);
    return reply.content??'';
  }};
}

async function startNative(config:Config,stop:AbortSignal){
  const approved=new Map<string,Grant>();
  for(const grant of config.tools)approved.set(await capability(grant),grant);
  const model=config.model?modelHost(config.model):undefined;
  const modelCaps=model?['model.'+await hash(model.name)]:[];
  const capabilities=async()=>{
    const session=await visible();
    return ['build.data.v1',...modelCaps,...[...approved].filter(([,grant])=>!gui(grant)||session).map(([id])=>id)];
  };
  const host:ToolHost={capabilities:await capabilities(),async invoke(kind,ref,command,input,signal){
    const grant=approved.get(await capability({kind:kind as Grant['kind'],ref,command}));
    if(!grant||gui(grant)&&!await visible())throw new Error('Desktop tool or session unavailable');
    signal.throwIfAborted();
    if(kind==='mcp'){
      if(!(await getMcpServerTools(ref)).length)await connectMcpServer(ref);
      if(!(await getMcpServerTools(ref)).some(tool=>tool.name===command))throw new Error('MCP tool unavailable');
      const result=await callMcpTool(ref,command,z.record(z.string(),z.json()).parse(input??{}),{signal});
      if(result.isError)throw new Error(result.text);
      return result.structuredContent??result.text;
    }
    if(kind==='extension'){
      const catalog=await loadCatalog();
      const extension=catalog.extensions.find(item=>item.manifest.id===ref);
      if(!extension?.manifest.commands?.some(item=>item.id===command))throw new Error('Extension command unavailable');
      const result=await executeExtensionCommand<unknown>(extension,command,input,{signal,projectPath:config.projectPath});
      if(result&&typeof result==='object'&&'success' in result){if(result.success===false)throw new Error('Extension command failed');return 'output' in result?result.output:null;}
      return result;
    }
    if(ref==='terminal_executor')throw new Error('Unisolated terminal unavailable');
    const tool=buildBuiltinTools(config.projectPath)[ref]?.find(item=>item.name===command);
    if(!tool)throw new Error('Desktop tool unavailable');
    return tool.invoke((input??{}) as never,{signal,configurable:{projectPath:config.projectPath}});
  }};
  return runWorkerLoop(desktopClient(config),stop,capabilities,model,host);
}
export function startDesktopWorker(){
  let current:string|undefined,controller:AbortController|undefined;
  const check=()=>{
    const config=desktopWorkerConfig();
    const fingerprint=config?JSON.stringify(config):undefined;
    if(fingerprint===current)return;
    controller?.abort();current=fingerprint;
    if(config){
      controller=new AbortController();
      const local=controller;
      void startNative(config,local.signal).catch(()=>{if(!local.signal.aborted)current=undefined;});
    }
  };
  check();const timer=setInterval(check,2000);
  return ()=>{clearInterval(timer);controller?.abort();};
}
