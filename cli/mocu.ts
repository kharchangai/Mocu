import { LiveShares } from '../server/coordinator/live-shares';
import {packManagedBrowser,sendBrowserToken} from '../server/worker/chrome-extension-package';
import {guiCapabilities} from '../server/worker/gui-tools';
import {guiCall,serveGui} from '../server/worker/gui';
import type {GuiStatus} from '../src/runtime/contracts/gui';
import { callTerminal, serveTerminal } from '../server/worker/server-tools';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, realpathSync, statSync, copyFileSync, existsSync, constants } from 'node:fs';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
import { Queue } from '../server/coordinator/queue';
import { coordinator } from '../server/coordinator/http';
import { workerLoop } from '../server/worker/loop';
import { buildCoverage, savedAgentToolCoverage, triggerCoverage } from '../src/runtime/contracts/coverage';
import { Client } from '../src/runtime/contracts/client';
import { configuredModel,modelCapability,toolCapability } from '../server/worker/model';
import { uploadSnapshot } from '../src/runtime/sync/project';
import { projectConfig,pushProject,pullProject } from '../server/sync/project';
import { configuredTools } from '../server/worker/tools';
import { executeRelease } from '../server/worker/graph';
import { setTimeout as sleep } from 'node:timers/promises';
import { desktopCli } from './desktop';

if(process.env.MOCU_SERVICE_CONFIG){
  const configuration=JSON.parse(readFileSync(process.env.MOCU_SERVICE_CONFIG,'utf8').replace(/^\uFEFF/,''));
  if(!configuration||typeof configuration!=='object'||Array.isArray(configuration))throw new Error('Invalid service configuration');
  for(const [key,value] of Object.entries(configuration)){
    if(!/^MOCU_[A-Z0-9_]+$/.test(key)||key==='MOCU_SERVICE_CONFIG'||typeof value!=='string')throw new Error('Invalid service environment setting');
    process.env[key]=value;
  }
}
const [group, action, arg, ...rest] = process.argv.slice(2);
const url = process.env.MOCU_URL ?? 'http://127.0.0.1:8787';
const owner = process.env.MOCU_OWNER_TOKEN ?? '';
const client = new Client(url,owner);
const output = (value: unknown) => console.log(JSON.stringify(value,null,2));
const read = (file: string) => JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const stop = new AbortController();
process.once('SIGINT',()=>stop.abort());
process.once('SIGTERM',()=>stop.abort());

