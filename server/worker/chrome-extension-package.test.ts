import {describe,expect,it} from 'vitest';
import {createHash,createPublicKey,verify} from 'node:crypto';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable,Writable} from 'node:stream';
import JSZip from 'jszip';
import {packManagedBrowser,sendBrowserToken} from './chrome-extension-package';

function fields(bytes:Buffer){
  let offset=0;
  function variable(){let value=0,shift=0;while(true){const byte=bytes[offset++];value|=(byte&127)<<shift;if(!(byte&128))return value;shift+=7;}}
  const entries=new Map<number,Buffer>();
  while(offset<bytes.length){const tag=variable();expect(tag&7).toBe(2);const size=variable();entries.set(tag>>>3,bytes.subarray(offset,offset+size));offset+=size;}
  return entries;
}
describe('Google Chrome Stable managed companion',()=>{
  it('signs the real companion as CRX3, preserves its identity and changes its version only with code',async()=>{
    const dir=mkdtempSync(join(tmpdir(),'mocu-crx-'));
    try{
      const source=join(dir,'source');mkdirSync(source);
      const local='install-resources/extensions-default/mocu-browser-bridge/chrome-extension';
      for(const file of ['manifest.json','service-worker.js'])copyFileSync(join('server/gui-extension',file),join(source,file));
      for(const file of ['browser-actions.js','popup.html','popup.js'])copyFileSync(join(local,file),join(source,file));
      const key=join(dir,'key.pem'),state=join(dir,'browser-extension.json');
      const first=await packManagedBrowser(source,key,state,dir);
      const crx=readFileSync(join(dir,'browser-extension.crx'));
      expect(crx.subarray(0,4).toString()).toBe('Cr24');expect(crx.readUInt32LE(4)).toBe(3);
      const headerEnd=12+crx.readUInt32LE(8),header=fields(crx.subarray(12,headerEnd));
      const proof=fields(header.get(2)!),signed=header.get(10000)!,archive=crx.subarray(headerEnd);
      const publicKey=proof.get(1)!,id=fields(signed).get(1)!;
      expect(id).toEqual(createHash('sha256').update(publicKey).digest().subarray(0,16));
      const length=Buffer.alloc(4);length.writeUInt32LE(signed.length);
      expect(verify('sha256',Buffer.concat([Buffer.from('CRX3 SignedData\0'),length,signed,archive]),createPublicKey({key:publicKey,format:'der',type:'spki'}),proof.get(2)!)).toBe(true);
      const zip=await JSZip.loadAsync(archive);
      const manifest=JSON.parse(await zip.file('manifest.json')!.async('string'));
      expect(manifest.version).toBe(first.version);expect(manifest.permissions).toContain('nativeMessaging');
      expect(zip.file('token')).toBeNull();
      expect(JSON.parse(readFileSync(join(dir,'browser-external.json'),'utf8'))).toEqual({external_crx:'/opt/mocu/browser-extension.crx',external_version:first.version});
      expect(JSON.parse(readFileSync(join(dir,'browser-native.json'),'utf8')).allowed_origins).toEqual([`chrome-extension://${first.id}/`]);
      expect(await packManagedBrowser(source,key,state,dir)).toEqual(first);
      writeFileSync(join(source,'service-worker.js'),'// updated');
      const second=await packManagedBrowser(source,key,state,dir);
      expect(second.id).toBe(first.id);expect(second.version).not.toBe(first.version);
    }finally{rmSync(dir,{recursive:true,force:true});}
  });
  it('returns a native messaging token only to the registered Chrome extension origin',async()=>{
    const dir=mkdtempSync(join(tmpdir(),'mocu-native-'));
    try{
      const id='abcdefghijklmnopabcdefghijklmnop',token='a'.repeat(64),idFile=join(dir,'id'),tokenFile=join(dir,'token');writeFileSync(idFile,id);writeFileSync(tokenFile,token);
      const payload=Buffer.from(JSON.stringify({action:'token'}));const length=Buffer.alloc(4);length.writeUInt32LE(payload.length);
      let reply=Buffer.alloc(0);
      const output=new Writable({write(chunk,_encoding,callback){reply=Buffer.concat([reply,chunk]);callback();}});
      await expect(sendBrowserToken('chrome-extension://other/',{idFile,tokenFile,input:Readable.from([Buffer.concat([length,payload])]),output})).rejects.toThrow('Invalid browser extension origin');
      expect(reply.length).toBe(0);
      await sendBrowserToken(`chrome-extension://${id}/`,{idFile,tokenFile,input:Readable.from([length,payload]),output});
      expect(reply.readUInt32LE(0)).toBe(reply.length-4);expect(JSON.parse(reply.subarray(4).toString())).toEqual({token});
    }finally{rmSync(dir,{recursive:true,force:true});}
  });
});
