import type { System } from '../core/graph';
import { builtinTool, portableAgentSchema } from '../contracts/portable';
import type { ServerWorkerStatus } from '../contracts/server-status';
import { validateRelativePath } from '../sync/project';

export type ChatResources={live?:boolean;agent?:string;systems?:string[];skills:string[];extensions:string[];files:string[]};
// Cross-script hints always require a user-confirmed match.
export function agentKey(value:string){
  const letters:Record<string,string>={ت:'t',ط:'t',ل:'l',گ:'g',ک:'k',ك:'k',ر:'r',م:'m',ن:'n',ب:'b',پ:'p',د:'d',س:'s',ص:'s',ث:'s',ز:'z',ذ:'z',ف:'f',چ:'ch',ج:'j',ه:'h',خ:'kh',ش:'sh',ق:'gh',غ:'gh',و:'v',ی:'y'};
  return [...value.toLowerCase()].map(c=>letters[c]??c).join('').replace(/[^a-z0-9]|[aeiou]/g,'').replace(/(.)\1+/g,'$1');
}
export function serverIntent(text:string){
  const t=text.trim().toLowerCase().replace(/ي/g,'ی').replace(/ك/g,'ک');
  if(/^\/server(?:\s|$)/.test(t))return true;
  if(/[?؟]|\b(?:don't|not|never|how|why|avoid|explain|disable|without)\b|نکن|نشه|نشود|نفرست|نذار|نده(?:\s|$)|نمی|چطور|چگونه|توضیح|بدون سرور/.test(t))return false;
  return /(?:روی|رو|تو(?:ی)?|به|در)\s*سرور/.test(t)&&/اجرا|انجام|منتقل|انتقال|بفرست|ادامه|بذار|فعال|راه[ ‌]?اندازی/.test(t)
    || /^(?:please\s+)?(?:run|execute|move|send|continue|deploy|start|transfer)\b.*\b(?:on|to)\s+(?:(?:my|the|personal|mocu)\s+)*server\b/.test(t);
}
export function longTask(text:string){
  return /طول (?:می[ ‌]?کشه|بکشه|می[ ‌]?کشد)|طولانی|تمام شب|چند ساعت|overnight|long[- ]running|(?:may|might|will) take (?:a while|hours|a long time)/i.test(text);
}
export function selectedPath(root:string,path:string){
  const prefix=root.replace(/\\/g,'/').replace(/\/+$/,'')+'/';
  const file=path.replace(/\\/g,'/');
  if(!root.trim()||!file.startsWith(prefix))throw new Error('Choose a file inside this project.');
  return validateRelativePath(file.slice(prefix.length));
}
export function chatGraph(id:string,text:string,resources:ChatResources,workspace:boolean):System{
  const graph:System={id:'chat-'+id,name:'Chat · '+text.replace(/\s+/g,' ').slice(0,60),projectPath:'',nodes:[
    {id:'input',kind:'input',ref:'',title:'Chat history',x:0,y:0},
    {id:'assistant',kind:'agent',ref:resources.agent??'chat',title:resources.agent??'Assistant',x:1,y:0},
  ],edges:[{from:'input',to:'assistant',kind:'flow'}]};
  const add=(kind:'skill'|'extension'|'tool'|'system',ref:string,command?:string)=>{
    const from='resource-'+graph.nodes.length;
    graph.nodes.push({id:from,kind,ref,title:command?'Snapshot file '+command:ref,x:0,y:0,command});
    graph.edges.push({from,to:'assistant',kind:'capability'});
  };
  resources.systems?.forEach(ref=>add('system',ref));
  resources.skills.forEach(ref=>add('skill',ref));
  resources.extensions.forEach(ref=>add('extension',ref));
  if(workspace&&!resources.agent)for(const command of ['list','read'])add('tool','filesystem',command);
  return graph;
}
async function capability(prefix:string,value:string){
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
  return prefix+'.'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
export async function checkServer(bundle:{graph:System;dependencies:Record<string,System>},workers?:ServerWorkerStatus[],allowReduced?:(tools:string[])=>boolean | Promise<boolean>){
  const required=new Map<string,string>([['build.data.v1','Build']]);
  const model=async (name:string)=>required.set(await capability('model',name),name);
  async function tool(kind:string,ref:string,command:string){
    if(['agent','system'].includes(kind)||kind==='tool'&&builtinTool(ref,command))return;
    required.set(await capability('tool',JSON.stringify([kind,ref,command])),ref+'/'+command);
  }
  for(const graph of [bundle.graph,...Object.values(bundle.dependencies)])for(const node of graph.nodes){
    if(node.placement?.mode==='desktop_only')throw new Error('Desktop-only step: '+node.title);
    if(node.portableAgent){
      const root=portableAgentSchema.parse(node.portableAgent);
      for(const agent of [root,...Object.values(root.library??{})]){
        await model(agent.model);
        for(const t of agent.tools)await tool(t.kind,t.ref,t.command);
      }
    }else if(node.kind==='decision'||node.kind==='tool'&&node.ref==='model')await model(node.command!);
    else if(['extension','tool','mcp'].includes(node.kind))await tool(node.kind,node.ref,node.command!);
  }
  if(!workers)return;
  const serverWorkers=workers.filter(w=>w.kind==='server'&&!['revoked','unregistered'].includes(w.state));
  const missing=serverWorkers
    .map(w=>[...required].filter(([key])=>!w.capabilities.includes(key)).map(([,label])=>label)).sort((a,b)=>a.length-b.length)[0];
  if(allowReduced&&missing?.length&&serverWorkers.length){
    const removed=new Set<string>();
    for(const graph of [bundle.graph,...Object.values(bundle.dependencies)])for(const node of graph.nodes){
      if(!node.portableAgent)continue;
      for(const agent of [node.portableAgent,...Object.values(node.portableAgent.library??{})]){
        agent.tools=agent.tools.filter(t=>{
          if(t.kind!=='tool'||builtinTool(t.ref,t.command)||!missing.includes(t.ref+'/'+t.command))return true;
          removed.add(t.ref);
          return false;
        });
      }
    }
    if(removed.size){
      await checkServer(bundle,workers);
      if(!await allowReduced([...removed]))throw new Error('Cancelled. No job was submitted.');
      return;
    }
  }
  if(!missing||missing.length)throw new Error('Server needs '+(missing??[...required.values()]).join(', ')+'. Check the connected worker in Server.');
}
