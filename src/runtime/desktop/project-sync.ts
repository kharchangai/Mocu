import { exists,lstat,readFile,writeFile,mkdir,rename,remove } from '@tauri-apps/plugin-fs';
import { join,dirname } from '@tauri-apps/api/path';
import { validateRelativePath,synchronizeProject,encodeBase64,type ProjectHead,type SnapshotFile } from '../sync/project';
import type { Connection } from '../sync/connection';
import { desktopClient } from './remote-sync';

type Mapping={backup?:boolean;id:string;profileId:string;url:string;root:string;paths:string[];head?:ProjectHead;hashes:Record<string,string>;pending?:{head:ProjectHead;hashes:Record<string,string>;changes:{path:string;before:string|null;after:SnapshotFile|null}[]}};
const key='mocu-server-projects-v1';
export function projectMappings():Mapping[]{
  try{return JSON.parse(localStorage.getItem(key)??'[]');}catch{return [];}
}
function save(mapping:Mapping){
  localStorage.setItem(key,JSON.stringify([...projectMappings().filter(item=>item.id!==mapping.id||item.profileId!==mapping.profileId||item.url!==mapping.url),mapping]));
}
export function configureProject(profile:Connection,id:string,root:string,paths:string[],backup=false){
  if(!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(id)||!root.trim()||!paths.length||paths.length>50)throw new Error('Enter project ID, approved root and relative files');
  paths=paths.map(validateRelativePath);
  const old=projectMappings().find(item=>item.id===id&&item.profileId===profile.id&&item.url===profile.url);
  if(old&&old.root!==root)throw new Error('Project root changed; use a new project ID');
  save({...old,backup,id,profileId:profile.id,url:profile.url,root,paths,hashes:old?.hashes??{}});
}
export function disableProject(profile:Connection,id:string){
  localStorage.setItem(key,JSON.stringify(projectMappings().filter(item=>item.id!==id||item.profileId!==profile.id||item.url!==profile.url)));
}
const decode=(file:SnapshotFile)=>file.encoding==='base64'?Uint8Array.from(atob(file.content),ch=>ch.charCodeAt(0)):new TextEncoder().encode(file.content);
async function digest(bytes:Uint8Array){
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(bytes)))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
}
async function target(root:string,path:string,parents=false){
  const rootStat=await lstat(root);
  if(!rootStat.isDirectory||rootStat.isSymlink)throw new Error('Unsafe project root');
  const parts=validateRelativePath(path).split('/');
  let file=root;
  for(const [index,part] of parts.entries()){
    file=await join(file,part);
    if(await exists(file)){
      const stat=await lstat(file);
      if(stat.isSymlink||(index===parts.length-1?!stat.isFile:!stat.isDirectory))throw new Error('Unsafe project path '+path);
    }else if(parents&&index<parts.length-1)await mkdir(file);
  }
  return file;
}
export async function readProjectFile(root:string,path:string){
  const file=await target(root,path);
  if(!await exists(file))return null;
  if((await lstat(file)).size>16*1024*1024)throw new Error('Project file too large');
  const bytes=await readFile(file),hash=await digest(bytes);
  const text=new TextDecoder('utf-8',{fatal:false}).decode(bytes);
  const encoded=new TextEncoder().encode(text),utf8=encoded.length===bytes.length&&encoded.every((byte,index)=>byte===bytes[index]);
  return {hash,file:{path,encoding:utf8?'utf8' as const:'base64' as const,content:utf8?text:encodeBase64(bytes)}};
}
let syncChain:Promise<void>=Promise.resolve();
export function syncSelectedProjects(profile:Connection,only?:string){
  const next=syncChain.then(()=>synchronize(profile,only));
  syncChain=next.catch(()=>{});
  return next;
}
async function synchronize(profile:Connection,only?:string){
  const client=desktopClient(profile);
  for(const mapping of projectMappings().filter(item=>item.profileId===profile.id&&item.url===profile.url&&(!only||item.id===only))){
    const enabled=()=>!mapping.backup||localStorage.getItem(JSON.stringify(['mocu-project-live-v1',profile.id,profile.url,mapping.root]))==='true';
    if(!enabled())continue;
    const remote=await client.call<ProjectHead|null>('GET','/v1/client/projects/'+mapping.id);
    const local=new Map<string,Awaited<ReturnType<typeof readProjectFile>>>();
    for(const path of mapping.paths)local.set(path,await readProjectFile(mapping.root,path));
    if(mapping.pending){
      if(remote?.revision!==mapping.pending.head.revision)throw new Error('Project changed during pending pull');
      await finishPull(mapping);
      continue;
    }
    const hashes=Object.fromEntries([...local].flatMap(([path,state])=>state?[[path,state.hash]]:[]));
    if(remote?.revision!==(mapping.head?.revision)){
      if(mapping.backup)throw new Error('Backup version conflict. Local files were not overwritten.');
      if(!remote)throw new Error('Remote project head disappeared');
      const snapshot=await client.call<{files:(SnapshotFile&{hash:string})[]}>('GET','/v1/client/snapshots/'+remote.snapshotId);
      const files=new Map(snapshot.files.map(file=>[file.path,file]));
      const changes:NonNullable<Mapping['pending']>['changes']=[];
      for(const path of new Set([...Object.keys(mapping.hashes),...files.keys()])){
        if(!mapping.paths.includes(path))throw new Error('Remote path outside approved list: '+path);
        const before=mapping.hashes[path]??null,current=hashes[path]??null,after=files.get(path)?.hash??null;
        if(current===after||before===after)continue;
        if(before!==current)throw new Error('Project conflict: '+path);
        const file=files.get(path);
        changes.push({path,before,after:file?{path,encoding:file.encoding,content:file.content}:null});
      }
      mapping.pending={head:remote,hashes:Object.fromEntries(snapshot.files.map(file=>[file.path,file.hash])),changes};
      save(mapping);await finishPull(mapping);continue;
    }
    if(mapping.head&&JSON.stringify(Object.entries(hashes).sort())===JSON.stringify(Object.entries(mapping.hashes).sort()))continue;
    if(!enabled())continue;
    const head=await synchronizeProject(client,mapping.id,mapping.head?.revision??0,[...local.values()].flatMap(state=>state?[state.file]:[]));
    if(enabled())save({...mapping,head,hashes});
  }
}
async function finishPull(mapping:Mapping){
  const pending=mapping.pending!;
  const backupRoot=await join(mapping.root,'.mocu');
  if(await exists(backupRoot)){const stat=await lstat(backupRoot);if(stat.isSymlink||!stat.isDirectory)throw new Error('Unsafe project backup folder');}
  else await mkdir(backupRoot);
  const directory=await join(backupRoot,'server-sync-backups');
  if(await exists(directory)){const stat=await lstat(directory);if(stat.isSymlink||!stat.isDirectory)throw new Error('Unsafe backup folder');}
  else await mkdir(directory);
  for(const change of pending.changes){
    if(!mapping.paths.includes(change.path))throw new Error('Pending path outside approved files');
    const current=await readProjectFile(mapping.root,change.path);
    const bytes=change.after?decode(change.after):null;
    const desired=bytes?await digest(bytes):null;
    if((current?.hash??null)===desired)continue;
    if((current?.hash??null)!==change.before)throw new Error('Project conflict during pull: '+change.path);
    if(current){
      const backup=await join(directory,current.hash);
      if(await exists(backup)){const stat=await lstat(backup);if(stat.isSymlink||!stat.isFile)throw new Error('Unsafe backup path');}
      else await writeFile(backup,decode(current.file),{createNew:true});
    }
    const file=await target(mapping.root,change.path,true);
    if(bytes){
      const temp=await join(await dirname(file),'.mocu-transfer-'+crypto.randomUUID());
      await writeFile(temp,bytes,{createNew:true});
      await rename(temp,file);
    }else if(await exists(file))await remove(file);
  }
  save({...mapping,head:pending.head,hashes:pending.hashes,pending:undefined});
}
