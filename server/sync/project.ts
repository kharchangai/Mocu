import { existsSync, lstatSync, readFileSync, realpathSync, mkdirSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { dirname, resolve, relative, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Client } from '../../src/runtime/contracts/client';
import { synchronizeProject, validateRelativePath, type SnapshotFile, type ProjectHead } from '../../src/runtime/sync/project';

export const projectConfig=z.object({id:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/),root:z.string(),paths:z.array(z.string()).min(1).max(50),emitFileSignals:z.boolean().default(false)}).strict();
type Config=z.infer<typeof projectConfig>;
type FileState={hash:string;file:SnapshotFile};
type Journal={revision:number;files:Record<string,string>;events?:{id:string;type:'file.created'|'file.modified'|'file.deleted';time:number;origin:string;path:string;text:string;data:unknown}[];pending?:{revision:number;files:Record<string,string>;writes:{path:string;before:string|null;after:SnapshotFile|null}[]}};
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const bytes=(file:SnapshotFile)=>Buffer.from(file.content,file.encoding==='base64'?'base64':'utf8');
function checkedPath(root:string,path:string,createParents=false){
  validateRelativePath(path);
  const parts=path.split('/');
  let target=root;
  for(const [index,part] of parts.entries()){
    target=resolve(target,part);
    const rel=relative(root,target);
    if(rel==='..'||rel.startsWith('..'+sep))throw new Error('Path escaped approved root');
    if(existsSync(target)){
      const stat=lstatSync(target);
      if(stat.isSymbolicLink()||(index<parts.length-1&&!stat.isDirectory())||(index===parts.length-1&&!stat.isFile()))throw new Error('Linked or invalid project file: '+path);
    }else if(createParents&&index<parts.length-1)mkdirSync(target);
  }
  return target;
}
function readLocal(root:string,path:string):FileState|null{
  const target=checkedPath(root,path);
  if(!existsSync(target))return null;
  if(lstatSync(target).size>16*1024*1024)throw new Error('Project file too large');
  const data=readFileSync(target),text=data.toString('utf8');
  const utf8=Buffer.from(text,'utf8').equals(data);
  return {hash:digest(data),file:{path,encoding:utf8?'utf8':'base64',content:utf8?text:data.toString('base64')}};
}
function load(config:Config){
  const root=realpathSync(config.root);
  if(!lstatSync(root).isDirectory())throw new Error('Project root must be a directory');
  const storage=resolve(root,'.mocu','server-sync');
  for(const folder of [resolve(root,'.mocu'),storage]){
    if(existsSync(folder)&&(!lstatSync(folder).isDirectory()||lstatSync(folder).isSymbolicLink()))throw new Error('Unsafe project journal directory');
    mkdirSync(folder,{recursive:true});
  }
  const journalPath=resolve(storage,config.id+'.json');
  if(existsSync(journalPath)&&lstatSync(journalPath).isSymbolicLink())throw new Error('Unsafe project journal');
  const journal:Journal=existsSync(journalPath)?JSON.parse(readFileSync(journalPath,'utf8')):{revision:0,files:{}};
  const save=(value:Journal)=>{
    const temp=journalPath+'.'+randomUUID()+'.tmp';
    writeFileSync(temp,JSON.stringify(value),{flag:'wx',mode:0o600});
    renameSync(temp,journalPath);
  };
  return {root,storage,journal,save};
}
export async function pushProject(client:Client,config:Config){
  const {root,journal,save}=load(config);
  if(journal.pending)throw new Error('Finish pending project pull first');
  for(const event of journal.events??[]){await client.call('POST','/v1/client/signals',event);journal.events=journal.events?.filter(item=>item.id!==event.id);save(journal);}
  const states=config.paths.map(path=>readLocal(root,path)).filter((file):file is FileState=>!!file);
  const files=Object.fromEntries(states.map(state=>[state.file.path,state.hash]));
  if(journal.revision&&JSON.stringify(Object.entries(files).sort())===JSON.stringify(Object.entries(journal.files).sort())){
    const head=await client.call<ProjectHead|null>('GET','/v1/client/projects/'+config.id);
    if(head?.revision!==journal.revision)throw new Error('Remote project changed; pull before pushing');
    return head;
  }
  const head=await synchronizeProject(client,config.id,journal.revision,states.map(state=>state.file));
  const events:NonNullable<Journal['events']>=[];
  if(config.emitFileSignals&&journal.revision){
    for(const path of new Set([...Object.keys(files),...Object.keys(journal.files)])){
      const before=journal.files[path],after=files[path];
      if(before===after)continue;
      const type=after?before?'file.modified':'file.created':'file.deleted';
      events.push({id:'file-'+digest(Buffer.from(JSON.stringify([config.id,head.revision,path,type]))),type,time:Date.now(),origin:config.id,path:config.id,text:path,data:{path,snapshotId:head.snapshotId,hash:after??null}});
    }
  }
  save({revision:head.revision,files,events});
  let remaining=[...events];for(const event of events){await client.call('POST','/v1/client/signals',event);remaining=remaining.filter(item=>item.id!==event.id);save({revision:head.revision,files,events:remaining});}
  save({revision:head.revision,files});
  return head;
}
export async function pullProject(client:Client,config:Config){
  const {root,storage,journal,save}=load(config);
  const head=await client.call<ProjectHead|null>('GET','/v1/client/projects/'+config.id);
  if(!head)throw new Error('No remote project head');
  if(journal.pending&&journal.pending.revision!==head.revision)throw new Error('Remote head advanced during interrupted pull');
  const remote=await client.call<{files:(SnapshotFile&{hash:string})[]}>('GET','/v1/client/snapshots/'+head.snapshotId);
  const byPath=new Map(remote.files.map(file=>[file.path,file]));
  const conflicts:string[]=[];
  if(!journal.pending){
    const writes:NonNullable<Journal['pending']>['writes']=[];
    for(const path of new Set([...Object.keys(journal.files),...byPath.keys()])){
      if(!config.paths.includes(path)){conflicts.push(path);continue;}
      const current=readLocal(root,path)?.hash??null,base=journal.files[path]??null,next=byPath.get(path)?.hash??null;
      if(current===next||base===next)continue;
      if(current!==base){conflicts.push(path);continue;}
      const file=byPath.get(path);
      writes.push({path,before:base,after:file?{path,encoding:file.encoding,content:file.content}:null});
    }
    if(conflicts.length)return {status:'conflict',conflicts};
    journal.pending={revision:head.revision,files:Object.fromEntries(remote.files.map(file=>[file.path,file.hash])),writes};
    save(journal);
  }
  const pending=journal.pending;
  // Journal is durable before mutations. Every operation checks its base and can be replayed after interruption.
  for(const change of pending.writes){
    if(!config.paths.includes(change.path))throw new Error('Pending write outside approved files');
    const current=readLocal(root,change.path);
    const desired=change.after?digest(bytes(change.after)):null;
    if((current?.hash??null)===desired)continue;
    if((current?.hash??null)!==change.before)throw new Error('Local edit conflicts with pending pull: '+change.path);
    if(current){
      const backup=resolve(storage,'backup-'+current.hash);
      if(!existsSync(backup))writeFileSync(backup,bytes(current.file),{flag:'wx',mode:0o600});
    }
    const target=checkedPath(root,change.path,true);
    if(change.after){
      const temp=resolve(dirname(target),'.mocu-transfer-'+randomUUID());
      writeFileSync(temp,bytes(change.after),{flag:'wx'});
      renameSync(temp,target);
    }else if(existsSync(target))unlinkSync(target);
  }
  save({revision:pending.revision,files:pending.files});
  return {status:'applied',revision:pending.revision};
}
