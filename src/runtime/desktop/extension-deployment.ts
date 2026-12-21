import {managedBrowserCommands,managedBrowserExtension} from '../contracts/gui';
import {lstat,readDir,readFile} from '@tauri-apps/plugin-fs';
import {join} from '@tauri-apps/api/path';
import {scanInstalledExtensions} from '../../extensions/services/extension-scanner';
import {resolveExtensionConfig} from '../../extensions/services/extension-config';
import type {InstalledExtension} from '../../extensions/types/extension';
import type {System} from '../core/graph';
import type {Connection} from '../sync/connection';
import {encodeBase64} from '../sync/project';
import {extensionInstallCapability,extensionPackageLimit,extensionPackagePart,extensionPackageSchema,portableExtensionPath,type ExtensionPackage,type ExtensionDeployment} from '../contracts/extension-package';
import type {ServerStatus,ServerWorkerStatus} from '../contracts/server-status';
import {desktopClient} from './remote-sync';

type Bundle={graph:System;dependencies:Record<string,System>};
const graphs=(bundle:Bundle)=>[bundle.graph,...Object.values(bundle.dependencies)];

async function packageFiles(root:string){
  const files:ExtensionPackage['files']=[];
  let total=0;
  async function visit(dir:string,prefix:string){
    for(const entry of (await readDir(dir)).sort((a,b)=>a.name.localeCompare(b.name))){
      const path=prefix+entry.name;
      if(!portableExtensionPath(path)||['.cache','coverage','target','venv'].includes(entry.name.toLowerCase()))continue;
      if(entry.isSymlink)continue;
      const absolute=await join(dir,entry.name);
      const stat=await lstat(absolute);
      if(stat.isSymlink)continue;
      if(stat.isDirectory)await visit(absolute,path+'/');
      else if(stat.isFile){
        total+=Math.ceil(stat.size/3)*4;
        if(files.length>=5000||total>extensionPackageLimit)throw Error('Extension source package exceeds the upload limit.');
        files.push({path,content:encodeBase64(await readFile(absolute))});
      }
    }
  }
  if((await lstat(root)).isSymlink)throw Error('Extension root cannot be a symbolic link');
  await visit(root,'');
  return files;
}

