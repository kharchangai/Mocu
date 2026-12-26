import {it,expect,vi} from 'vitest';
import {Queue} from './queue';
import {modelCapability,toolCapability} from '../worker/model';
import {agentJournal,type Progress} from '../../src/runtime/core/worker-loop';
import {executeRelease} from '../../src/runtime/core/portable-execution';
import {GuiActionRejected,managedBrowserExtension} from '../../src/runtime/contracts/gui';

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
    queue.agentProgress(first.id,pc,first.epoch,'a',1,'begin',null);
    queue.agentProgress(first.id,pc,first.epoch,'a',1,'tool','already returned');
    queue.agentProgress(first.id,pc,first.epoch,'a',1,'tool','already returned');
    expect(()=>queue.agentProgress(first.id,pc,first.epoch,'a',1,'tool','different result')).toThrow('progress_conflict');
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
it('journals server-only browser agents and recovers from observation and pre-dispatch errors',async()=>{
  const queue=new Queue(':memory:');
  try{
    const worker=queue.authenticate(queue.pair('server','server').token)!;
    const tools=[{name:'read',kind:'extension' as const,ref:managedBrowserExtension,command:'readPage'},{name:'navigate',kind:'extension' as const,ref:managedBrowserExtension,command:'navigateTab'}];
    const capabilities=['build.data.v1',modelCapability('m'),...tools.map(tool=>toolCapability(tool.kind,tool.ref,tool.command))];
    queue.heartbeat(worker,capabilities);
    const client=queue.authenticateClient(queue.redeemPairing(queue.createPairing({id:'c',scope:'personal',role:'client',kind:'desktop',capabilities,devices:[worker.id]}).code).token)!;
    const graph={id:'browser-chat',name:'Browser chat',projectPath:'',nodes:[{id:'in',kind:'input',ref:'',title:'Input',x:0,y:0},{id:'a',kind:'agent',ref:'browser',title:'Agent',x:1,y:0,portableAgent:{model:'m',instruction:'Answer',tools}}],edges:[{from:'in',to:'a',kind:'flow'}]};
    const release=queue.clientPublish(client,graph);
    queue.clientSubmit(client,{v:1,requestId:'test',releaseId:release.id,input:'question',placement:{mode:'server_only',strategy:'once'}});
    const claim=queue.claim(worker)!;
    expect(claim.progress).toEqual([]);
    const journal=agentJournal(claim.progress as Progress[],async e=>queue.agentProgress(claim.id,worker,claim.epoch,e.nodeId,e.position,e.kind,e.value));
    const call=(name:string)=>({content:null,tool_calls:[{id:name,type:'function' as const,function:{name,arguments:'{}'}}]});
    const chat=vi.fn().mockResolvedValueOnce(call('read')).mockResolvedValueOnce(call('navigate')).mockResolvedValueOnce({content:'done'});
    const result=await executeRelease(claim.graph,claim.input,new AbortController().signal,claim.id,undefined,{journal,checkpoint:async(nodeId,step,value)=>queue.checkpoint(claim.id,worker,claim.epoch,nodeId,{step,value,hasValue:true})}, {name:'m',complete:vi.fn(),chat},async nodeId=>{queue.intent(claim.id,worker,claim.epoch,nodeId,null,true);},{},[],{capabilities,async invoke(_kind,_ref,command){if(command==='readPage')throw Error('Temporary read failure');throw new GuiActionRejected('Browser is reconnecting');}});
    expect(chat.mock.calls[2][0]).toEqual(expect.arrayContaining([expect.objectContaining({role:'tool',content:expect.stringContaining('Temporary read failure')}),expect.objectContaining({role:'tool',content:expect.stringContaining('Browser is reconnecting')})]));
    expect(queue.finish(claim.id,worker,claim.epoch,result).status).toBe('succeeded');
    queue.clientSubmit(client,{v:1,requestId:'unknown',releaseId:release.id,input:'question',placement:{mode:'server_only',strategy:'once'}});
    const next=queue.claim(worker)!;
    queue.intent(next.id,worker,next.epoch,'a',null,true);
    queue.agentProgress(next.id,worker,next.epoch,'a',0,'begin',null);
    expect(queue.finish(next.id,worker,next.epoch,null,'Browser action timed out')).toMatchObject({status:'needs_review',error:'ambiguous_effect — Browser action timed out'});
  }finally{queue.close();}
});

it('continues a legacy browser agent through more than 32 tool calls and 4 MiB of saved progress',async()=>{
  const queue=new Queue(':memory:');
  try{
    const worker=queue.authenticate(queue.pair('server','server').token)!;
    const tool={name:'read',kind:'extension' as const,ref:managedBrowserExtension,command:'readPage'};
    const capabilities=['build.data.v1',modelCapability('m'),toolCapability(tool.kind,tool.ref,tool.command)];
    queue.heartbeat(worker,capabilities);
    const client=queue.authenticateClient(queue.redeemPairing(queue.createPairing({id:'c',scope:'personal',role:'client',kind:'desktop',capabilities,devices:[worker.id]}).code).token)!;
    const graph={id:'long-browser-chat',name:'Browser task',projectPath:'',nodes:[{id:'in',kind:'input',ref:'',title:'Input',x:0,y:0},{id:'a',kind:'agent',ref:'browser',title:'Browser Use',x:1,y:0,portableAgent:{model:'m',instruction:'Answer',tools:[tool],maxTurns:8}}],edges:[{from:'in',to:'a',kind:'flow'}]};
    const release=queue.clientPublish(client,graph);
    queue.clientSubmit(client,{v:1,requestId:'long',releaseId:release.id,input:'Collect the results',placement:{mode:'server_only',strategy:'once'}});
    const claim=queue.claim(worker)!;
    const journal=agentJournal(claim.progress as Progress[],async e=>queue.agentProgress(claim.id,worker,claim.epoch,e.nodeId,e.position,e.kind,e.value));
    let calls=0;
    const chat=vi.fn(async()=>{
      if(calls===70){
        expect(queue.clientStatus(client).runs[0]).toMatchObject({status:'running',agentName:'Browser Use',agentToolCalls:70});
        return {content:'Collected all 70 results'};
      }
      return {content:null,tool_calls:[{id:'read-'+calls,type:'function' as const,function:{name:'read',arguments:'{}'}}]};
    });
    const invoke=vi.fn(async()=>({page:++calls,text:'a'.repeat(64*1024)}));
    const result=await executeRelease(claim.graph,claim.input,new AbortController().signal,claim.id,undefined,{journal,checkpoint:async(nodeId,step,value)=>queue.checkpoint(claim.id,worker,claim.epoch,nodeId,{step,value,hasValue:true})},{name:'m',complete:vi.fn(),chat},async nodeId=>{queue.intent(claim.id,worker,claim.epoch,nodeId,null,true);},{},[],{capabilities,invoke});
    expect(invoke).toHaveBeenCalledTimes(70);
    expect(chat).toHaveBeenCalledTimes(71);
    expect(queue.finish(claim.id,worker,claim.epoch,result)).toMatchObject({status:'succeeded',result:{output:'Collected all 70 results'}});
  }finally{queue.close();}
});
