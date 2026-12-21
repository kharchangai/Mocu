import { Client } from '../../src/runtime/contracts/client';
import { sendOutbox } from '../../src/runtime/sync/connection';
import type { System } from '../../src/runtime/core/graph';
import { describe,it,expect } from 'vitest';
import { Queue } from './queue';
import { executeRelease } from '../worker/graph';
import { modelCapability,toolCapability } from '../worker/model';

const input={id:'in',kind:'input',ref:'',title:'Input',x:0,y:0};
const tool={id:'task',kind:'tool',ref:'data',command:'identity',title:'Task',x:1,y:0};
const graph={id:'root',name:'Root',projectPath:'',nodes:[input,tool],edges:[{from:'in',to:'task',kind:'flow'}]};
const signal=new AbortController().signal;
describe('paired scoped server and headless runtime',()=>{
  it('redeems expiring codes once, restricts capabilities and isolates resources and receipts',()=>{
    let now=100_000;const queue=new Queue(':memory:',()=>now);
    try{
      const ticket=queue.createPairing({id:'worker',role:'worker',scope:'default',kind:'server',capabilities:['build.data.v1'],devices:[]});
      const worker=queue.authenticate(queue.redeemPairing(ticket.code).token)!;
      expect(()=>queue.redeemPairing(ticket.code)).toThrow('invalid_pairing');
      queue.heartbeat(worker,['build.data.v1','unapproved']);
      expect(queue.devices()[0].capabilities).toEqual(['build.data.v1']);
      const pair=(id:string,scope:string)=>{
        const code=queue.createPairing({id,scope,role:'client',kind:'desktop',capabilities:['build.data.v1'],devices:['worker']}).code;
        return queue.authenticateClient(queue.redeemPairing(code).token)!;
      };
      const a=pair('a','project-a'),b=pair('b','project-b');
      const release=queue.clientPublish(a,graph);
      const request={v:1,requestId:'same',releaseId:release.id,input:42};
      expect(()=>queue.clientSubmit(b,request)).toThrow('resource_not_granted');
      const run=queue.clientSubmit(a,request);
      expect(queue.clientSubmit(a,request).id).toBe(run.id);
      expect(queue.clientRuns(b)).toHaveLength(0);
      expect(()=>queue.clientSubmit(a,{...request,placement:{mode:'desktop_only',deviceId:'other'}})).toThrow('device_not_granted');
      const lease=queue.claim(worker)!;
      queue.finish(lease.id,worker,lease.epoch,42);
      expect(queue.clientRuns(a,true)).toHaveLength(1);
      expect(()=>queue.clientReceipt(b,String(run.id))).toThrow('run_not_found');
      queue.clientReceipt(a,String(run.id));
      expect(queue.clientRuns(a,true)).toHaveLength(0);
      const expiring=queue.createPairing({id:'old',scope:'x',role:'client',kind:'desktop',capabilities:['build.data.v1'],devices:['worker']});
      now+=600_001;
      expect(()=>queue.redeemPairing(expiring.code)).toThrow('invalid_pairing');
    }finally{queue.close();}
  });
  it('revokes a scoped resource and fences a previously leased run',()=>{
    const q=new Queue(':memory:');
    try{
      const client=q.authenticateClient(q.redeemPairing(q.createPairing({id:'c',scope:'project',role:'client',kind:'desktop',capabilities:['build.data.v1'],devices:['w']}).code).token)!;
      const snapshot=q.clientSnapshot(client,[{path:'data.txt',encoding:'utf8',content:'data'}]);
      const release=q.clientPublish(client,graph);
      const worker=q.authenticate(q.pair('w','server').token)!;
      q.heartbeat(worker,['build.data.v1']);
      const run=q.clientSubmit(client,{v:1,requestId:'revoke',releaseId:release.id,snapshotId:snapshot.id,input:null});
      const claim=q.claim(worker)!;
      q.revokeResource('project','snapshot',snapshot.id);
      expect(q.get(String(run.id)).status).toBe('cancelled');
      expect(()=>q.finish(claim.id,worker,claim.epoch,1)).toThrow('lease_lost');
      expect(()=>q.clientGetSnapshot(client,snapshot.id)).toThrow('resource_not_granted');
    }finally{q.close();}
  });
  it('executes model agents with only declared tools and pins nested effect checkpoints',async()=>{
    const queue=new Queue(':memory:');
    try{
      const agent={...tool,kind:'agent',ref:'Agent',command:undefined,portableAgent:{
        model:'fixture',instruction:'Answer',skills:[],tools:[{name:'sum',kind:'tool',ref:'data',command:'sum'}],maxTurns:3,
      }};
      const child=queue.publish({...graph,id:'child',nodes:[input,agent]});
      const root=queue.publish({...graph,nodes:[input,{...tool,kind:'system',ref:child.id,command:undefined}]});
      const worker=queue.authenticate(queue.pair('worker','server').token)!;
      queue.heartbeat(worker,['build.data.v1',modelCapability('fixture')]);
      queue.submit({v:1,requestId:'nested-agent',releaseId:root.id,input:'sum two numbers'});
      const claim=queue.claim(worker)!;
      let calls=0;
      const result=await executeRelease(claim.graph,claim.input,signal,claim.id,undefined,{
        checkpoint:async(nodeId,step,value)=>queue.checkpoint(claim.id,worker,claim.epoch,nodeId,{step,hasValue:true,value}),
      },{name:'fixture',complete:async()=>'',chat:async messages=>{
        calls++;
        return calls===1?{content:null,tool_calls:[{id:'one',type:'function',function:{name:'sum',arguments:'[4,5]'}}]}:{content:'answer '+messages.at(-1)?.content};
      }},async nodeId=>{queue.intent(claim.id,worker,claim.epoch,nodeId);},claim.dependencies);
      expect(result.output).toBe('answer 9');
      expect(queue.finish(claim.id,worker,claim.epoch,result).status).toBe('succeeded');
      expect(queue.events(0).some(event=>event.kind==='effect_intent'&&event.payload.nodeId==='task/task')).toBe(true);
      await expect(executeRelease({...graph,nodes:[input,agent]},'x',signal,'denied',undefined,undefined,{
        name:'fixture',complete:async()=>'',chat:async()=>({content:null,tool_calls:[{id:'bad',type:'function',function:{name:'unapproved',arguments:'{}'}}]}),
      })).rejects.toThrow('Unapproved');
    }finally{queue.close();}
  });
  it('never sends an unapproved host tool to a worker and produces file changes without disk writes',async()=>{
    const queue=new Queue(':memory:');
    try{
      const release=queue.publish({...graph,nodes:[input,{...tool,ref:'terminal_executor',command:'approved'}]});
      const worker=queue.authenticate(queue.pair('worker','server').token)!;
      queue.heartbeat(worker,['build.data.v1']);
      queue.submit({v:1,requestId:'terminal',releaseId:release.id,input:{}});
      expect(queue.claim(worker)).toBeNull();
      queue.heartbeat(worker,['build.data.v1',toolCapability('tool','terminal_executor','approved')]);
      expect(queue.claim(worker)).not.toBeNull();
      const model={...tool,ref:'filesystem',command:'write',input:'{"path":"report.txt","content":"report","expectedHash":null}'};
      const result=await executeRelease({...graph,nodes:[input,model]}, {},signal,'files');
      expect(result.changeset).toEqual([{path:'report.txt',baseHash:null,file:{path:'report.txt',encoding:'utf8',content:'report'}}]);
    }finally{queue.close();}
  });
  it('uses optimistic project revisions and refuses conflicting result application',()=>{
    const q=new Queue(':memory:');
    try{
      const client=q.authenticateClient(q.redeemPairing(q.createPairing({id:'client',scope:'scope',role:'client',kind:'desktop',capabilities:['build.data.v1'],devices:['worker']}).code).token)!;
      const snapshot=q.clientSnapshot(client,[{path:'report.txt',encoding:'utf8',content:'base'}]);
      expect(q.updateProject(client,'project',0,snapshot.id).revision).toBe(1);
      const updated=q.clientSnapshot(client,[{path:'report.txt',encoding:'utf8',content:'local edit'}]);
      expect(()=>q.updateProject(client,'project',0,updated.id)).toThrow('project_conflict');
      const release=q.clientPublish(client,graph);
      const worker=q.authenticate(q.pair('worker','server').token)!;
      q.heartbeat(worker,['build.data.v1']);
      const run=q.clientSubmit(client,{v:1,requestId:'change',releaseId:release.id,snapshotId:snapshot.id,input:{}});
      const claim=q.claim(worker)!;
      q.finish(claim.id,worker,claim.epoch,{output:'ok',changeset:[{path:'report.txt',baseHash:snapshot.manifest[0].hash,file:{path:'report.txt',encoding:'utf8',content:'remote edit'}}]});
      q.updateProject(client,'project',1,updated.id);
      expect(q.applyChanges(client,'project',String(run.id))).toMatchObject({status:'conflict',conflicts:['report.txt']});
      expect(q.projectHead(client,'project')?.snapshotId).toBe(updated.id);
    }finally{q.close();}
  });
});

