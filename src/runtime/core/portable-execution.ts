import { z } from 'zod';
import { acceptsEdge, executionOrder, type System,type Node } from './graph';
import { checkBranch, validateDecision, outputs, mapDecision } from './decision-contract';
import { runGraph, type GraphAdapter } from './graph-runner';
import { diagnosticText, type BuildRun } from './graph-trace';
import { effectful } from '../contracts/portable';
import type { ModelHost,ToolHost } from './portable-execution-types';
import { textModelInput } from './text-model';
import { dataCommands, invokeDataTool } from './data-tools';
import { portableAgentSchema, type PortableTool,type PortableAgent } from '../contracts/portable';
import { executePortableAgent } from './portable-agent';
import { createWorkspace, fileChangeSchema, type FileChange } from './workspace';
import { readValue } from '../../build/conditions';
import { guiToolMode,GuiActionRejected } from '../contracts/gui';
import {uploadedModelHost} from './uploaded-model';

const id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/).refine(value=>!['constructor','prototype'].includes(value));
const node=z.object({
  id,kind:z.enum(['input','condition','decision','tool','system','agent','extension','mcp','skill']),ref:z.string(),title:z.string(),
  x:z.number(),y:z.number(),command:z.string().optional(),input:z.string().optional(),canvasCapabilities:z.boolean().optional(),
  inputFields:z.record(z.string(),z.string()).optional(),portableAgent:portableAgentSchema.optional(),placement:z.object({mode:z.enum(['desktop_only','server_only','auto']).optional(),deviceId:id.optional(),prefer:z.enum(['desktop','server']).optional()}).strict().optional(),
  rule:z.object({op:z.enum(['truthy','exists','equals','contains','greater','less']),path:z.string().optional(),expected:z.string().optional()}).strict().optional(),
  decision:z.object({type:z.enum(['noul','choice','score']),question:z.string(),path:z.string().optional(),threshold:z.number().optional(),options:z.array(z.object({id:z.string(),label:z.string()}).strict()).optional(),includeResult:z.boolean().optional()}).strict().optional(),
}).strict();
const edge=z.object({
  from:id,to:id,kind:z.enum(['flow','call','capability']),branch:z.string().optional(),route:z.string().optional(),field:z.string().optional(),
  outputPath:z.string().optional(),orderOnly:z.boolean().optional(),returnField:z.string().optional(),returnPath:z.string().optional(),
}).strict();
export const releaseSchema=z.object({
  id,name:z.string().min(1),projectPath:z.literal(''),nodes:z.array(node).min(2).max(100),edges:z.array(edge).min(1).max(500),
}).strict();

export function validateRelease(value:unknown):System{
  const graph=releaseSchema.parse(value);
  if(new Set(graph.nodes.map(n=>n.id)).size!==graph.nodes.length)throw new Error('Duplicate node IDs');
  for(const n of graph.nodes){
    if(n.kind==='tool'&&n.ref==='data'&&!dataCommands.some(command=>command===n.command))throw new Error('Unsupported headless tool: '+n.ref+'/'+n.command);
    if(['tool','mcp','extension','decision'].includes(n.kind)&&(!n.command||n.command.length>128))throw new Error('Command or exact model is required: '+n.title);
    if(n.kind==='agent'&&!n.portableAgent)throw new Error('Agent resource must be published: '+n.ref);
    if(n.kind==='decision')validateDecision(n.decision);
    if(n.kind==='system'&&!/^[a-f0-9]{64}$/.test(n.ref))throw new Error('Nested system needs a published release ID');
    if(!graph.edges.some(e=>e.from===n.id||e.to===n.id))throw new Error('Unconnected node: '+n.id);
  }
  for(const e of graph.edges){
    const from=graph.nodes.find(n=>n.id===e.from),to=graph.nodes.find(n=>n.id===e.to);
    if(!from||!to||!acceptsEdge(from,to,e.kind))throw new Error('Invalid edge');
    checkBranch(from,e.branch);
    if(e.kind==='call'&&graph.edges.some(other=>other!==e&&other.kind!=='capability'&&(other.from===e.to||other.to===e.to)))throw new Error('Call requires a dedicated target');
  }
  if(graph.nodes.filter(n=>effectful(n)).length>32)throw new Error('At most 32 effectful nodes per release');
  executionOrder(graph);
  return graph;
}

