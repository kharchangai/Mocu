import { describe,it,expect } from 'vitest';
import { Queue } from './queue';
import { modelCapability } from '../worker/model';
import { nextCalendar,resolveWall } from '../../src/runtime/contracts/calendar';
import { resolvePolicy } from '../../src/runtime/contracts/policy';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const graph={id:'g',name:'Graph',projectPath:'',nodes:[
  {id:'in',kind:'input',ref:'',title:'Input',x:0,y:0},
  {id:'task',kind:'tool',ref:'data',command:'identity',title:'Task',x:1,y:0},
],edges:[{from:'in',to:'task',kind:'flow'}]};
describe('server calendar, policy, approvals and recovery',()=>{
  it('handles local DST gap and repeated hour deterministically',()=>{
    const zone='America/New_York';
    const gap=resolveWall(Date.UTC(2026,2,8,2,30),zone);
    expect(new Date(gap).toISOString()).toBe('2026-03-08T07:30:00.000Z');
    expect(new Date(resolveWall(Date.UTC(2026,10,1,1,30),zone)).toISOString()).toBe('2026-11-01T05:30:00.000Z');
    expect(new Date(nextCalendar(gap,{zone,frequency:'daily',hour:2,minute:30})).toISOString()).toBe('2026-03-09T06:30:00.000Z');
  });
  it('resolves default precedence and hard constraints, preserving original request identity after edits',()=>{
    expect(()=>resolvePolicy([{level:'global',id:'default',revision:1,definition:{hardKinds:['server']}}],{override:true},{mode:'desktop_only',deviceId:'d',strategy:'once'})).toThrow('policy_conflict');
    const q=new Queue(':memory:');
    try{
      const release=q.publish(graph);
      q.setPolicy('owner','global','default',0,{defaults:{mode:'auto',strategy:'once',prefer:'desktop'}});
      q.setPolicy('owner','system','g',0,{defaults:{mode:'server_only',strategy:'once'}});
      const request={v:1,requestId:'policy',releaseId:release.id,input:1,policyContext:{system:'g'}};
      const first=q.submit(request);
      expect(first.request.placement.mode).toBe('server_only');
      q.setPolicy('owner','system','g',1,{defaults:{mode:'auto',strategy:'once'}});
      expect(q.submit(request).id).toBe(first.id);
      expect(q.submit({...request,requestId:'new'}).request.placement.mode).toBe('auto');
      expect(()=>q.setPolicy('owner','system','g',0,{defaults:{mode:'server_only',strategy:'once'}})).toThrow('stale_revision');
    }finally{q.close();}
  });
  it('holds a model node for explicit input-bound approval and rejects mismatched execution',()=>{
    const q=new Queue(':memory:');
    try{
      const release=q.publish({...graph,nodes:[graph.nodes[0],{...graph.nodes[1],ref:'model',command:'fixture'}]});
      const worker=q.authenticate(q.pair('worker','server').token)!;
      q.heartbeat(worker,['build.data.v1',modelCapability('fixture')]);
      const run=q.submit({v:1,requestId:'approve',releaseId:release.id,input:{prompt:'test'},approval:'effectful'});
      const claim=q.claim(worker)!;
      expect(q.intent(claim.id,worker,claim.epoch,'task',{prompt:'test'})).toEqual({approved:false});
      expect(q.get(String(run.id)).status).toBe('waiting_approval');
      expect(q.claim(worker)).toBeNull();
      const approval=q.approvals()[0];
      q.resolveApproval(String(approval.id),'approve');
      const resumed=q.claim(worker)!;
      expect(()=>q.intent(resumed.id,worker,resumed.epoch,'task',{prompt:'changed'})).toThrow('approval_conflict');
      expect(q.intent(resumed.id,worker,resumed.epoch,'task',{prompt:'test'})).toEqual({approved:true});
      q.checkpoint(resumed.id,worker,resumed.epoch,'task',{step:{status:'done'},hasValue:true,value:'ok'});
      expect(q.finish(resumed.id,worker,resumed.epoch,'ok').status).toBe('succeeded');
    }finally{q.close();}
  });
  it('dispatches persisted custom signals once and transfers scoped schedule ownership idempotently',()=>{
    let now=100_000;const q=new Queue(':memory:',()=>now);
    try{
      const release=q.publish(graph);
      const request={v:1,requestId:'rule-template',releaseId:release.id,input:null};
      q.setRule('owner',{id:'rule',rule:{name:'Rule',source:'custom',action:'system',target:'g',mode:'active',filter:'match',cooldown:0},request});
      const event={id:'event-one',type:'custom',time:now,text:'match'};
      q.registerSignal('owner',event);
      expect(q.registerSignal('owner',event).duplicate).toBe(true);
      q.tick();q.tick();
      expect(q.list()).toHaveLength(1);
      expect(()=>q.registerSignal('owner',{...event,text:'different'})).toThrow('event_conflict');
      q.disableRule('owner','rule');
      q.registerSignal('owner',{...event,id:'event-two'});
      q.tick();expect(q.list()).toHaveLength(1);
      const client=q.authenticateClient(q.redeemPairing(q.createPairing({id:'c',scope:'p',role:'client',kind:'desktop',capabilities:['build.data.v1'],devices:['w']}).code).token)!;
      const published=q.clientPublish(client,graph);
      const scoped={...request,releaseId:published.id};
      const schedule=q.clientSchedule(client,'s',scoped,now+1000,60_000);
      now+=1000;q.tick();
      expect(q.clientRuns(client)).toHaveLength(1);
      expect(q.clientSchedule(client,'s',scoped,100_000+1000,60_000)).toEqual(schedule);
      expect(q.clientPause(client,schedule.id).next).toBe(now+60_000);
      expect(q.clientPause(client,schedule.id).next).toBe(now+60_000);
      now+=60_000;q.tick();expect(q.clientRuns(client)).toHaveLength(1);
    }finally{q.close();}
  });
  it('mediates an idempotent schedule creation using only the current release and active intent',()=>{
    let now=100_000;const q=new Queue(':memory:',()=>now);
    try{
      const release=q.publish({...graph,nodes:[graph.nodes[0],{...graph.nodes[1],ref:'schedule_action',command:'schedule_action'}]});
      const worker=q.authenticate(q.pair('worker','server').token)!;
      q.heartbeat(worker,['build.data.v1']);
      q.submit({v:1,requestId:'schedule-tool',releaseId:release.id,input:{}});
      const claim=q.claim(worker)!;
      const args={action:'create',next:now+60_001,intervalMs:null,input:{}};
      expect(()=>q.workerSchedule(claim.id,worker,claim.epoch,'task',args)).toThrow('missing_effect_intent');
      q.intent(claim.id,worker,claim.epoch,'task',args);
      const created=q.workerSchedule(claim.id,worker,claim.epoch,'task',args);
      expect(q.workerSchedule(claim.id,worker,claim.epoch,'task',args)).toEqual(created);
      expect(q.schedules()).toHaveLength(1);
      expect(()=>q.workerSchedule(claim.id,worker,claim.epoch,'task',{...args,releaseId:'other'})).toThrow('schedule_release_not_granted');
    }finally{q.close();}
  });
  it('backs up durable state and holds all active work after restore',()=>{
    const dir=mkdtempSync(join(tmpdir(),'mocu-recovery-'));
    const q=new Queue(join(dir,'source.sqlite'));
    try{
      const release=q.publish(graph),run=q.submit({v:1,requestId:'backup',releaseId:release.id,input:5});
      const backup=join(dir,'backup.sqlite');
      q.backup(backup);
      const restored=new Queue(backup);
      try{
        expect(restored.get(String(run.id)).status).toBe('queued');
        restored.prepareRestoredDatabase();
        expect(restored.get(String(run.id)).status).toBe('needs_review');
        expect(()=>restored.submit({v:1,requestId:'another',releaseId:release.id,input:1})).toThrow('recovery_hold');
        restored.resumeAfterRestore();
        expect(restored.submit({v:1,requestId:'another',releaseId:release.id,input:1}).status).toBe('queued');
      }finally{restored.close();}
    }finally{q.close();rmSync(dir,{recursive:true,force:true});}
  });
});