// Exercise the real scoped coordinator validation and deduplication without a network dependency.
it('delivers an old oversized queued chat to the coordinator twice with one run', async () => {
  const queue=new Queue(':memory:');
  try {
    const workerTicket=queue.createPairing({id:'worker',role:'worker',scope:'personal',kind:'server',capabilities:['build.data.v1'],devices:[]});
    queue.redeemPairing(workerTicket.code);
    const ticket=queue.createPairing({id:'client',role:'client',scope:'personal',kind:'desktop',capabilities:['build.data.v1'],devices:['worker']});
    const grant=queue.authenticateClient(queue.redeemPairing(ticket.code).token)!;
    const client=new Client('http://127.0.0.1:8787','',async (url,init)=>{
      const body=JSON.parse(String(init?.body));
      return Response.json(String(url).endsWith('/releases')?queue.clientPublish(grant,body):queue.clientSubmit(grant,body));
    });
    const entry={id:'old-chat',connectionId:'client',url:'http://127.0.0.1:8787',graph:graph as System,dependencies:{},input:[{role:'assistant',content:'x'.repeat(9_000_000)},{role:'user',content:'recent'}],placement:{mode:'server_only' as const,strategy:'once' as const},target:{chatId:'chat',projectPath:''}};
    const first=await sendOutbox(client,entry);
    const repeat=await sendOutbox(client,entry);
    expect(first.id).toBe(repeat.id);
    expect(queue.clientRuns(grant)).toHaveLength(1);
  } finally { queue.close(); }
});
