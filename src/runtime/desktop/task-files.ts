import { confirm } from '@tauri-apps/plugin-dialog';
import { readDir,lstat } from '@tauri-apps/plugin-fs';
import { join } from '@tauri-apps/api/path';
import type { Connection } from '../sync/connection';
import { uploadSnapshot,validateRelativePath } from '../sync/project';
import { desktopClient,pairedConnection } from './remote-sync';
import { readProjectFile } from './project-sync';

export function candidatePaths(text:string){
  const paths=new Set<string>();
  for(const match of text.matchAll(/(?:^|[\s"'(@=])((?:[a-z0-9_-]+\/)*[a-z0-9_-]+(?:\.[a-z0-9_-]+)+|(?:[a-z0-9_-]+\/)+)(?=$|[\s"',):،؟!])/gi)){
    const path=match[1].replace(/\/$/,'');
    if(safeCandidate(path))paths.add(path);
    if(paths.size>=50)break;
  }
  return [...paths];
}
function safeCandidate(path:string){
  try{validateRelativePath(path);}catch{return false;}
  return !/(?:^|\/)(?:\.|node_modules(?:\/|$)|target(?:\/|$)|dist(?:\/|$)|id_rsa|id_ed25519)|secret|password|credential|token|private|\.pem$|\.key$|\.pfx$|\.p12$/i.test(path);
}

// Only expand explicit relative names. Never crawl the whole repository or follow links.
export async function discoverFiles(root:string,text:string,inventory=false){
  const files=new Set<string>();
  const candidates=candidatePaths(text);
  if(!root||!inventory&&!candidates.length)return [];
  const stat=await lstat(root);
  if(stat.isSymlink||!stat.isDirectory)throw new Error('Unsafe project root');
  let visits=0;
  async function visit(dir:string,parts:string[],prefix:string,depth:number):Promise<void>{
    if(++visits>250||depth>12)throw new Error('Select a smaller project folder.');
    const entries=await readDir(dir);
    for(const entry of entries){
      if(parts.length&&entry.name!==parts[0]||entry.isSymlink)continue;
      const path=prefix+entry.name;
      if(!safeCandidate(path))continue;
      if(entry.isDirectory){
        const child=await join(dir,entry.name);
        if(!(await lstat(child)).isSymlink)await visit(child,parts.slice(1),path+'/',depth+1);
      }else if(entry.isFile&&parts.length<=1&&/\.(?:md|txt|csv|ts|tsx|js|jsx|py|rs|go|java|html|css|json|yaml|yml|xml|sql)$/i.test(path)){
        files.add(path);
        if(files.size>50)throw new Error('Select at most 50 project files.');
      }
    }
  }
  if(inventory)await visit(root,[],'',0);
  else for(const path of candidates)await visit(root,path.split('/'),'',0);
  return [...files].sort();
}
export async function taskSnapshot(profile:Connection,root:string,paths:string[],inferred:string[]){
  const all=[...new Set([...paths,...inferred])];
  if(all.length>50)throw new Error('Select at most 50 project files.');
  if(inferred.some(path=>!paths.includes(path))&&!await confirm('Send these project files to your server for this task?\n\n'+all.join('\n')))throw new Error('File transfer cancelled.');
  const files=[];
  let bytes=0;
  for(const path of all){
    const entry=await readProjectFile(root,path);
    if(!entry)throw new Error('Missing file '+path);
    bytes+=new TextEncoder().encode(entry.file.content).length;
    if(bytes>32*1024*1024)throw new Error('Select a smaller set of files.');
    files.push(entry.file);
  }
  if(pairedConnection()?.token!==profile.token)throw new Error('Server changed during preparation.');
  return (await uploadSnapshot(desktopClient(profile),files,'/v1/client')).id;
}