function scopedClient(){return new Client(url,process.env.MOCU_CLIENT_TOKEN??'');}
async function submitAndFollow(api:Client,prefix:string,file:string,follow:boolean){
  const request=read(file);
  request.requestId??=randomUUID();
  const run=await api.call<{id:string}>('POST',prefix+'/runs',request);
  output(run);
  if(!follow)return;
  while(!stop.signal.aborted){
    const current=await api.call<{status:string}>('GET',prefix+'/runs/'+run.id);
    if(!['queued','running','waiting_approval'].includes(current.status)){output(current);if(current.status!=='succeeded')process.exitCode=1;break;}
    await sleep(1000);
  }
}
async function publishFiles(api:Client,prefix:string,rootPath:string,paths:string[]){
  if(!rootPath||!paths.length)throw new Error('snapshot publish <root> <relative file>...');
  const root=realpathSync(rootPath);
  const files=paths.map(path=>{
    const file=realpathSync(resolve(root,path));
    const name=relative(root,file);
    if(!name||name==='..'||name.startsWith('..'+sep)||isAbsolute(name)||!statSync(file).isFile())throw new Error('File is outside approved root or is not a regular file');
    if(statSync(file).size>16*1024*1024)throw new Error('File is too large');
    const data=readFileSync(file),text=data.toString('utf8'),utf8=Buffer.from(text,'utf8').equals(data);
    return {path:name.split(sep).join('/'),encoding:utf8?'utf8' as const:'base64' as const,content:utf8?text:data.toString('base64')};
  });
  return output(await uploadSnapshot(api,files,prefix));
}
async function main() {
  if (group === 'desktop') return desktopCli(process.argv.slice(3));
  switch (group+' '+action) {
    case 'capability model': return console.log(modelCapability(arg));
    case 'capability tool': return console.log(toolCapability(arg,rest[0],rest[1]));
    case 'server coverage': return output({build:buildCoverage,agentTools:savedAgentToolCoverage,triggers:triggerCoverage});
    case 'server token': return console.log(randomBytes(32).toString('hex'));
    case 'server backup':{
      if(!arg)throw new Error('server backup <new backup file>');
      const source=resolve(process.env.MOCU_SERVER_DATA??'.mocu/server','mocu.sqlite');
      if(!existsSync(source))throw new Error('Server database does not exist');
      const queue=new Queue(source);
      try{return output(queue.backup(resolve(arg)));}finally{queue.close();}
    }
    case 'server restore':{
      if(!arg)throw new Error('server restore <backup file>; target data directory must be empty');
      const dir=resolve(process.env.MOCU_SERVER_DATA??'.mocu/server');
      const target=resolve(dir,'mocu.sqlite');
      if(existsSync(target)||existsSync(target+'-wal')||existsSync(target+'-shm'))throw new Error('Restore requires a new data directory');
      const verify=new DatabaseSync(resolve(arg),{readOnly:true});
      try{if(verify.prepare('PRAGMA integrity_check').get()?.integrity_check!=='ok')throw new Error('Backup integrity check failed');}finally{verify.close();}
      mkdirSync(dir,{recursive:true,mode:0o700});
      copyFileSync(resolve(arg),target,constants.COPYFILE_EXCL);
      const queue=new Queue(target);
      try{queue.prepareRestoredDatabase();return output({target,recoveryHold:true});}finally{queue.close();}
    }
    case 'server stats':return output(await client.call('GET','/v1/stats'));
    case 'server resume-after-restore':return output(await client.call('POST','/v1/maintenance/resume'));
    case 'server prune':return output(await client.call('POST','/v1/maintenance/prune',{before:Date.parse(arg),apply:rest.includes('--apply')}));
    case 'server start': {
      const dir = resolve(process.env.MOCU_SERVER_DATA ?? '.mocu/server');
      mkdirSync(dir,{recursive:true,mode:0o700});
      const queue = new Queue(resolve(dir,'mocu.sqlite'));
      const shareRoot=resolve(process.env.MOCU_SHARE_ROOT??resolve(dir,'shares'));
      if(!process.env.MOCU_SHARE_ROOT)mkdirSync(shareRoot,{recursive:true,mode:0o700});
      const server = coordinator(queue,owner,undefined,new LiveShares(shareRoot,resolve(dir,'share-uploads')));
      server.listen(Number(process.env.MOCU_PORT ?? '8787'),'127.0.0.1',()=>console.log('Mocu coordinator listening on loopback'));
      stop.signal.addEventListener('abort',()=>server.close(()=>queue.close()),{once:true});
      return;
    }
    case 'server doctor': return output(await client.call('GET','/health'));
    case 'gui pack-extension': return output(await packManagedBrowser(arg,rest[0],rest[1],rest[2]));
    case 'gui native-token': return sendBrowserToken(arg);
    case 'gui capabilities': return output(guiCapabilities);
    case 'gui serve': await serveGui(stop.signal); return;
    case 'gui probe': {
      await guiCall('/browser',{action:'listTabs'},stop.signal,undefined,55000);
      const status=await guiCall<GuiStatus>('/status',undefined,stop.signal);
      if(!status.display||!status.browser)throw new Error('GUI display or browser extension unavailable');
      await guiCall('/frame',undefined,stop.signal);
      return output(status);
    }
    case 'terminal serve': await serveTerminal(stop.signal); process.exit(0);
    case 'terminal probe': {
      const result=await callTerminal({command:'printf mocu-terminal-ready'},stop.signal);
      if(result.exitCode!==0||result.stdout!=='mocu-terminal-ready')throw new Error('Isolated terminal did not pass its execution check');
      return output({ready:true});
    }
    case 'worker start': {
      const token = process.env.MOCU_WORKER_TOKEN;
      if (!token) throw new Error('MOCU_WORKER_TOKEN is required');
      return workerLoop(new Client(url,token),stop.signal);
    }
    case 'pairing create': return output(await client.call('POST','/v1/pairings',read(arg)));
    case 'pairing redeem': return output(await new Client(url,'').call('POST','/v1/pairings/redeem',{code:arg}));
    case 'resource revoke':return output(await client.call('POST','/v1/resources/revoke',read(arg)));
    case 'client revoke': return output(await client.call('POST','/v1/clients/revoke',{id:arg}));
    case 'project push': return output(await pushProject(new Client(url,process.env.MOCU_CLIENT_TOKEN??''),projectConfig.parse(read(arg))));
    case 'project pull': return output(await pullProject(new Client(url,process.env.MOCU_CLIENT_TOKEN??''),projectConfig.parse(read(arg))));
    case 'project apply': return output(await new Client(url,process.env.MOCU_CLIENT_TOKEN??'').call('POST','/v1/client/projects/apply',{id:arg,runId:rest[0]}));
    case 'project watch': {
      const scoped=new Client(url,process.env.MOCU_CLIENT_TOKEN??'');
      const config=projectConfig.parse(read(arg));
      while(!stop.signal.aborted){
        try{await pushProject(scoped,config);}catch(error){console.error(error instanceof Error?error.message:String(error));}
        await sleep(5000,undefined,{signal:stop.signal}).catch(()=>{});
      }
      return;
    }
    case 'client publish':return output(await scopedClient().call('POST','/v1/client/releases',read(arg)));
    case 'client submit':return submitAndFollow(scopedClient(),'/v1/client',arg,rest.includes('--follow'));
    case 'client snapshot':return publishFiles(scopedClient(),'/v1/client',arg,rest);
    case 'client runs':return output(await scopedClient().call('GET','/v1/client/runs'));
    case 'client show':return output(await scopedClient().call('GET','/v1/client/runs/'+arg));
    case 'client cancel':return output(await scopedClient().call('POST','/v1/client/runs/'+arg+'/cancel'));
    case 'client inbox':return output(await scopedClient().call('GET','/v1/client/inbox'));
    case 'client receipt':return output(await scopedClient().call('POST','/v1/client/receipts',{id:arg}));
    case 'client schedule':return output(await scopedClient().call('PUT','/v1/client/schedules',read(arg)));
    case 'client schedules':return output(await scopedClient().call('GET','/v1/client/schedules'));
    case 'client pause-schedule':return output(await scopedClient().call('POST','/v1/client/schedules/pause',{id:arg}));
    case 'client rule':return output(await scopedClient().call('PUT','/v1/client/rules',read(arg)));
    case 'client rules':return output(await scopedClient().call('GET','/v1/client/rules'));
    case 'client disable-rule':return output(await scopedClient().call('POST','/v1/client/rules/disable',{id:arg}));
    case 'client signal':return output(await scopedClient().call('POST','/v1/client/signals',read(arg)));
    case 'client approvals':return output(await scopedClient().call('GET','/v1/client/approvals'));
    case 'client approval':return output(await scopedClient().call('POST','/v1/client/approvals/resolve',{id:arg,decision:rest[0]}));
    case 'client project-head':return output(await scopedClient().call('GET','/v1/client/projects/'+arg));
    case 'client me': return output(await new Client(url,process.env.MOCU_CLIENT_TOKEN??'').call('GET','/v1/client/me'));
    case 'device list': return output(await client.call('GET','/v1/devices'));
    case 'device pair': return output(await client.call('POST','/v1/devices',{id:arg,kind:rest[0] ?? 'server'}));
    case 'device revoke': return output(await client.call('POST','/v1/devices/revoke',{id:arg}));
    case 'snapshot publish': return publishFiles(client,'/v1',arg,rest);
    case 'snapshot show': return output(await client.call('GET','/v1/snapshots/'+arg));
    case 'release publish': return output(await client.call('POST','/v1/releases',read(arg)));
    case 'run local': {const model=configuredModel();return output(await executeRelease(read(arg),read(rest[0]),stop.signal,randomUUID(),undefined,undefined,model,undefined,{},[],await configuredTools(model)));}
    case 'policy set':return output(await client.call('PUT','/v1/policies',read(arg)));
    case 'policy list':return output(await client.call('GET','/v1/policies?scope='+encodeURIComponent(arg??'owner')));
    case 'plan resolve': return output(await client.call('POST','/v1/plans/resolve',read(arg)));
    case 'run submit': return submitAndFollow(client,'/v1',arg,rest.includes('--follow'));
    case 'approval list': return output(await client.call('GET','/v1/approvals'));
    case 'approval resolve': return output(await client.call('POST','/v1/approvals/resolve',{id:arg,decision:rest[0]}));
    case 'runs list': return output(await client.call('GET','/v1/runs'));
    case 'runs show': return output(await client.call('GET','/v1/runs/'+arg));
    case 'runs abandon': return output(await client.call('POST','/v1/runs/'+arg+'/abandon'));
    case 'runs cancel': return output(await client.call('POST','/v1/runs/'+arg+'/cancel'));
    case 'events pull': return output(await client.call('GET','/v1/events?after='+encodeURIComponent(arg ?? '0')));
    case 'inbox pull': return output(await client.call('GET','/v1/inbox'));
    case 'inbox receipt': return output(await client.call('POST','/v1/receipts',{id:arg}));
    case 'schedule set': return output(await client.call('PUT','/v1/schedules',read(arg)));
    case 'schedule pause': return output(await client.call('POST','/v1/schedules/pause',{id:arg}));
    case 'schedule list': return output(await client.call('GET','/v1/schedules'));
    case 'binding disable': return output(await client.call('POST','/v1/bindings/disable',{id:arg}));
    case 'binding set': return output(await client.call('PUT','/v1/bindings',read(arg)));
    case 'rule set': return output(await client.call('PUT','/v1/rules',read(arg)));
    case 'rule list': return output(await client.call('GET','/v1/rules'));
    case 'rule disable': return output(await client.call('POST','/v1/rules/disable',{id:arg}));
    case 'signal submit': return output(await client.call('POST','/v1/signals',read(arg)));
    case 'event submit': return output(await client.call('POST','/v1/ingress',read(arg)));
    default: throw new Error('Commands: desktop help, capability model|tool, server token|start|doctor|coverage|backup|restore|stats|prune|resume-after-restore, worker start, pairing create|redeem, resource revoke, client me|revoke|publish|submit|snapshot|runs|show|cancel|inbox|receipt|schedule|schedules|pause-schedule|rule|rules|disable-rule|signal|approvals|approval|project-head, project push|pull|apply|watch, device pair|list|revoke, snapshot publish|show, release publish, policy set|list, plan resolve, run local|submit, approval list|resolve, runs list|show|cancel|abandon, events pull, inbox pull|receipt, schedule set|list|pause, binding set|disable, rule set|list|disable, signal submit, event submit');
  }
}
main().catch(error=>{console.error(error instanceof Error ? error.message : error);process.exitCode=1;});
