import { afterEach, describe, expect, it, vi } from 'vitest';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { Queue } from './queue';
import { coordinator } from './http';
import { uploadSnapshot } from '../../src/runtime/sync/project';
import { Client } from '../../src/runtime/contracts/client';
import { workerLoop } from '../worker/loop';
import {runWorkerLoop} from '../../src/runtime/core/worker-loop';
import { modelCapability } from '../worker/model';
import type { ServerStatus } from '../../src/runtime/contracts/server-status';

async function listen(server: Server) {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address();
  if (!address||typeof address==='string') throw new Error('Missing fixture address');
  return 'http://127.0.0.1:'+address.port;
}
async function close(server:Server) {
  await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});
}
afterEach(()=>vi.unstubAllEnvs());

describe('coordinator HTTP and worker',()=>{
  it('includes every active scoped job even when more than 50 are queued',()=>{
    const queue=new Queue(':memory:');
    try{
      const worker=queue.authenticate(queue.pair('worker','server').token)!;
      const capabilities=['build.data.v1'];queue.heartbeat(worker,capabilities);
      const client=queue.authenticateClient(queue.redeemPairing(queue.createPairing({id:'client',scope:'personal',role:'client',kind:'desktop',capabilities,devices:[worker.id]}).code).token)!;
      const release=queue.clientPublish(client,{id:'work',name:'Work',projectPath:'',nodes:[{id:'in',kind:'input',ref:'',title:'Input',x:0,y:0},{id:'data',kind:'tool',ref:'data',command:'identity',title:'Data',x:1,y:0}],edges:[{from:'in',to:'data',kind:'flow'}]});
      for(let index=0;index<55;index++)queue.clientSubmit(client,{v:1,requestId:'queued-'+index,releaseId:release.id,input:index});
      const status=queue.clientStatus(client);
      expect(status.counts.queued).toBe(55);
      expect(status.runs.filter(run=>run.status==='queued')).toHaveLength(55);
    }finally{queue.close();}
  });
  it('allows a paired client to monitor and cancel a running server agent, interrupting its model call',async()=>{
    const queue=new Queue(':memory:');
    const server=coordinator(queue,randomBytes(32).toString('hex'));
    const stop=new AbortController();
    let running:Promise<void>|undefined;
    try{
      const url=await listen(server);
      const workerToken=queue.pair('cancel-worker','server').token;
      const capabilities=['build.data.v1',modelCapability('fixture')];
      const token=queue.redeemPairing(queue.createPairing({id:'cancel-client',scope:'personal',role:'client',kind:'desktop',capabilities,devices:['cancel-worker']}).code).token;
      const client=new Client(url,token);
      const release=await client.call<{id:string}>('POST','/v1/client/releases',{id:'cancel-agent',name:'Browser task',projectPath:'',nodes:[{id:'in',kind:'input',ref:'',title:'Input',x:0,y:0},{id:'a',kind:'agent',ref:'browser',title:'Browser Use',x:1,y:0,portableAgent:{model:'fixture',instruction:'Work',tools:[],skills:[]}}],edges:[{from:'in',to:'a',kind:'flow'}]});
      const run=await client.call<{id:string}>('POST','/v1/client/runs',{v:1,requestId:'long-work',releaseId:release.id,input:'Work',placement:{mode:'server_only',strategy:'once'}});
      let aborted=false;
      const chat=vi.fn(async(_messages,_grants,signal:AbortSignal)=>new Promise<{content:string}>((_,reject)=>{
        const abort=()=>{aborted=true;reject(signal.reason);};
        if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});
      }));
      running=runWorkerLoop(new Client(url,workerToken),stop.signal,capabilities,{name:'fixture',complete:vi.fn(),chat});
      await vi.waitFor(()=>expect(chat).toHaveBeenCalledTimes(1),{timeout:5000});
      expect((await client.call<ServerStatus>('GET','/v1/client/status')).runs[0]).toMatchObject({id:run.id,status:'running',agentName:'Browser Use'});
      await client.call('POST',`/v1/client/runs/${run.id}/cancel`);
      await vi.waitFor(()=>expect(aborted).toBe(true),{timeout:7000});
      expect((await client.call<ServerStatus>('GET','/v1/client/status')).runs[0]).toMatchObject({id:run.id,status:'cancelled'});
      expect(chat).toHaveBeenCalledTimes(1);
    }finally{stop.abort();await running;await close(server);queue.close();}
  },15000);
  it('reports live worker and execution state only within the paired client scope',async()=>{
    let now=100_000;
    const queue=new Queue(':memory:',()=>now);
    const owner=randomBytes(32).toString('hex');
    const server=coordinator(queue,owner);
    try{
      const url=await listen(server);
      const worker=queue.authenticate(queue.pair('visible-worker','server').token)!;
      const privateWorker=queue.authenticate(queue.pair('private-worker','server').token)!;
      queue.heartbeat(worker,['build.data.v1','extra.private']);
      queue.heartbeat(privateWorker,['build.data.v1']);
      const pair=(id:string)=>{
        const code=queue.createPairing({id,scope:id,role:'client',kind:'desktop',capabilities:['build.data.v1'],devices:[worker.id,'not-registered']}).code;
        const token=queue.redeemPairing(code).token;
        return {api:new Client(url,token),grant:queue.authenticateClient(token)!};
      };
      const first=pair('first'),other=pair('other');
      const status=()=>first.api.call<ServerStatus>('GET','/v1/client/status');
      const ready=await status();
      expect(ready.workers).toMatchObject([{id:worker.id,state:'ready',capabilities:['build.data.v1']},{id:'not-registered',state:'unregistered'}]);
      expect(ready.workers.some(device=>device.id===privateWorker.id)).toBe(false);
      const release=queue.clientPublish(first.grant,{id:'work',name:'Private workflow',projectPath:'',nodes:[{id:'in',kind:'input',ref:'',title:'Input',x:0,y:0},{id:'data',kind:'tool',ref:'data',command:'identity',title:'Data',x:0,y:0}],edges:[{from:'in',to:'data',kind:'flow'}]});
      queue.clientSubmit(first.grant,{v:1,requestId:'live-work',releaseId:release.id,input:42});
      const queued=await status();
      expect(queued.counts.queued).toBe(1);
      expect(queued.runs[0].waitingReasons).toContain('ready');
      const claim=queue.claim(worker)!;
      const busy=await status();
      expect(busy.workers[0].activeRun?.title).toBe('Private workflow');
      expect(busy.workers[0].state).toBe('busy');
      expect(busy.counts.running).toBe(1);
      const hidden=await other.api.call<ServerStatus>('GET','/v1/client/status');
      expect(hidden.workers[0].state).toBe('busy');
      expect(hidden.workers[0].activeRun).toBeNull();
      expect(hidden.runs).toEqual([]);
      now+=31_000;
      queue.renew(claim.id,worker,claim.epoch);
      expect((await status()).workers[0].lastSeen).toBe(now);
      queue.checkpoint(claim.id,worker,claim.epoch,'data',{step:{status:'done'},hasValue:true,value:42});
      expect((await status()).workers[0].activeRun).toMatchObject({step:'Data',completedSteps:1,latestEvent:'checkpoint'});
      queue.finish(claim.id,worker,claim.epoch,42);
      expect((await status()).workers[0].state).toBe('ready');
      now+=31_000;
      expect((await status()).workers[0].state).toBe('offline');
      expect((await status()).counts.succeeded).toBe(1);
    }finally{await close(server);queue.close();}
  });
  it('lets the paired scope abandon its uncertain run and rejects another scope',async()=>{
    const queue=new Queue(':memory:');
    const owner=randomBytes(32).toString('hex');
    const server=coordinator(queue,owner);
    try{
      const url=await listen(server);
      const worker=queue.authenticate(queue.pair('effect-worker','server').token)!;
      const capabilities=['build.data.v1',modelCapability('fixture-model')];
      queue.heartbeat(worker,capabilities);
      const pair=(id:string)=>{
        const code=queue.createPairing({id,scope:id,role:'client',kind:'desktop',capabilities,devices:[worker.id]}).code;
        const token=queue.redeemPairing(code).token;
        return {api:new Client(url,token),grant:queue.authenticateClient(token)!};
      };
      const first=pair('first'),other=pair('other');
      const release=queue.clientPublish(first.grant,{id:'effect',name:'Effect',projectPath:'',nodes:[
        {id:'in',kind:'input',ref:'',title:'Input',x:0,y:0},
        {id:'model',kind:'tool',ref:'model',command:'fixture-model',title:'Request',x:0,y:0},
      ],edges:[{from:'in',to:'model',kind:'flow'}]});
      const run=queue.clientSubmit(first.grant,{v:1,requestId:'effect',releaseId:release.id,input:'text',approval:'none'});
      const lease=queue.claim(worker)!;
      queue.intent(lease.id,worker,lease.epoch,'model');
      expect(queue.finish(lease.id,worker,lease.epoch,null).status).toBe('needs_review');
      const path='/v1/client/runs/'+run.id+'/abandon';
      await expect(other.api.call('POST',path)).rejects.toThrow('run_not_found');
      expect((await first.api.call<{status:string}>('POST',path)).status).toBe('cancelled');
    }finally{await close(server);queue.close();}
  });
  it('authenticates, checkpoints, uses the configured model, and delivers one result',async()=>{
    let calls=0;
    const provider=createServer(async(req,res)=>{
      if(req.headers.authorization!=='Bearer fixture-model-key'){res.writeHead(401);res.end();return;}
      const chunks:Buffer[]=[];
      for await(const chunk of req)chunks.push(chunk);
      const input=JSON.parse(Buffer.concat(chunks).toString());
      calls++;
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({choices:[{message:{content:'answer:'+input.messages.at(-1).content}}]}));
    });
    const providerUrl=await listen(provider);
    vi.stubEnv('MOCU_MODEL_NAME','fixture-model');
    vi.stubEnv('MOCU_MODEL_BASE_URL',providerUrl+'/v1');
    vi.stubEnv('MOCU_MODEL_API_KEY','fixture-model-key');
    const queue=new Queue(':memory:');
    const owner=randomBytes(32).toString('hex');
    const server=coordinator(queue,owner);
    const stop=new AbortController();
    let worker:Promise<void>|undefined;
    try {
      const url=await listen(server);
      const client=new Client(url,owner);
      expect((await fetch(url+'/v1/runs')).status).toBe(401);
      const registration=await client.call<{token:string}>('POST','/v1/devices',{id:'worker',kind:'server'});
      const workerClient=new Client(url,registration.token);
      expect(await workerClient.call('GET','/v1/workers/me')).toMatchObject({id:'worker',kind:'server'});
      await expect(workerClient.call('GET','/v1/runs')).rejects.toThrow('forbidden');
      const release=await client.call<{id:string}>('POST','/v1/releases',{
        id:'text',name:'Text',projectPath:'',nodes:[
          {id:'in',kind:'input',ref:'',title:'Input',x:0,y:0},
          {id:'text',kind:'tool',ref:'model',command:'fixture-model',title:'Text',x:0,y:0},
        ],edges:[{from:'in',to:'text',kind:'flow'}],
      });
      const request={v:1,requestId:'http-fixture',releaseId:release.id,input:{prompt:'test'},approval:'effectful'};
      const run=await client.call<{id:string}>('POST','/v1/runs',request);
      worker=workerLoop(workerClient,stop.signal);
      await vi.waitFor(async()=>expect((await client.call<{status:string}>('GET','/v1/runs/'+run.id)).status).toBe('waiting_approval'),{timeout:8000});
      const approvals=await client.call<{id:string}[]>('GET','/v1/approvals');
      expect(calls).toBe(0);
      await client.call('POST','/v1/approvals/resolve',{id:approvals[0].id,decision:'approve'});
      await vi.waitFor(async()=>{
        const result=await client.call<{status:string;result:{output:string}}>('GET','/v1/runs/'+run.id);
        expect(result.status).toBe('succeeded');
        expect(result.result.output).toBe('answer:test');
      },{timeout:8000,interval:100});
      expect(calls).toBe(1);
      expect((await client.call<{id:string}>('POST','/v1/runs',request)).id).toBe(run.id);
      expect(await client.call('GET','/v1/inbox')).toHaveLength(1);
      await client.call('POST','/v1/receipts',{id:run.id});
      expect(await client.call('GET','/v1/inbox')).toHaveLength(0);
      const events=await client.call<{kind:string}[]>('GET','/v1/events?after=0');
      expect(events.filter(event=>event.kind==='effect_intent')).toHaveLength(1);
      expect(events.filter(event=>event.kind==='checkpoint')).toHaveLength(2);
    } finally {
      stop.abort();
      await worker;
      await close(server);
      await close(provider);
      queue.close();
    }
  },15000);
  it('publishes a large snapshot through a scoped client and streams authorized chunks to a worker',async()=>{
    const queue=new Queue(':memory:');
    const owner=randomBytes(32).toString('hex');
    const server=coordinator(queue,owner);
    const stop=new AbortController();
    let worker:Promise<void>|undefined;
    try{
      const url=await listen(server),admin=new Client(url,owner);
      const workerRegistration=await admin.call<{token:string}>('POST','/v1/devices',{id:'blob-worker',kind:'server'});
      const ticket=await admin.call<{code:string}>('POST','/v1/pairings',{id:'blob-client',role:'client',scope:'demo',capabilities:['build.data.v1'],devices:['blob-worker']});
      const registration=await new Client(url,'').call<{token:string}>('POST','/v1/pairings/redeem',{code:ticket.code});
      const client=new Client(url,registration.token);
      await expect(client.call('GET','/v1/runs')).rejects.toThrow('forbidden');
      const text='1234567890'.repeat(60_000);
      const snapshot=await uploadSnapshot(client,[{path:'large.txt',encoding:'utf8',content:text}],'/v1/client');
      const release=await client.call<{id:string}>('POST','/v1/client/releases',{
        id:'blob',name:'Read file',projectPath:'',nodes:[
          {id:'in',kind:'input',ref:'',title:'Input',x:0,y:0},
          {id:'read',kind:'tool',ref:'filesystem',command:'read',title:'Read',x:1,y:0},
        ],edges:[{from:'in',to:'read',kind:'flow'}],
      });
      const run=await client.call<{id:string}>('POST','/v1/client/runs',{v:1,requestId:'read',releaseId:release.id,snapshotId:snapshot.id,snapshotMode:'workspace',input:{path:'large.txt',offset:262143,length:30}});
      worker=workerLoop(new Client(url,workerRegistration.token),stop.signal);
      await vi.waitFor(async()=>{
        const result=await client.call<{status:string;result:{output:{content:string}}}>('GET','/v1/client/runs/'+run.id);
        expect(result.status).toBe('succeeded');
        expect(result.result.output.content).toBe(text.slice(262143,262173));
      },{timeout:12_000,interval:100});
      expect(await client.call('GET','/v1/client/inbox')).toHaveLength(1);
      await client.call('POST','/v1/client/receipts',{id:run.id});
      expect(await client.call('GET','/v1/client/inbox')).toHaveLength(0);
    }finally{
      stop.abort();await worker;await close(server);queue.close();
    }
  },20000);
});