async function makePackage(extension:InstalledExtension,commands:string[],agents:ExtensionPackage['agents']){
  const {manifest}=extension;
  const config=await resolveExtensionConfig(manifest);
  const missing=manifest.config?.filter(field=>field.required&&String(config[field.key]??'').trim()==='');
  if(missing?.length)throw Error('Extension '+manifest.name+' needs configuration: '+missing.map(field=>field.label).join(', '));
  const entry=manifest.entry.replace(/\\/g,'/').replace(/^\.\//,'');
  return extensionPackageSchema.parse({id:manifest.id,runtime:manifest.runtime,entry,commands,
    agentsAccess:manifest.permissions?.includes('agents.invoke')??false,permissions:manifest.permissions??[],config,agents,files:await packageFiles(extension.path)});
}

export async function prepareExtensions(profile:Connection,bundle:Bundle,workers?:ServerWorkerStatus[]){
  const required=new Map<string,Set<string>>();
  const add=(ref:string,command:string)=>{
    const commands=required.get(ref)??new Set<string>();commands.add(command);required.set(ref,commands);
  };
  const agentDefinitions=new Map<string,ExtensionPackage['agents'][number]>();
  const collectAgent=(name:string,agent:NonNullable<System['nodes'][number]['portableAgent']>)=>{
    agentDefinitions.set(name,{name,model:agent.model,instruction:[agent.instruction,...agent.skills.map(skill=>skill.content)].join('\n\n')});
    for(const tool of agent.tools)if(tool.kind==='extension')add(tool.ref,tool.command);
  };
  for(const graph of graphs(bundle))for(const node of graph.nodes){
    if(node.kind==='extension'&&node.command)add(node.ref,node.command);
    if(node.portableAgent){
      collectAgent(node.ref,node.portableAgent);
      for(const [name,agent] of Object.entries(node.portableAgent.library??{}))collectAgent(name,agent);
    }
  }
  if(profile.managed&&required.has(managedBrowserExtension)){
    const commands=required.get(managedBrowserExtension)!;
    if([...commands].some(command=>!managedBrowserCommands.some(supported=>supported===command)))throw Error('The managed browser stays connected automatically. Use its browser commands instead of stopping the bridge.');
    const capabilities=await Promise.all([...commands].map(async command=>{
      const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['extension',managedBrowserExtension,command]))));
      return 'tool.'+Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
    }));
    workers??=(await desktopClient(profile).call<ServerStatus>('GET','/v1/client/status')).workers;
    if(!workers.some(worker=>worker.kind==='server'&&['ready','busy'].includes(worker.state)&&capabilities.every(capability=>worker.capabilities.includes(capability))))throw Error('The managed browser is unavailable. Update the VPS from Server and wait for Browser to be ready.');
    required.delete(managedBrowserExtension);
  }
  if(!required.size)return workers;
  const client=desktopClient(profile);
  const grant=await client.call<{capabilities:string[]}>('GET','/v1/client/me');
  if(!grant.capabilities.includes(extensionInstallCapability))throw Error('Update the managed server or ask its owner to enable extension installation for this connection.');
  const installed=await scanInstalledExtensions();
  const versions=new Map<string,string>();
  for(const [ref,commands] of required){
    const extension=installed.find(item=>item.manifest.id===ref);
    if(!extension||[...commands].some(command=>!extension.manifest.commands?.some(c=>c.id===command)))throw Error('Missing installed extension or command: '+ref);
    const agents=extension.manifest.permissions?.includes('agents.invoke')
      ? [...agentDefinitions.values()].sort((a,b)=>a.name.localeCompare(b.name))
      : [];
    const pkg=await makePackage(extension,extension.manifest.commands!.map(command=>command.id).sort(),agents);
    const data=new TextEncoder().encode(JSON.stringify(pkg));
    if(data.length>extensionPackageLimit)throw Error('Extension '+ref+' exceeds the package size limit.');
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');
    const prefix='/v1/client';
    const prepared=await client.call<{complete:boolean;missing:number[]}>('POST',prefix+'/blobs/prepare',{hash,size:data.length});
    if(!prepared.complete){
      for(const index of prepared.missing)await client.call('PUT',prefix+'/blobs/part',{hash,index,data:encodeBase64(data.subarray(index*extensionPackagePart,(index+1)*extensionPackagePart))});
      await client.call('POST',prefix+'/blobs/commit',{hash});
    }
    const result=await client.call<{ref:string}>('POST',prefix+'/extensions/deploy',{hash});
    versions.set(ref,result.ref);
  }
  // Keep the installed version on the immutable release so an update cannot change a running job.
  const rewrite=(source:System)=>{
    const graph=structuredClone(source);
    for(const node of graph.nodes){
      if(node.kind==='extension')node.ref=versions.get(node.ref)??node.ref;
      if(node.portableAgent)for(const agent of [node.portableAgent,...Object.values(node.portableAgent.library??{})])
        for(const tool of agent.tools)if(tool.kind==='extension')tool.ref=versions.get(tool.ref)??tool.ref;
    }
    return graph;
  };
  bundle.graph=rewrite(bundle.graph);
  bundle.dependencies=Object.fromEntries(Object.entries(bundle.dependencies).map(([id,graph])=>[id,rewrite(graph)]));
  const needed=await Promise.all([...required].flatMap(([ref,commands])=>[...commands].map(async command=>{
      const bytes=new TextEncoder().encode(JSON.stringify(['extension',versions.get(ref),command]));
      return 'tool.'+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    })));
  const deadline=Date.now()+5*60*1000;
  while(Date.now()<deadline){
    const statuses=await Promise.all([...versions.values()].map(ref=>client.call<ExtensionDeployment[]>('POST','/v1/client/extensions/status',{ref})));
    if(statuses.some(items=>items.length===0||items.every(item=>item.status==='failed')))
      throw Error('Server extension installation failed: '+statuses.flat().filter(item=>item.error).map(item=>item.error).join('; '));
    const status=await client.call<ServerStatus>('GET','/v1/client/status');

    if(status.workers.some(w=>w.kind==='server'&&['ready','busy'].includes(w.state)&&needed.every(capability=>w.capabilities.includes(capability))))return status.workers;
    await new Promise(resolve=>setTimeout(resolve,1500));
  }
  throw Error('Server is still preparing extension dependencies. Retry when the worker is ready.');
}
