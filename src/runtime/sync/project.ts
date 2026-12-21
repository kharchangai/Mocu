import { Client } from '../contracts/client';

export type SnapshotFile={path:string;encoding:'utf8'|'base64';content:string};
export type ProjectHead={snapshotId:string;revision:number};
export function validateRelativePath(path:string){
  if(path.length>256||path.split('/').some(part=>!part||part==='.'||part==='..'||!/^[A-Za-z0-9_. -]+$/.test(part)||['.git','.mocu','settings.json'].includes(part.toLowerCase())||part.toLowerCase().startsWith('.env')||/[. ]$/.test(part)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))
    throw new Error('Invalid project path: '+path);
  return path;
}
export async function synchronizeProject(client:Client,id:string,base:number,files:SnapshotFile[]):Promise<ProjectHead>{
  files.forEach(file=>validateRelativePath(file.path));
  const snapshot=await uploadSnapshot(client,files,'/v1/client');
  return client.call('PUT','/v1/client/projects',{id,base,snapshotId:snapshot.id});
}

export function encodeBase64(bytes:Uint8Array){const parts:string[]=[];for(let offset=0;offset<bytes.length;offset+=24576)parts.push(btoa(String.fromCharCode(...bytes.subarray(offset,offset+24576))));return parts.join('');}
export async function uploadSnapshot(client:Client,files:SnapshotFile[],prefix='/v1'):Promise<{id:string}>{
  if(files.length>50)throw new Error('Too many files in snapshot');
  const manifest:{path:string;encoding:'utf8'|'base64';hash:string}[]=[];
  for(const file of files){
    validateRelativePath(file.path);
    const data=file.encoding==='base64'?Uint8Array.from(atob(file.content),char=>char.charCodeAt(0)):new TextEncoder().encode(file.content);
    const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(data)))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
    const prepared=await client.call<{complete:boolean;missing:number[]}>('POST',prefix+'/blobs/prepare',{hash,size:data.length});
    if(!prepared.complete){
      for(const index of prepared.missing){
        const part=data.subarray(index*256*1024,(index+1)*256*1024);
        const encoded=encodeBase64(part);
        await client.call('PUT',prefix+'/blobs/part',{hash,index,data:encoded});
      }
      await client.call('POST',prefix+'/blobs/commit',{hash});
    }
    manifest.push({path:file.path,encoding:file.encoding,hash});
  }
  return client.call('POST',prefix+'/snapshots/commit',manifest);
}
