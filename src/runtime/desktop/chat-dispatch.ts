import { serverHostCapability, serverHostTools } from '../contracts/server-tools';
import { confirm } from '@tauri-apps/plugin-dialog';
import { listAvailableAgents } from '../../chat/agent/agent-loader';
import { readSettings } from '../../store';
import type { Connection } from '../sync/connection';
import type { ServerWorkerStatus } from '../contracts/server-status';
import { discoverFiles,taskSnapshot } from './task-files';
import { configureProject,projectMappings,syncSelectedProjects } from './project-sync';
import { pairedConnection } from './remote-sync';
import { collectPortableGraph } from './portable-resource';
import { agentKey,chatGraph, checkServer, selectedPath, type ChatResources } from './dispatch';

export async function resolveAgent(text:string,selected?:string){
  if(selected)return selected;
  const named=/(?:ایجنت|عامل|agent)\s+["'«@]?([\p{L}\d_.-]+)/iu.exec(text)?.[1];
  if(!named)return;
  const name=named;
  const agents=await listAvailableAgents();
  const agent=agents.find(a=>a.agentName.toLowerCase()===name.toLowerCase());
  if(!agent&&/[آ-ی]/.test(name)&&agentKey(name).length>=3){
    const matches=agents.filter(a=>agentKey(a.agentName)===agentKey(name));
    if(matches.length===1&&await confirm('Run the saved agent “'+matches[0].agentName+'” for “'+name+'”?'))return matches[0].agentName;
  }
  if(!agent)throw new Error('Choose a saved agent with /agent. No match for '+name);
  return agent.agentName;
}

export async function prepareChat(profile:Connection,root:string,id:string,text:string,resources:ChatResources,workers?:ServerWorkerStatus[]){
  const current=()=>projectMappings().find(m=>m.profileId===profile.id&&m.url===profile.url&&m.root===root&&(!m.backup||resources.live));
  let mapping=current();
  if(resources.live&&root){
    const reviewed=JSON.stringify(['mocu-backup-reviewed',profile.id,profile.url,root]);
    if(!mapping&&!localStorage.getItem(reviewed)){
      let files:string[]=[];
      try{files=await discoverFiles(root,'',true);}
      catch(error){
        if(!await confirm('Automatic project inventory unavailable: '+String(error)+' Continue with selected files only?'))throw error;
      }
      if(files.length&&await confirm('Keep these files backed up while PC + backup is enabled? Changes are copied to the server. Cancel uses only task-specific files.\n\n'+files.join('\n'))){
        configureProject(profile,'backup-'+crypto.randomUUID(),root,files,true);
        mapping=current();
      }
      localStorage.setItem(reviewed,'true');
    }
    if(mapping){
      await syncSelectedProjects(profile,mapping.id);
      mapping=current();
      if(!mapping?.head)throw new Error('Cannot start without a synchronized project snapshot.');
    }
  }
  if(mapping?.pending)throw new Error('Project sync is incomplete.');
  const paths=[...new Set(resources.files.map(f=>selectedPath(root,f)))];
  const inferred=mapping||paths.length?[]:await discoverFiles(root,text);
  const graph=chatGraph(id,text,resources,Boolean(paths.length||inferred.length||mapping?.head));
  const bundle=await collectPortableGraph(graph,{chatModel:resources.agent?undefined:(await readSettings()).expensiveModel,serverGui:profile.managed,serverOnly:profile.managed&&!resources.live});
  const assistant=bundle.graph.nodes.find(node=>node.id==='assistant')?.portableAgent;
  if(assistant){
    if(resources.model)assistant.model=resources.model;
    if(resources.reasoningEffort)assistant.reasoningEffort=resources.reasoningEffort;
  }
  // Chat selections are already encoded in the agent grants. They are not executable Build steps.
  bundle.graph.nodes=bundle.graph.nodes.filter(n=>['input','agent','system'].includes(n.kind));
  bundle.graph.edges=bundle.graph.edges.filter(e=>bundle.graph.nodes.some(n=>n.id===e.from));
  const preparedWorkers=await (await import('./extension-deployment')).prepareExtensions(profile,bundle,workers);
  if(!resources.agent&&!resources.live&&preparedWorkers){
    const agent=bundle.graph.nodes.find(node=>node.id==='assistant')?.portableAgent;
    if(agent){
      const candidates=preparedWorkers.filter(worker=>worker.kind==='server'&&!['revoked','unregistered'].includes(worker.state));
      const definitions=await Promise.all(serverHostTools.map(async tool=>({tool,capability:await serverHostCapability(tool)})));
      let best: typeof serverHostTools=[];
      for(const worker of candidates){
        try{await checkServer(bundle,[worker]);}catch{continue;}
        const available=definitions.filter(item=>worker.capabilities.includes(item.capability)).map(item=>item.tool);
        if(available.length>best.length)best=available;
      }
      agent.tools.push(...best.filter(tool=>!agent.tools.some(item=>item.ref===tool.ref&&item.command===tool.command)).slice(0,Math.max(0,32-agent.tools.length)));
      if(agent.tools.some(tool=>tool.ref==='server_info'))agent.instruction+=' You are executing through a personal server worker. Use available host tools to inspect the actual server and perform the requested work. Report observed results accurately.';
    }
  }
  if(!resources.live&&root){
    const {sharesFor}=await import('./live-shares');
    const normalized=root.replace(/\\/g,'/').replace(/\/$/,'').toLowerCase();
    const shares=sharesFor(profile).filter(share=>{const path=share.localPath.replace(/\\/g,'/').toLowerCase();return !share.paused&&(path===normalized||path.startsWith(normalized+'/'));});
    const agent=bundle.graph.nodes.find(node=>node.id==='assistant')?.portableAgent;
    if(agent&&shares.length)agent.instruction+='\nLive project shares (use the server path with host tools): '+JSON.stringify(shares.map(share=>({local:share.localPath,server:share.serverRoot+(share.fileName?'/'+share.fileName:''),direction:share.direction})));
  }
  await checkServer(bundle,preparedWorkers);
  let snapshotId=mapping?.head?.snapshotId;
  if(paths.length||inferred.length){
    const selected=resources.live&&mapping?[...new Set([...Object.keys(mapping.hashes),...paths])]:paths;
    snapshotId=await taskSnapshot(profile,root,selected,inferred);
  }
  if(pairedConnection()?.token!==profile.token)throw new Error('Server changed during preparation.');
  return {...bundle,snapshotId,project:mapping?.id};
}