type Recovery=Pick<GraphAdapter,'restore'|'checkpoint'>&{
  journal?:<T>(nodeId:string,kind:'model'|'tool'|'read',execute:()=>Promise<T>)=>Promise<T>;
};
type ReleaseResult={output:unknown;trace:BuildRun;changeset?:FileChange[]};
export async function executeRelease(value:unknown,input:unknown,signal:AbortSignal,id:string,save:(trace:BuildRun)=>void=()=>{},recovery?:Recovery,model?:ModelHost,beginEffect?:(nodeId:string,parameters?:unknown)=>Promise<void>,dependencies:Record<string,System>={},ancestors:string[]=[],tools?:ToolHost,snapshotInput:unknown=input,prefix='',sequential=false):Promise<ReleaseResult>{
  const graph=validateRelease(value);
  if(ancestors.includes(graph.id)||ancestors.length>=8)throw new Error('Nested system cycle or depth limit');
  const trace:BuildRun={id,graph,startedAt:new Date().toISOString(),status:'running',steps:{}};
  const started=new Set<string>();
  const changes=new Map<string,FileChange>();
  const record=(nodeId:string,value:unknown)=>{
    const node=graph.nodes.find(item=>item.id===nodeId);
    if(!node||!(node.kind==='system'||['filesystem','documents','notes','memory'].includes(node.ref)||[node.portableAgent,...Object.values(node.portableAgent?.library??{})].some(agent=>agent?.tools.some(tool=>tool.kind==='system'||tool.kind==='tool'&&['filesystem','documents','notes','memory'].includes(tool.ref)))))return;
    if(!value||typeof value!=='object'||!('mocuChangeset' in value)||!Array.isArray(value.mocuChangeset))return;
    for(const change of z.array(fileChangeSchema).max(50).parse(value.mocuChangeset)){
      const previous=changes.get(change.path);
      if(previous&&JSON.stringify(previous)!==JSON.stringify(change))throw new Error('Conflicting file changes: '+change.path);
      changes.set(change.path,change);
    }
  };
  async function begin(n:Node,parameters:unknown){
    if(!effectful(n)||started.has(n.id))return;
    started.add(n.id);
    if(beginEffect)await beginEffect(prefix+n.id,parameters);
    signal.throwIfAborted();
  }
  const exact=(name:string)=>{
    const selected=(model?.name===name?model:model?.select?.(name))??uploadedModelHost(name,tools);
    if(!selected)throw new Error('Requested model is unavailable: '+name);
    return selected;
  };
  async function external(tool:Pick<PortableTool,'kind'|'ref'|'command'>,args:unknown,workspace:ReturnType<typeof createWorkspace>,nodePath:string){
    if(tool.kind==='tool'&&tool.ref==='data')return invokeDataTool(tool.command,args);
    if(tool.kind==='tool'&&['filesystem','documents','notes','memory'].includes(tool.ref))return workspace.invoke(tool.command,args,tool.ref==='filesystem'?'':tool.ref+'/');
    if(!tools)throw new Error('Unsupported tool: worker tool host unavailable');
    return tools.invoke(tool.kind,tool.ref,tool.command,args,signal,nodePath);
  }
  try{
    const output=await runGraph(graph,input,signal,trace,()=>{},{
      validate:executionOrder,save,sequential,
      restore:nodeId=>{
        const checkpoint=recovery?.restore?.(prefix+nodeId);
        if(checkpoint)record(nodeId,checkpoint.value);
        return checkpoint;
      },
      checkpoint:async(nodeId,step,value)=>{
        record(nodeId,value);
        await recovery?.checkpoint?.(prefix+nodeId,step,value);
      },
      decide:async(config,value,n)=>{
        validateDecision(config);
        const selected=config.path?readValue(value,config.path):value;
        if(config.path&&selected===undefined)throw new Error('Decision field not found');
        await begin(n,value);
        const reply=await exact(n.command!).complete({
          system:'Return only a JSON object. For noul use {"noul": probability 0..1}; choice use {"choice": option id}; score use {"score": zero-based numeric index}.',
          prompt:JSON.stringify({type:config.type,instructions:config.question,options:outputs(config),input:selected}),
        },signal);
        return mapDecision(config,JSON.parse(reply));
      },
      invoke:async(n,value)=>{
        if(n.kind==='system'){
          const nested=dependencies[n.ref];
          if(!nested)throw new Error('Missing nested release');
          const result=await executeRelease(nested,value,signal,id,undefined,recovery,model,beginEffect,dependencies,[...ancestors,graph.id],tools,snapshotInput,prefix+n.id+'/',sequential);
          return result.changeset?.length?{output:result.output,mocuChangeset:result.changeset}:result.output;
        }
        if(n.kind==='agent'){
          const agent=n.portableAgent!;
          const workspace=createWorkspace(snapshotInput);
          const nestedChanges:FileChange[]=[];
          await begin(n,value);
          const routes=graph.edges.filter(e=>e.from===n.id&&e.route).map(e=>e.route);
          const journal=<T>(kind:'model'|'tool'|'read',execute:()=>Promise<T>)=>
            recovery?.journal?recovery.journal(prefix+n.id,kind,execute):execute();
          async function runAgent(definition:PortableAgent,args:unknown,chain:string[]):Promise<string>{
            if(chain.length>8)throw new Error('Child agent nesting limit');
            const selected=exact(definition.model);
            if(definition.tools.length&&!selected.chat)throw new Error('Model does not support tool calls');
            if(definition.reasoningEffort&&!selected.chat)throw new Error('Model does not support selecting a thinking level');
            return executePortableAgent(definition,args,async(messages,grants)=>{
              return journal('model',async()=>selected.chat?selected.chat(messages,grants,signal,definition.reasoningEffort):{content:await selected.complete({system:String(messages[0].content),prompt:String(messages[1].content)},signal)});
            },async(tool,parameters)=>{
              if(tool.kind==='agent'){
                const child=agent.library&&Object.prototype.hasOwnProperty.call(agent.library,tool.ref)?agent.library[tool.ref]:undefined;
                if(!child||chain.includes(tool.ref))throw new Error('Child agent unavailable or recursive');
                return runAgent(child,parameters,[...chain,tool.ref]);
              }
              if(tool.kind==='system'){
                const nested=dependencies[tool.ref];
                if(!nested)throw new Error('Agent workflow dependency missing');
                const result=await journal('tool',()=>executeRelease(nested,parameters,signal,id,undefined,undefined,model,undefined,dependencies,[...ancestors,graph.id],tools,snapshotInput));
                nestedChanges.push(...result.changeset??[]);
                return result.output;
              }
              const mode=guiToolMode(tool,parameters);
              const snapshotTool=tool.kind==='tool'&&['filesystem','documents','notes','memory','data'].includes(tool.ref);
              const invoke=async()=>{
                try{
                  const result=await external(tool,parameters,workspace,prefix+n.id);
                  const serialized=JSON.stringify(result??null);
                  if(!snapshotTool&&new TextEncoder().encode(serialized).length>96*1024)return {error:'Tool completed but its result exceeds the agent context budget.',actionCompleted:true,resultPreview:serialized.slice(0,16_000),hint:'Request a smaller read or a more limited result if more information is needed.'};
                  return result;
                }catch(error){
                  signal.throwIfAborted();
                  if(mode==='read'||mode&&error instanceof GuiActionRejected)return {error:(error instanceof Error?error.message:String(error)).slice(0,2000),actionCompleted:false};
                  throw error;
                }
              };
              // Rebuild private snapshot edits deterministically. External calls use the durable result.
              return snapshotTool?invoke():journal(mode==='read'?'read':'tool',invoke);
            },signal);
          }
          const text=await runAgent({...agent,instruction:agent.instruction+(routes.length?'\nReturn a JSON object with routes selected from '+JSON.stringify(routes):'')},value,[n.ref]);
          const allChanges=[...workspace.changes(),...nestedChanges];
          return allChanges.length?{output:text,mocuChangeset:allChanges}:text;
        }
        if(n.kind==='tool'&&n.ref==='model'){
          const args=textModelInput.parse(typeof value==='string'?JSON.parse(value):value);
          await begin(n,value);
          return exact(n.command!).complete(args,signal);
        }
        const workspace=createWorkspace(snapshotInput);
        await begin(n,value);
        const result=await external({kind:n.kind as PortableTool['kind'],ref:n.ref,command:n.command!},value,workspace,prefix+n.id);
        return workspace.changes().length?{output:result,mocuChangeset:workspace.changes()}:result;
      },
    });
    trace.status='completed';trace.output=diagnosticText(output);
    return {output:output??null,trace,...(changes.size?{changeset:[...changes.values()]}:{})};
  }catch(error){trace.status=signal.aborted?'cancelled':'failed';throw error;}
}
