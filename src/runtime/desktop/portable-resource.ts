import {managedBrowserExtension,serverDesktopTool,serverVisionTool} from '../contracts/gui';
import { serverTerminalTool } from '../contracts/server-tools';
import { listAvailableAgents } from '../../chat/agent/agent-loader';
import { loadSkillContentByName } from '../../chat/components/skills/selected-skill-loader';
import { scanInstalledExtensions } from '../../extensions/services/extension-scanner';
import { readSettings } from '../../store';
import { loadSystems } from '../../build/storage';
import type { Node,System } from '../core/graph';
import type { PortableAgent,PortableTool } from '../contracts/portable';
import {isProviderTool,providerToolDefinition} from './provider-tool-package';

const unique=(values:string[])=>[...new Set(values)];

export async function collectPortableGraph(root:System, options:{chatModel?:string;defaultModel?:boolean;serverGui?:boolean;serverOnly?:boolean}={}):Promise<{graph:System;dependencies:Record<string,System>}>{
  const [agents,extensions,settings]=await Promise.all([listAvailableAgents(),scanInstalledExtensions(),readSettings()]);
  const systems=loadSystems();
  const dependencies:Record<string,System>=Object.create(null);
  async function packAgent(node:Node,graph:System,chain:string[]=[]):Promise<PortableAgent>{
    if(chain.includes(node.ref)||chain.length>=8)throw new Error('Circular child agent dependency '+node.ref);
    const agent=node.id==='assistant'&&options.chatModel&&node.ref==='chat'
      ? {agentName:'chat',mainInstruction:'You are Mocu. Respond to the last user message using the supplied conversation. For project files, use only approved snapshot tools. Use only explicitly granted tools.',tools:[],skills:[],extensions:[],agents:[],toolSelectionConfigured:true,llm:options.chatModel}
      : agents.find(item=>item.agentName===node.ref);
    if(!agent)throw new Error('Missing saved agent '+node.ref);
    if(!node.canvasCapabilities&&!agent.toolSelectionConfigured&&agent.tools.length)throw new Error('Configure explicit tools for '+agent.agentName+' before server publication');
    const connected=graph.edges.filter(e=>e.kind==='capability'&&e.to===node.id).map(e=>graph.nodes.find(item=>item.id===e.from)!);
    const include=(kind:Node['kind'],existing:string[])=>unique([...(node.canvasCapabilities?[]:existing),...connected.filter(item=>item.kind===kind).map(item=>item.ref)]);
    const tools:PortableTool[]=[];
    const add=(kind:PortableTool['kind'],ref:string,command:string,description:string)=>{
        if(!tools.some(tool=>tool.kind===kind&&tool.ref===ref&&tool.command===command)){
          const name='tool_'+(tools.length+1);
          tools.push(kind==='tool'&&isProviderTool(ref,command)?providerToolDefinition(ref,name):{name,kind,ref,command,description});
        }
    };
    for(const name of include('tool',agent.tools)){
      const explicit=connected.filter(item=>item.kind==='tool'&&item.ref===name&&item.command);
      if(explicit.length){explicit.forEach(item=>add('tool',name,item.command!,item.title));continue;}
      if(name==='load_skill'||name==='find_relevant_skills')continue;
      if(name==='desktop_vision_action'){tools.push({...serverVisionTool,name:'tool_'+(tools.length+1)});continue;}
      if(name==='terminal_executor'){tools.push({...serverTerminalTool,name:'tool_'+(tools.length+1)});continue;}
      if(['filesystem','documents','notes','memory'].includes(name)){
        for(const command of ['list','read','write','delete'])add('tool',name,command,'Snapshot file '+command+'; writes require expectedHash and produce a changeset');
      }else add('tool',name,name,'Approved '+name+' host adapter');
    }
    for(const ref of include('extension',agent.extensions)){
      const matches=extensions.filter(item=>item.manifest.name.toLowerCase()===ref.toLowerCase());
      const extension=extensions.find(item=>item.manifest.id===ref)??(matches.length===1?matches[0]:undefined);
      if(!extension)throw new Error('Missing extension '+ref);
      const explicit=connected.filter(item=>item.kind==='extension'&&item.ref===ref&&item.command);
      if(options.serverOnly&&extension.manifest.id==='com.mocu.windows-app-status'&&!explicit.length){
        tools.push({...serverDesktopTool,name:'tool_'+(tools.length+1)});continue;
      }
      for(const command of extension.manifest.commands??[]){
        if(options.serverGui&&extension.manifest.id===managedBrowserExtension&&command.id==='stopBridge'&&!explicit.some(item=>item.command==='stopBridge'))continue;
        if(!explicit.length||explicit.some(item=>item.command===command.id))add('extension',extension.manifest.id,command.id,[extension.manifest.name,command.id,command.title,command.description].filter(Boolean).join(' · ').slice(0,2000));
      }
    }
    for(const item of connected.filter(item=>item.kind==='mcp')){
      if(!item.command)throw new Error('MCP grant needs a specific tool command');
      add('mcp',item.ref,item.command,item.title);
    }
    const library:NonNullable<PortableAgent['library']>=Object.create(null);
    for(const name of include('agent',agent.agents)){
      const childNode=connected.find(item=>item.kind==='agent'&&item.ref===name)??{id:'child-'+name,kind:'agent' as const,ref:name,title:name,x:0,y:0};
      const child=await packAgent(childNode,graph,[...chain,node.ref]);
      const {library:children,...definition}=child;
      Object.assign(library,children??{});
      library[name]=definition;
      add('agent',name,'run','Delegate a task to '+name);
    }
    for(const system of connected.filter(item=>item.kind==='system')){
      add('system',system.ref,'run','Execute '+system.title);
    }
    const skills=await Promise.all(include('skill',agent.skills).map(async name=>{
      const content=await loadSkillContentByName(name);
      if(!content)throw new Error('Missing skill '+name);
      return {name,content};
    }));
    return {model:agent.llm??settings.expensiveModel,instruction:agent.mainInstruction,tools,skills,library};
  }
  async function pack(graph:System,ancestors:string[]):Promise<System>{
    if(ancestors.includes(graph.id)||ancestors.length>=8)throw new Error('Circular or deeply nested workflow');
    const nodes=await Promise.all(graph.nodes.map(async node=>{
      if(node.kind==='agent')return {...node,portableAgent:await packAgent(node,graph)};
      if(node.kind==='system'){
        const nested=systems.find(item=>item.id===node.ref);
        if(!nested)throw new Error('Missing nested workflow '+node.ref);
        dependencies[node.ref]=await pack(nested,[...ancestors,graph.id]);
      }
      if(node.kind==='decision'&&!node.command&&options.defaultModel)return {...node,command:settings.expensiveModel};
      if(node.kind==='decision'&&!node.command)throw new Error('Set an exact server model on the Decision card');
      return node;
    }));
    // Capability-only cards are included in the agent definition above.
    const retained=nodes.filter(n=>!['skill','extension','mcp','tool'].includes(n.kind)||
      !graph.edges.some(e=>e.from===n.id&&e.kind==='capability')||
      graph.edges.some(e=>e.kind!=='capability'&&(e.from===n.id||e.to===n.id)));
    const ids=new Set(retained.map(n=>n.id));
    return {...graph,projectPath:'',nodes:retained,edges:graph.edges.filter(e=>ids.has(e.from)&&ids.has(e.to))};
  }
  return {graph:await pack(root,[]),dependencies};
}
