import { z } from 'zod';
import {uploadedModelCommand,uploadedModelRef} from '../contracts/portable';
import type { ModelHost,ToolHost } from './portable-execution-types';
import type { AgentModel } from './portable-agent';

const replySchema=z.object({content:z.string().nullable(),tool_calls:z.array(z.object({id:z.string(),type:z.literal('function'),function:z.object({name:z.string(),arguments:z.string()})})).optional()});

export function uploadedModelHost(name:string,host:ToolHost|undefined):ModelHost|undefined{
  const ref=uploadedModelRef(name);
  if(!ref||!host)return;
  const chat:AgentModel=async(messages,tools,signal,reasoningEffort)=>{
    const reply=await host.invoke('extension',ref,uploadedModelCommand,{messages,tools,...(reasoningEffort?{reasoningEffort}:{})},signal);
    if(reply&&typeof reply==='object'&&'error' in reply)throw Error(String(reply.error).slice(0,500));
    return replySchema.parse(reply);
  };
  return {name,chat,async complete(input,signal){
    const response=await chat([...(input.system?[{role:'system' as const,content:input.system}]:[]),{role:'user',content:input.prompt}],[],signal);
    if(typeof response.content!=='string')throw Error('Model returned no text');
    return response.content;
  }};
}
