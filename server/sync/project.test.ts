import { describe,it,expect } from 'vitest';
import { createHash,randomBytes } from 'node:crypto';
import { mkdtempSync,writeFileSync,readFileSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { Queue } from '../coordinator/queue';
import { coordinator } from '../coordinator/http';
import { Client } from '../../src/runtime/contracts/client';
import { pushProject,pullProject,projectConfig } from './project';

describe('project file sync journal',()=>{
  it('applies version-matched changes and preserves divergent local text',async()=>{
    const root=mkdtempSync(join(tmpdir(),'mocu-sync-'));
    const queue=new Queue(':memory:');
    const server=coordinator(queue,randomBytes(32).toString('hex'));
    try{
      server.listen(0,'127.0.0.1');await once(server,'listening');
      const address=server.address();if(!address||typeof address==='string')throw new Error('No fixture server');
      const ticket=queue.createPairing({id:'client',role:'client',scope:'project',kind:'desktop',capabilities:['build.data.v1'],devices:['worker']});
      const client=new Client('http://127.0.0.1:'+address.port,queue.redeemPairing(ticket.code).token);
      const file=join(root,'report.txt');
      writeFileSync(file,'base');
      const config=projectConfig.parse({id:'report',root,paths:['report.txt']});
      const published=await pushProject(client,config);
      expect(published.revision).toBe(1);
      const snapshot=await client.call<{id:string}>('POST','/v1/client/snapshots',[{path:'report.txt',encoding:'utf8',content:'remote'}]);
      await client.call('PUT','/v1/client/projects',{id:'report',base:1,snapshotId:snapshot.id});
      expect(await pullProject(client,config)).toMatchObject({status:'applied',revision:2});
      expect(readFileSync(file,'utf8')).toBe('remote');
      const baseHash=createHash('sha256').update('base').digest('hex');
      expect(readFileSync(join(root,'.mocu','server-sync','backup-'+baseHash),'utf8')).toBe('base');
      writeFileSync(file,'local edit');
      const next=await client.call<{id:string}>('POST','/v1/client/snapshots',[{path:'report.txt',encoding:'utf8',content:'remote edit'}]);
      await client.call('PUT','/v1/client/projects',{id:'report',base:2,snapshotId:next.id});
      expect(await pullProject(client,config)).toEqual({status:'conflict',conflicts:['report.txt']});
      expect(readFileSync(file,'utf8')).toBe('local edit');
    }finally{
      await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});
      queue.close();rmSync(root,{recursive:true,force:true});
    }
  },15000);
});
