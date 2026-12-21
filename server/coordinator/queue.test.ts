import { describe, expect, it } from 'vitest';
import { Queue } from './queue';
import { modelCapability } from '../worker/model';
import { executeRelease } from '../worker/graph';
import { chooseWorker } from '../../src/runtime/contracts/execution';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const input = {id:'in',kind:'input',ref:'',title:'Input',x:0,y:0};
const condition = {id:'condition',kind:'condition',ref:'rule',title:'Check',x:0,y:0,rule:{op:'exists',path:'values'}};
const sum = {id:'sum',kind:'tool',ref:'data',command:'sum',title:'Sum',x:0,y:0};
const count = {...sum,id:'count',command:'count',title:'Count',input:'[]'};
const graph = {id:'demo',name:'Demo',projectPath:'',nodes:[input,condition,sum,count],edges:[
  {from:'in',to:'condition',kind:'flow'},
  {from:'condition',to:'sum',kind:'flow',branch:'yes',outputPath:'values'},
  {from:'condition',to:'count',kind:'flow',branch:'no'},
]};

describe('server coordinator',()=>{
  it('executes a conditional Build graph in Node and rejects unsupported host tools',async()=>{
    const signal = new AbortController().signal;
    expect((await executeRelease(graph,{values:[1,2,3]},signal,'test')).output).toBe(6);
    expect((await executeRelease(graph,{},signal,'test')).output).toBe(0);
    await expect(executeRelease({...graph,nodes:[input,condition,{...sum,ref:'terminal_executor'},count]}, {values:[1]}, signal,'test')).rejects.toThrow('Unsupported');
  });
  it('enforces placement and stable preference',()=>{
    const devices = [
      {id:'s',kind:'server' as const,capabilities:['build.data.v1']},
      {id:'d',kind:'desktop' as const,capabilities:['build.data.v1']},
    ];
    expect(chooseWorker({mode:'server_only',strategy:'once'},devices,['build.data.v1'])?.id).toBe('s');
    expect(chooseWorker({mode:'desktop_only',strategy:'once',deviceId:'unknown'},devices,[])).toBeUndefined();
    expect(chooseWorker({mode:'auto',strategy:'once',prefer:'desktop'},devices,[])?.id).toBe('d');
  });
  it('persists requests, fences stale leases, deduplicates results and receipts after restart',()=>{
    const dir=mkdtempSync(join(tmpdir(),'mocu-server-'));
    const path=join(dir,'queue.sqlite');
    let now=100_000;
    let q=new Queue(path,()=>now);
    try {
      const first=q.pair('first','server'),second=q.pair('second','server');
      let a=q.authenticate(first.token)!,b=q.authenticate(second.token)!;
      const release=q.publish(graph);
      const request={v:1,requestId:'same',releaseId:release.id,input:{values:[1,2]}};
      const run=q.submit(request);
      expect(q.submit(request).id).toBe(run.id);
      expect(()=>q.submit({...request,input:123})).toThrow('idempotency_conflict');
      q.heartbeat(a,['build.data.v1']);
      q.heartbeat(b,['build.data.v1']);
      const lease=q.claim(a)!;
      expect(q.claim(b)).toBeNull();
      q.checkpoint(lease.id,a,lease.epoch,'in',{step:{status:'done'},hasValue:true,value:{values:[1,2]}});
      q.close();
      q=new Queue(path,()=>now);
      a=q.authenticate(first.token)!; b=q.authenticate(second.token)!;
      now+=46_000;
      q.heartbeat(b,['build.data.v1']);
      const newLease=q.claim(b)!;
      expect(newLease.epoch).toBe(lease.epoch+1);
      expect(newLease.checkpoints).toHaveLength(1);
      expect(()=>q.checkpoint(lease.id,a,lease.epoch,'sum',{})).toThrow('lease_lost');
      expect(()=>q.finish(lease.id,a,lease.epoch,42)).toThrow('lease_lost');
      q.finish(newLease.id,b,newLease.epoch,3);
      expect(q.inbox()).toHaveLength(1);
      q.receipt(newLease.id); q.receipt(newLease.id);
      expect(q.inbox()).toHaveLength(0);
      expect(q.events(0).filter(event=>event.kind==='succeeded')).toHaveLength(1);
      q.revoke(b.id);
      expect(q.authenticate(second.token)).toBeUndefined();
    } finally {q.close();rmSync(dir,{recursive:true,force:true});}
  });
  it('keeps snapshots immutable, validates paths, and resumes completed graph steps',async()=>{
    const q=new Queue(':memory:');
    try {
      const first=q.publishSnapshot([{path:'data.json',encoding:'utf8',content:'[1,2]'}]);
      const again=q.publishSnapshot([{path:'data.json',encoding:'utf8',content:'[1,2]'}]);
      expect(first.id).toBe(again.id);
      expect(()=>q.publishSnapshot([{path:'../private',encoding:'utf8',content:'x'}])).toThrow('invalid_snapshot_path');
      expect(q.snapshot(first.id).files[0].content).toBe('[1,2]');
      const binary=q.publishSnapshot([{path:'data.bin',encoding:'base64',content:'AAEC/w=='}]);
      expect(q.snapshot(binary.id).files[0].content).toBe('AAEC/w==');
      expect(()=>q.publishSnapshot([{path:'CON.txt',encoding:'utf8',content:'x'}])).toThrow('invalid_snapshot_path');
      const checkpoints=new Map<string,{step:import('../../src/runtime/core/graph-trace').BuildRunStep;value:unknown}>();
      const signal=new AbortController().signal;
      await executeRelease(graph,{values:[1,2,3]},signal,'first',undefined,{
        checkpoint:async(id,step,value)=>{checkpoints.set(id,{step,value});},
      });
      const newCheckpoints:string[]=[];
      const resumed=await executeRelease(graph,{values:[1,2,3]},signal,'second',undefined,{
        restore:id=>checkpoints.get(id),
        checkpoint:async(id)=>{newCheckpoints.push(id);},
      });
      expect(resumed.output).toBe(6);
      expect(newCheckpoints).toEqual([]);
    } finally {q.close();}
  });
  it('executes pinned nested data releases and the shared call-return path',async()=>{
    const q=new Queue(':memory:');
    try{
      const child=q.publish(graph);
      const nested={id:'outer',name:'Outer',projectPath:'',nodes:[input,{...sum,kind:'system',ref:child.id,command:undefined}],edges:[{from:'in',to:'sum',kind:'flow'}]};
      const release=q.publish(nested);
      const {token}=q.pair('worker','server');
      const worker=q.authenticate(token)!;
      q.heartbeat(worker,['build.data.v1']);
      q.submit({v:1,requestId:'nested',releaseId:release.id,input:{values:[3,7]}});
      const claim=q.claim(worker)!;
      const signal=new AbortController().signal;
      expect((await executeRelease(claim.graph,claim.input,signal,claim.id,undefined,undefined,undefined,undefined,claim.dependencies)).output).toBe(10);
      const callGraph={id:'call',name:'Call',projectPath:'',nodes:[input,{...sum,command:'identity'},{...count,input:undefined}],edges:[{from:'in',to:'sum',kind:'flow'},{from:'sum',to:'count',kind:'call'}]};
      expect((await executeRelease(callGraph,[1,2,3],signal,'call')).output).toBe(3);
    }finally{q.close();}
  });
  it('uses the pinned model and holds ambiguous effects for review',async()=>{
    let now=100_000;
    const q=new Queue(':memory:',()=>now);
    const modelGraph={...graph,nodes:[input,{...sum,ref:'model',command:'mock-model'}],edges:[{from:'in',to:'sum',kind:'flow'}]};
    try {
      const release=q.publish(modelGraph);
      const {token}=q.pair('model-worker','server');
      const worker=q.authenticate(token)!;
      const run=q.submit({v:1,requestId:'model-run',releaseId:release.id,input:{prompt:'test'}});
      q.heartbeat(worker,['build.data.v1']);
      expect(q.claim(worker)).toBeNull();
      q.heartbeat(worker,['build.data.v1',modelCapability('mock-model')]);
      const claim=q.claim(worker)!;
      q.intent(claim.id,worker,claim.epoch,'sum');
      expect(()=>q.intent(claim.id,worker,claim.epoch,'sum')).toThrow('effect_already_started');
      now+=46_000;q.tick();
      expect(q.get(String(run.id)).status).toBe('needs_review');
      q.heartbeat(worker,['build.data.v1',modelCapability('mock-model')]);
      expect(q.claim(worker)).toBeNull();
      expect(q.abandon(String(run.id)).status).toBe('cancelled');
      const completed=await executeRelease(modelGraph,{prompt:'test'},new AbortController().signal,'local',undefined,undefined,{
        name:'mock-model',complete:async args=>'response:'+args.prompt,
      });
      expect(completed.output).toBe('response:test');
    } finally {q.close();}
  });
  it('registers schedule occurrences and ingress events transactionally',()=>{
    let now=100_000;
    const q=new Queue(':memory:',()=>now);
    try {
      const release=q.publish(graph);
      const request={v:1 as const,requestId:'prototype',releaseId:release.id,input:{values:[1]},placement:{mode:'server_only' as const,strategy:'once' as const}};
      q.schedule('daily',request,now,60_000);
      q.tick();q.tick();
      expect(q.list()).toHaveLength(1);
      now+=60_000;q.tick();
      expect(q.list()).toHaveLength(2);
      q.pauseSchedule('daily');now+=60_000;q.tick();
      expect(q.list()).toHaveLength(2);
      q.binding('webhook',request);
      expect(q.ingress('webhook','event-1',{values:[2]}).id).toBe(q.ingress('webhook','event-1',{values:[2]}).id);
      expect(q.list()).toHaveLength(3);
      expect(()=>q.ingress('webhook','event-1',{values:[3]})).toThrow('idempotency_conflict');
      q.disableBinding('webhook');
      expect(()=>q.ingress('webhook','event-2',{values:[3]})).toThrow('binding_not_found');
    } finally {q.close();}
  });
});
