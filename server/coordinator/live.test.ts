import {it,expect,vi} from 'vitest';
import {Queue} from './queue';
import {modelCapability,toolCapability} from '../worker/model';
import {agentJournal,type Progress} from '../../src/runtime/core/worker-loop';
import {executeRelease} from '../../src/runtime/core/portable-execution';

function setup(){
  let now=100000;
  const queue=new Queue(':memory:',()=>now);
  const pc=queue.authenticate(queue.pair('pc','desktop').token)!;
  const server=queue.authenticate(queue.pair('server','server').token)!;
  const capabilities=['build.data.v1',modelCapability('m'),toolCapability('extension','example','lookup')];
  queue.heartbeat(pc,capabilities);
  queue.heartbeat(server,capabilities);
  const graph={id:'work',name:'Task',projectPath:'',nodes:[
    {id:'in',kind:'input',ref:'',title:'Input',x:0,y:0},
    {id:'a',kind:'agent',ref:'any',title:'Agent',x:1,y:0,portableAgent:{
      model:'m',instruction:'Answer',tools:[{name:'read',kind:'extension',ref:'example',command:'lookup'}],
    }},
  ],edges:[{from:'in',to:'a',kind:'flow'}]};
  const code=queue.createPairing({id:'c',scope:'personal',role:'client',kind:'desktop',capabilities,devices:[pc.id,server.id]}).code;
  const client=queue.authenticateClient(queue.redeemPairing(code).token)!;
  const release=queue.clientPublish(client,graph);
  queue.clientSubmit(client,{v:1,requestId:'test',releaseId:release.id,input:'question',live:true,placement:{mode:'auto',prefer:'desktop',strategy:'once'}});
  expect(queue.claim(server)).toBeNull();
  const first=queue.claim(pc)!;
  queue.intent(first.id,pc,first.epoch,'a',null,true);
  return {queue,first,pc,server,client,disconnect:()=>{now+=46000;queue.heartbeat(server,capabilities);return queue.claim(server);}};
}
it('continues an agent after PC loss without repeating a completed extension or model turn',async()=>{
  const {queue,first,pc,server,client,disconnect}=setup();
  try{
    const reply={content:null,tool_calls:[{id:'one',type:'function',function:{name:'read',arguments:'{}'}}]};
    queue.agentProgress(first.id,pc,first.epoch,'a',0,'model',reply);
    queue.agentProgress(first.id,pc,first.epoch,'a',1,'begin',null);
    queue.agentProgress(first.id,pc,first.epoch,'a',1,'tool','already returned');
    const next=disconnect()!;
    expect(next.id).toBe(first.id);
    expect(()=>queue.agentProgress(first.id,pc,first.epoch,'a',2,'model',{})).toThrow();
    const journal=agentJournal(next.progress as Progress[],async e=>queue.agentProgress(next.id,server,next.epoch,e.nodeId,e.position,e.kind,e.value));
    const invoke=vi.fn();
    const chat=vi.fn(async()=>({content:'done'}));
    const result=await executeRelease(next.graph,next.input,new AbortController().signal,next.id,undefined,{
      journal,checkpoint:async(nodeId,step,value)=>queue.checkpoint(next.id,server,next.epoch,nodeId,{step,value,hasValue:true}),
    },{name:'m',complete:vi.fn(),chat},async nodeId=>{queue.intent(next.id,server,next.epoch,nodeId,null,true);},{},[],{capabilities:[],invoke});
    expect(invoke).not.toHaveBeenCalled();
    expect(chat).toHaveBeenCalledTimes(1);
    expect(chat).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({role:'tool',content:'"already returned"'})]),expect.anything(),expect.anything());
    queue.finish(next.id,server,next.epoch,result);
    expect(queue.clientRuns(client,true)[0]).toMatchObject({status:'succeeded',result:{output:'done'}});
  }finally{queue.close();}
});
it('does not repeat external operations with an unknown outcome',()=>{
  const {queue,first,pc,disconnect}=setup();
  try{
    queue.agentProgress(first.id,pc,first.epoch,'a',0,'begin',null);
    expect(disconnect()).toBeNull();
    expect(queue.get(first.id).status).toBe('needs_review');
  }finally{queue.close();}
});
