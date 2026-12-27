import { recoverServerChatInput } from './chat-context';
import { z } from 'zod';
import { Client, ServerResponseError } from '../contracts/client';
import type { RunRequest } from '../contracts/execution';
import type { System } from '../core/graph';
import type { BuildRun } from '../core/graph-trace';

export const connectionSchema = z.object({
  url:z.string().url(),id:z.string(),scope:z.string(),token:z.string().min(32),managed:z.boolean().optional(),
}).strict();
export type Connection= z.infer<typeof connectionSchema>;
export type OutboxEntry={live?:boolean;id:string;connectionId:string;url:string;graph:System;dependencies:Record<string,System>;input:RunRequest['input'];placement:RunRequest['placement'];snapshotId?:string;snapshotMode?:'wrap'|'workspace';approval?:RunRequest['approval'];policyContext?:RunRequest['policyContext'];deadline?:number;target?:{chatId:string;projectPath:string;userMessageId?:string;live?:boolean}};
export type ScopedRun={id:string;status:string;result?:{output?:unknown;trace?:BuildRun;changeset?:unknown[]};error?:string;target?:{chatId:string;projectPath:string}};

export function remapAgentSystems(graph:System,nodes:System['nodes']){
  const refs=new Map(graph.nodes.flatMap((node,index)=>node.kind==='system'?[[node.ref,nodes[index].ref] as const]:[]));
  const remap=(agent:NonNullable<System['nodes'][number]['portableAgent']>)=>({
    ...agent,tools:agent.tools.map(tool=>tool.kind==='system'&&refs.has(tool.ref)?{...tool,ref:refs.get(tool.ref)!}:tool),
  });
  return nodes.map(node=>node.portableAgent?{...node,portableAgent:{
    ...remap(node.portableAgent),library:Object.fromEntries(Object.entries(node.portableAgent.library??{}).map(([name,agent])=>[name,remap(agent)])),
  }}:node);
}
export async function publishBundle(client:Client,graph:System,dependencies:Record<string,System>,ancestors:string[]=[]):Promise<string>{
  if(ancestors.includes(graph.id)||ancestors.length>=8) throw new Error('Circular or deeply nested workflow');
  const nodes=await Promise.all(graph.nodes.map(async node=>{
    if(node.kind!=='system')return node;
    const nested=dependencies[node.ref];
    if(!nested) throw new Error('Missing workflow dependency '+node.ref);
    const ref=await publishBundle(client,nested,dependencies,[...ancestors,graph.id]);
    return {...node,ref};
  }));
  const release={...graph,projectPath:'',nodes:remapAgentSystems(graph,nodes)};
  if(new TextEncoder().encode(JSON.stringify(release)).length>128*1024)throw new ServerResponseError('Workflow definition exceeds the server limit (128 KiB). Reduce its included agents or skills.',413);
  return (await client.call<{id:string}>('POST','/v1/client/releases',release)).id;
}
export async function sendOutbox(client:Client,entry:OutboxEntry){
  const input=entry.target?recoverServerChatInput(entry.input):entry.input;
  const request={v:1,requestId:entry.id,live:entry.live,releaseId:'0'.repeat(64),input,placement:entry.placement,snapshotId:entry.snapshotId,snapshotMode:entry.snapshotMode,approval:entry.approval,policyContext:entry.policyContext,deadline:entry.deadline};
  if(new TextEncoder().encode(JSON.stringify(request)).length>256*1024)throw new ServerResponseError('Job input exceeds the server limit (256 KiB).',413);
  const releaseId=await publishBundle(client,entry.graph,entry.dependencies);
  return client.call<ScopedRun>('POST','/v1/client/runs',{...request,releaseId});
}
export async function receiveInbox(client:Client,receive:(run:ScopedRun)=>Promise<boolean>){
  const runs=await client.call<ScopedRun[]>('GET','/v1/client/inbox');
  for(const run of runs){
    if(await receive(run)) await client.call('POST','/v1/client/receipts',{id:run.id});
  }
}
