import { builtinTool,uploadedModelCommand,uploadedModelRef } from '../../src/runtime/contracts/portable';
export { effectful } from '../../src/runtime/contracts/portable';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import type { System,Node } from '../../src/runtime/core/graph';
import type { AgentModel } from '../../src/runtime/core/portable-agent';

export const modelCapability=(name:string)=>'model.'+createHash('sha256').update(name).digest('hex');
export const toolCapability=(kind:string,ref:string,command:string)=>'tool.'+createHash('sha256').update(JSON.stringify([kind,ref,command])).digest('hex');
const requiredModelCapability=(name:string)=>{
  const ref=uploadedModelRef(name);
  return ref?toolCapability('extension',ref,uploadedModelCommand):modelCapability(name);
};
export function nodeCapabilities(node:Node):string[]{
  if(node.kind==='agent'&&node.portableAgent){
    return [node.portableAgent,...Object.values(node.portableAgent.library??{})].flatMap(agent=>[requiredModelCapability(agent.model),...agent.tools.flatMap(tool=>['agent','system'].includes(tool.kind)||builtinTool(tool.ref,tool.command)&&tool.kind==='tool'?[]:[toolCapability(tool.kind,tool.ref,tool.command)])]);
  }
  if(node.kind==='decision'||node.kind==='tool'&&node.ref==='model')return [requiredModelCapability(node.command!)];
  if(node.kind==='mcp'||node.kind==='extension'||node.kind==='tool'&&!builtinTool(node.ref,node.command!))return [toolCapability(node.kind,node.ref,node.command!)];
  return [];
}
export function releaseCapabilities(graph:System):string[]{
  return ['build.data.v1',...new Set(graph.nodes.flatMap(nodeCapabilities))];
}
export type { ModelHost } from '../../src/runtime/core/portable-execution-types';
import type { ModelHost } from '../../src/runtime/core/portable-execution-types';
function createModel(name:string,base:string,key:string):ModelHost{
  const endpoint=new URL(base.replace(/\/+$/,'')+'/chat/completions');
  if(endpoint.protocol!=='https:'&&!(endpoint.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname)))throw new Error('Remote model endpoint must use HTTPS');
  const chat:AgentModel=async(messages,tools,signal,reasoningEffort)=>{
    const response=await fetch(endpoint,{
      method:'POST',redirect:'error',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({model:name,max_tokens:1024,messages,...(reasoningEffort?{reasoning:{effort:reasoningEffort}}:{}),...(tools.length?{tools:tools.map(tool=>({type:'function',function:{name:tool.name,description:tool.description??tool.ref+'/'+tool.command,parameters:tool.inputSchema??{type:'object',additionalProperties:true}}}))}:{})}),
      signal:AbortSignal.any([signal,AbortSignal.timeout(30_000)]),
    });
    if(!response.ok)throw new Error('Model request failed ('+response.status+')');
    const message=(await response.json())?.choices?.[0]?.message;
    if(!message||typeof message.content!=='string'&&!Array.isArray(message.tool_calls))throw new Error('Model returned no response');
    for(const call of message.tool_calls??[]){
      if(call.type!=='function'||typeof call.id!=='string'||typeof call.function?.name!=='string'||typeof call.function?.arguments!=='string')throw new Error('Invalid model tool call');
    }
    return {content:message.content??null,tool_calls:message.tool_calls};
  };
  return {name,chat,async complete(input,signal){
    const reply=await chat([...(input.system?[{role:'system' as const,content:input.system}]:[]),{role:'user',content:input.prompt}],[],signal);
    if(typeof reply.content!=='string')throw new Error('Model returned no text');
    return reply.content;
  }};
}

export function configuredModel():ModelHost|undefined{
  const path=process.env.MOCU_MODELS;
  if(path){
    const specs=z.array(z.object({name:z.string().min(1),base:z.string().url(),keyEnv:z.string().min(1)}).strict()).min(1).max(16).parse(JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,'')));
    const models=new Map(specs.map(spec=>{
      const key=process.env[spec.keyEnv];
      if(!key)throw new Error('Configured model key missing');
      return [spec.name,createModel(spec.name,spec.base,key)] as const;
    }));
    if(models.size!==specs.length)throw new Error('Duplicate configured model');
    const first=models.values().next().value!;
    return {...first,names:[...models.keys()],select:name=>models.get(name)};
  }
  const name=process.env.MOCU_MODEL_NAME,base=process.env.MOCU_MODEL_BASE_URL,key=process.env.MOCU_MODEL_API_KEY;
  if(!name&&!base&&!key)return;
  if(!name||!base||!key)throw new Error('All model environment variables are required');
  return createModel(name,base,key);
}
