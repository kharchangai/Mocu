import { describe,it,expect } from 'vitest';
import { createHash } from 'node:crypto';
import { Queue } from './queue';
import { encodeBase64 } from '../../src/runtime/sync/project';

describe('resumable content-addressed snapshots',()=>{
  it('resumes missing chunks, verifies full bytes and restricts blobs to a leased snapshot',()=>{
    const q=new Queue(':memory:');
    try{
      const data=Buffer.alloc(600_001);
      for(let index=0;index<data.length;index++)data[index]=index%251;
      const hash=createHash('sha256').update(data).digest('hex');
      expect(q.prepareBlob('owner',hash,data.length).missing).toEqual([0,1,2]);
      q.uploadBlobPart('owner',hash,1,encodeBase64(data.subarray(256*1024,512*1024)));
      expect(q.prepareBlob('owner',hash,data.length).missing).toEqual([0,2]);
      expect(()=>q.commitBlob('owner',hash)).toThrow('blob_hash_mismatch');
      for(const index of [0,2])q.uploadBlobPart('owner',hash,index,encodeBase64(data.subarray(index*256*1024,(index+1)*256*1024)));
      expect(q.commitBlob('owner',hash)).toEqual({hash});
      expect(q.prepareBlob('owner',hash,data.length).complete).toBe(true);
      expect(q.prepareBlob('other',hash,data.length).complete).toBe(false);
      expect(()=>q.commitSnapshot('other',[{path:'data.bin',encoding:'base64',hash}])).toThrow('blob_not_granted');
      const snapshot=q.commitSnapshot('owner',[{path:'data.bin',encoding:'base64',hash}]);
      const release=q.publish({id:'graph',name:'Read file',projectPath:'',nodes:[
        {id:'input',kind:'input',ref:'',title:'Input',x:0,y:0},
        {id:'read',kind:'tool',ref:'filesystem',command:'read',title:'Read',x:1,y:0},
      ],edges:[{from:'input',to:'read',kind:'flow'}]});
      expect(()=>q.submit({v:1,requestId:'bad',releaseId:release.id,snapshotId:snapshot.id,input:{path:'data.bin'}})).toThrow('large_snapshot_requires_workspace_mode');
      q.submit({v:1,requestId:'good',releaseId:release.id,snapshotId:snapshot.id,snapshotMode:'workspace',input:{path:'data.bin'}});
      const worker=q.authenticate(q.pair('worker','server').token)!;
      q.heartbeat(worker,['build.data.v1']);
      const claim=q.claim(worker)!;
      expect(claim.workspaceManifest).toEqual([{path:'data.bin',encoding:'base64',hash,size:data.length}]);
      const downloaded=Buffer.concat([0,1,2].map(index=>Buffer.from(q.workerBlob(claim.id,worker,claim.epoch,hash,index).data,'base64')));
      expect(downloaded.equals(data)).toBe(true);
      expect(()=>q.workerBlob(claim.id,worker,claim.epoch,'f'.repeat(64),0)).toThrow('blob_not_granted');
    }finally{q.close();}
  });
});
