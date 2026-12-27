import type { Node } from '../core/graph';
import { z } from 'zod';
import { REASONING_EFFORTS } from '../../services/ai/reasoning';

export const portableToolSchema=z.object({
  name:z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  kind:z.enum(['tool','mcp','extension','agent','system']),
  ref:z.string().min(1).max(128),command:z.string().min(1).max(128),
  description:z.string().max(2000).optional(),
  inputSchema:z.record(z.string(),z.json()).optional(),
}).strict();
const agentDefinitionSchema=z.object({
  model:z.string().min(1).max(128),
  reasoningEffort:z.enum(REASONING_EFFORTS).optional(),
  instruction:z.string().min(1).max(64_000),
  skills:z.array(z.object({name:z.string().max(128),content:z.string().max(32_000)}).strict()).max(16).default([]),
  tools:z.array(portableToolSchema).max(32).default([]),
  // Accept older published releases that included a fixed turn limit.
  maxTurns:z.number().int().positive().optional(),
}).strict();
const validateAgent=(agent:z.infer<typeof agentDefinitionSchema>,ctx:z.RefinementCtx)=>{
  if(new Set(agent.tools.map(tool=>tool.name)).size!==agent.tools.length)ctx.addIssue({code:'custom',message:'Duplicate agent tool name'});
};
export const portableAgentSchema=agentDefinitionSchema.extend({library:z.record(z.string().max(128),agentDefinitionSchema).optional()}).superRefine((agent,ctx)=>{validateAgent(agent,ctx);for(const child of Object.values(agent.library??{}))validateAgent(child,ctx);if(Object.keys(agent.library??{}).length>32)ctx.addIssue({code:'custom',message:'Too many child agents'});});
export type PortableAgent=z.infer<typeof agentDefinitionSchema>&{library?:Record<string,z.infer<typeof agentDefinitionSchema>>};
export type PortableTool=z.infer<typeof portableToolSchema>;
export const providerToolsExtensionId='com.mocu.provider-tools';
export const uploadedModelCommand='model_chat';
export const uploadedModelName=(ref:string)=>'mocu-model:'+ref;
export function uploadedModelRef(name:string){
  return /^mocu-model:(ext-[a-f0-9]{64})$/.exec(name)?.[1];
}

export function builtinTool(ref:string,command:string) {
  return ref==='data'||ref==='execution_policy'&&command==='explain'||ref==='schedule_action'&&command==='schedule_action'||['filesystem','documents','notes','memory'].includes(ref)&&['list','read','write','delete'].includes(command);
}
export function effectful(node:Node):boolean{
  return ['agent','decision','extension','mcp'].includes(node.kind)||node.kind==='tool'&&(node.ref==='schedule_action'||!builtinTool(node.ref,node.command!)||['filesystem','documents','notes','memory'].includes(node.ref)&&['write','delete'].includes(node.command!));
}

