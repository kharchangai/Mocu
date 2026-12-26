import {guiCall} from '../worker/gui';
import {desktopInput,serverDesktopTool,type GuiStatus} from '../../src/runtime/contracts/gui';
import {toolCapability} from '../worker/model';
import { policyLevel,policyDefinition } from '../../src/runtime/contracts/policy';
import { calendarSchema } from '../../src/runtime/contracts/calendar';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { identifier, requestSchema, workerSchema } from '../../src/runtime/contracts/execution';
import { ApiError, Queue } from './queue';
import type { LiveShares } from './live-shares';

const match = (value: string, expected: string) => {
  const a = Buffer.from(value), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a,b);
};
function reply(res: ServerResponse, status: number, body: unknown) {
  const json=JSON.stringify(body)??'null';
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Content-Length':Buffer.byteLength(json)});
  res.end(json);
}
async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024*1024) throw new ApiError(413,'request_too_large');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw new ApiError(400,'invalid_json'); }
}
const snapshotFiles=z.array(z.object({path:z.string().min(1).max(256),encoding:z.enum(['utf8','base64']),content:z.string().max(128*1024)}).strict()).max(50);
async function readSnapshot(req:IncomingMessage) {
  const files=snapshotFiles.parse(await body(req));
  if(Buffer.byteLength(JSON.stringify(files))>128*1024) throw new ApiError(413,'snapshot_too_large');
  return files;
}
const blobHash=z.string().regex(/^[a-f0-9]{64}$/);
const prepareBlob=z.object({hash:blobHash,size:z.number().int().min(0).max(16*1024*1024)}).strict();
const blobPart=z.object({hash:blobHash,index:z.number().int().nonnegative(),data:z.string().max(350_000)}).strict();
const snapshotManifest=z.array(z.object({path:z.string().min(1).max(256),encoding:z.enum(['utf8','base64']),hash:blobHash}).strict()).max(50);
const lease = z.object({id:identifier,epoch:z.number().int().positive()}).strict();

export function coordinator(queue: Queue, ownerToken: string, gui:typeof guiCall=guiCall, shares?:LiveShares) {
  if (ownerToken.length < 32) throw new Error('MOCU_OWNER_TOKEN must contain at least 32 characters');
  const server = createServer(async (req,res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const path = url.pathname;
      const method = req.method;
      if (path === '/health' && method === 'GET') return reply(res,200,{status:'ok',v:1});
      if(path==='/v1/pairings/redeem'&&method==='POST'){
        const {code}=z.object({code:z.string().regex(/^[a-f0-9]{48}$/)}).strict().parse(await body(req));
        return reply(res,200,queue.redeemPairing(code));
      }
      const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1] ?? '';
      const owner = match(token,ownerToken);
      const worker = owner ? undefined : queue.authenticate(token);
      const client=owner||worker?undefined:queue.authenticateClient(token);
      if (!owner && !worker&&!client) throw new ApiError(401,'unauthorized');
      const key = method+' '+path;
      if(client){
        const clientBody=async()=>{const value=await body(req);queue.ensureClient(client);return value;};
        const guiAccess=async()=>{
          queue.ensureClient(client);
          const capability=toolCapability('tool',serverDesktopTool.ref,serverDesktopTool.command);
          if(client.scope!=='personal'||!client.capabilities.includes(capability))throw new ApiError(403,'gui_not_granted');
          let status:GuiStatus;
          try{status=await gui<GuiStatus>('/status',undefined,AbortSignal.timeout(3000));}catch{throw new ApiError(503,'gui_unavailable');}
          if(!queue.clientHasServer(client,status.worker))throw new ApiError(403,'gui_not_granted');
          return status;
        };
        if(method==='POST'&&path.startsWith('/v1/client/shares/')){
          const payload=await clientBody();
          if(client.scope!=='personal'||!client.devices.some(id=>queue.clientHasServer(client,id)))throw new ApiError(403,'share_not_granted');
          if(!shares)throw new ApiError(503,'shared_storage_unavailable');
          return reply(res,200,await shares.request(path.slice('/v1/client/shares/'.length),payload));
        }
        switch(key){
          case 'GET /v1/client/gui/status':return reply(res,200,await guiAccess());
          case 'GET /v1/client/gui/frame':{await guiAccess();return reply(res,200,await gui('/viewer-frame'));}
          case 'POST /v1/client/gui/input':{const input=desktopInput.parse(await clientBody());await guiAccess();return reply(res,200,await gui('/manual-input',input));}
          case 'PUT /v1/client/rules': return reply(res,200,queue.setRule(client.scope,await clientBody(),client));
          case 'GET /v1/client/rules': return reply(res,200,queue.rules(client.scope));
          case 'POST /v1/client/rules/disable': {
            const {id}=z.object({id:identifier}).strict().parse(await clientBody());return reply(res,200,queue.disableRule(client.scope,id));
          }
          case 'POST /v1/client/signals': return reply(res,200,queue.registerSignal(client.scope,await clientBody()));
          case 'GET /v1/client/approvals':return reply(res,200,queue.approvals(client));
          case 'POST /v1/client/approvals/resolve':{
            const {id,decision}=z.object({id:identifier,decision:z.enum(['approve','deny'])}).strict().parse(await clientBody());
            return reply(res,200,queue.resolveApproval(id,decision,client));
          }
          case 'GET /v1/client/policies':return reply(res,200,queue.policies(client.scope));
          case 'GET /v1/client/me': return reply(res,200,client);
          case 'GET /v1/client/status': return reply(res,200,queue.clientStatus(client));
          case 'POST /v1/client/blobs/prepare':{const args=prepareBlob.parse(await clientBody());return reply(res,200,queue.prepareBlob(client.scope,args.hash,args.size));}
          case 'PUT /v1/client/blobs/part':{const args=blobPart.parse(await clientBody());queue.uploadBlobPart(client.scope,args.hash,args.index,args.data);return reply(res,200,{ok:true});}
          case 'POST /v1/client/blobs/abort':{const {hash}=z.object({hash:blobHash}).strict().parse(await clientBody());return reply(res,200,queue.abortBlob(client.scope,hash));}
          case 'POST /v1/client/blobs/commit':{const {hash}=z.object({hash:blobHash}).strict().parse(await clientBody());return reply(res,200,queue.commitBlob(client.scope,hash));}
          case 'POST /v1/client/snapshots/commit':return reply(res,201,queue.commitSnapshot(client.scope,snapshotManifest.parse(await clientBody())));
          case 'POST /v1/client/extensions/deploy': {
            const {hash}=z.object({hash:blobHash}).strict().parse(await clientBody());
            return reply(res,201,queue.deployExtension(client,hash));
          }
          case 'POST /v1/client/extensions/status': {
            const {ref}=z.object({ref:identifier}).strict().parse(await clientBody());
            return reply(res,200,queue.clientDeployments(client,ref));
          }
          case 'POST /v1/client/releases': return reply(res,201,queue.clientPublish(client,await clientBody()));
          case 'POST /v1/client/snapshots': {const files=await readSnapshot(req);queue.ensureClient(client);return reply(res,201,queue.clientSnapshot(client,files));}
          case 'POST /v1/client/runs': return reply(res,201,queue.clientSubmit(client,await clientBody()));
          case 'GET /v1/client/schedules': return reply(res,200,queue.clientSchedules(client));
          case 'PUT /v1/client/schedules': {
            const {id,request,next,intervalMs,calendar}=z.object({id:identifier,request:requestSchema,next:z.number().int().positive(),intervalMs:z.number().int().min(60_000).nullable(),calendar:calendarSchema.optional()}).strict().parse(await clientBody());
            return reply(res,200,queue.clientSchedule(client,id,request,next,intervalMs,calendar));
          }
          case 'POST /v1/client/schedules/pause': {
            const {id}=z.object({id:identifier}).strict().parse(await clientBody());
            return reply(res,200,queue.clientPause(client,id));
          }
          case 'GET /v1/client/runs': return reply(res,200,queue.clientRuns(client));
          case 'GET /v1/client/inbox': return reply(res,200,queue.clientRuns(client,true));
          case 'POST /v1/client/receipts':{
            const {id}=z.object({id:identifier}).strict().parse(await clientBody());
            queue.clientReceipt(client,id);
            return reply(res,200,{ok:true});
          }
          case 'POST /v1/client/projects/apply':{
            const {id,runId}=z.object({id:identifier,runId:identifier}).strict().parse(await clientBody());
            return reply(res,200,queue.applyChanges(client,id,runId));
          }
          case 'PUT /v1/client/projects':{
            const {id,base,snapshotId}=z.object({id:identifier,base:z.number().int().nonnegative(),snapshotId:identifier}).strict().parse(await clientBody());
            return reply(res,200,queue.updateProject(client,id,base,snapshotId));
          }
        }
        const snapshot=/^\/v1\/client\/snapshots\/([a-f0-9]{64})$/.exec(path);
        if(snapshot&&method==='GET') return reply(res,200,queue.clientGetSnapshot(client,snapshot[1]));
        const project=/^\/v1\/client\/projects\/([A-Za-z0-9_.-]+)$/.exec(path);
        if(project&&method==='GET') return reply(res,200,queue.projectHead(client,project[1]));
        const run=/^\/v1\/client\/runs\/([A-Za-z0-9-]+)(\/cancel|\/abandon)?$/.exec(path);
        if(run&&method==='GET'&&!run[2]) return reply(res,200,queue.clientRun(client,run[1]));
        if(run&&method==='POST'&&run[2]){queue.clientRun(client,run[1]);return reply(res,200,run[2]==='/cancel'?queue.cancel(run[1]):queue.abandon(run[1]));}
        throw new ApiError(403,'forbidden');
      }
      if (worker) {
        switch (key) {
          case 'GET /v1/workers/extensions': return reply(res,200,queue.workerDeployments(worker));
          case 'POST /v1/workers/extensions/part': {
            const {ref,index}=z.object({ref:identifier,index:z.number().int().nonnegative()}).strict().parse(await body(req));
            return reply(res,200,queue.extensionPart(worker,ref,index));
          }
          case 'POST /v1/workers/extensions/status': {
            const {ref,status,error}=z.object({ref:identifier,status:z.enum(['pending','ready','failed']),error:z.string().max(512).optional()}).strict().parse(await body(req));
            return reply(res,200,queue.extensionStatus(worker,ref,status,error));
          }
          case 'GET /v1/workers/me': return reply(res,200,worker);
          case 'POST /v1/workers/heartbeat': {
            const {capabilities} = workerSchema.pick({capabilities:true}).parse(await body(req));
            queue.heartbeat(worker,capabilities);
            return reply(res,200,{ok:true});
          }
          case 'POST /v1/leases/claim': return reply(res,200,queue.claim(worker));
          case 'POST /v1/leases/renew': {
            const {id,epoch} = lease.parse(await body(req));
            return reply(res,200,queue.renew(id,worker,epoch));
          }
          case 'POST /v1/steps/intent': {
            const {id,epoch,nodeId,parameters,journal}=lease.extend({journal:z.boolean().optional(),nodeId:z.string().regex(/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/).max(1024),parameters:z.json().optional()}).parse(await body(req));
            return reply(res,200,queue.intent(id,worker,epoch,nodeId,parameters,journal));
          }
          case 'POST /v1/steps/progress': {
            const {id,epoch,nodeId,position,kind,value}=lease.extend({
              nodeId:z.string().min(1).max(1024),position:z.number().int().nonnegative(),
              kind:z.enum(['model','begin','tool','read']),value:z.json(),
            }).strict().parse(await body(req));
            queue.agentProgress(id,worker,epoch,nodeId,position,kind,value);
            return reply(res,200,{ok:true});
          }
          case 'POST /v1/steps/checkpoint': {
            const {id,epoch,nodeId,payload} = lease.extend({
              nodeId:z.string().min(1).max(1024),payload:z.object({
                step:z.object({status:z.literal('done'),branch:z.string().optional(),branchLabel:z.string().optional(),decision:z.string().optional(),beforeCall:z.string().optional(),returned:z.string().optional(),input:z.string().optional(),output:z.string().optional()}).strict(),
                hasValue:z.boolean(),value:z.json(),
              }).strict(),
            }).parse(await body(req));
            queue.checkpoint(id,worker,epoch,nodeId,payload);
            return reply(res,200,{ok:true});
          }
          case 'POST /v1/workers/blobs':{
            const args=lease.extend({hash:blobHash,index:z.number().int().nonnegative()}).strict().parse(await body(req));
            return reply(res,200,queue.workerBlob(args.id,worker,args.epoch,args.hash,args.index));
          }
          case 'POST /v1/workers/policy': {
            const {id,epoch}=lease.parse(await body(req));return reply(res,200,queue.workerPolicy(id,worker,epoch));
          }
          case 'POST /v1/workers/schedules': {
            const {id,epoch,nodeId,input}=lease.extend({nodeId:z.string().max(1024),input:z.json()}).strict().parse(await body(req));
            return reply(res,200,queue.workerSchedule(id,worker,epoch,nodeId,input));
          }
          case 'POST /v1/steps/finish': {
            const {id,epoch,result,error} = lease.extend({result:z.json(),error:z.string().max(8000).optional()}).parse(await body(req));
            return reply(res,200,queue.finish(id,worker,epoch,result,error));
          }
          default: throw new ApiError(403,'forbidden');
        }
      }
      switch (key) {
        case 'PUT /v1/rules': return reply(res,200,queue.setRule('owner',await body(req)));
        case 'GET /v1/rules': return reply(res,200,queue.rules('owner'));
        case 'POST /v1/rules/disable': {
          const {id}=z.object({id:identifier}).strict().parse(await body(req));return reply(res,200,queue.disableRule('owner',id));
        }
        case 'POST /v1/signals': return reply(res,200,queue.registerSignal('owner',await body(req)));
        case 'PUT /v1/policies':{
          const {scope,level,id,expected,definition}=z.object({scope:identifier.default('owner'),level:policyLevel,id:identifier,expected:z.number().int().nonnegative(),definition:policyDefinition}).strict().parse(await body(req));
          return reply(res,200,queue.setPolicy(scope,level,id,expected,definition));
        }
        case 'GET /v1/policies':return reply(res,200,queue.policies(identifier.parse(url.searchParams.get('scope')??'owner')));
        case 'GET /v1/stats':return reply(res,200,queue.stats());
        case 'POST /v1/maintenance/resume':return reply(res,200,queue.resumeAfterRestore());
        case 'POST /v1/maintenance/prune':{
          const {before,apply}=z.object({before:z.number().int().positive(),apply:z.boolean().default(false)}).strict().parse(await body(req));
          return reply(res,200,queue.pruneResults(before,apply));
        }
        case 'GET /v1/approvals':return reply(res,200,queue.approvals());
        case 'POST /v1/approvals/resolve':{
          const {id,decision}=z.object({id:identifier,decision:z.enum(['approve','deny'])}).strict().parse(await body(req));
          return reply(res,200,queue.resolveApproval(id,decision));
        }
        case 'POST /v1/clients/extensions': {
          if(!owner)throw new ApiError(403,'forbidden');
          const args=z.object({id:identifier,worker:identifier,capabilities:z.array(identifier).max(2048)}).strict().parse(await body(req));
          return reply(res,200,queue.grantExtensions(args.id,args.worker,args.capabilities));
        }
        case 'POST /v1/pairings': {
          const grant=z.object({id:identifier,role:z.enum(['worker','client']),kind:z.enum(['server','desktop']).default('desktop'),scope:identifier.default('default'),capabilities:z.array(identifier).max(2048),devices:z.array(identifier).max(64).default([])}).strict().parse(await body(req));
          return reply(res,201,queue.createPairing(grant));
        }
        case 'POST /v1/resources/revoke':{
          const {scope,kind,id}=z.object({scope:identifier,kind:z.enum(['release','snapshot']),id:identifier}).strict().parse(await body(req));
          return reply(res,200,queue.revokeResource(scope,kind,id));
        }
        case 'POST /v1/clients/revoke': {
          const {id}=z.object({id:identifier}).strict().parse(await body(req));
          queue.revokeClient(id);return reply(res,200,{ok:true});
        }
        case 'GET /v1/devices': return reply(res,200,queue.devices());
        case 'POST /v1/snapshots': return reply(res,201,queue.publishSnapshot(await readSnapshot(req)));
        case 'POST /v1/blobs/prepare':{const args=prepareBlob.parse(await body(req));return reply(res,200,queue.prepareBlob('owner',args.hash,args.size));}
        case 'PUT /v1/blobs/part':{const args=blobPart.parse(await body(req));queue.uploadBlobPart('owner',args.hash,args.index,args.data);return reply(res,200,{ok:true});}
        case 'POST /v1/blobs/abort':{const {hash}=z.object({hash:blobHash}).strict().parse(await body(req));return reply(res,200,queue.abortBlob('owner',hash));}
        case 'POST /v1/blobs/commit':{const {hash}=z.object({hash:blobHash}).strict().parse(await body(req));return reply(res,200,queue.commitBlob('owner',hash));}
        case 'POST /v1/snapshots/commit':return reply(res,201,queue.commitSnapshot('owner',snapshotManifest.parse(await body(req))));
        case 'POST /v1/releases': return reply(res,201,queue.publish(await body(req)));
        case 'POST /v1/devices': {
          const {id,kind} = workerSchema.pick({id:true,kind:true}).parse(await body(req));
          return reply(res,201,queue.pair(id,kind));
        }
        case 'POST /v1/devices/revoke': {
          const {id} = z.object({id:identifier}).parse(await body(req));
          queue.revoke(id);
          return reply(res,200,{ok:true});
        }
        case 'POST /v1/plans/resolve': return reply(res,200,queue.resolvePlan('owner',requestSchema.parse(await body(req))));
        case 'POST /v1/runs': return reply(res,201,queue.submit(await body(req)));
        case 'GET /v1/runs': return reply(res,200,queue.list());
        case 'GET /v1/events': return reply(res,200,queue.events(z.coerce.number().int().nonnegative().parse(url.searchParams.get('after') ?? '0')));
        case 'GET /v1/inbox': return reply(res,200,queue.inbox());
        case 'POST /v1/receipts': {
          const {id} = z.object({id:identifier}).parse(await body(req));
          queue.receipt(id);
          return reply(res,200,{ok:true});
        }
        case 'POST /v1/schedules/pause': {
          const {id}=z.object({id:identifier}).parse(await body(req));
          return reply(res,200,queue.pauseSchedule(id));
        }
        case 'GET /v1/schedules': return reply(res,200,queue.schedules());
        case 'PUT /v1/schedules': {
          const {id,request,next,intervalMs,calendar} = z.object({id:identifier,request:requestSchema,next:z.number().int().positive(),intervalMs:z.number().int().min(60_000).nullable(),calendar:calendarSchema.optional()}).parse(await body(req));
          queue.schedule(id,request,next,intervalMs,calendar);
          return reply(res,200,{ok:true});
        }
        case 'POST /v1/bindings/disable': {
          const {id}=z.object({id:identifier}).parse(await body(req));
          return reply(res,200,queue.disableBinding(id));
        }
        case 'PUT /v1/bindings': {
          const {id,request} = z.object({id:identifier,request:requestSchema}).parse(await body(req));
          queue.binding(id,request);
          return reply(res,200,{ok:true});
        }
        case 'POST /v1/ingress': {
          const {id,eventKey,input} = z.object({id:identifier,eventKey:z.string().min(1).max(512),input:z.json()}).parse(await body(req));
          return reply(res,201,queue.ingress(id,eventKey,input));
        }
      }
      const snapshot = /^\/v1\/snapshots\/([a-f0-9]{64})$/.exec(path);
      if (snapshot && method==='GET') return reply(res,200,queue.snapshot(snapshot[1]));
      const run = /^\/v1\/runs\/([A-Za-z0-9-]+)(\/cancel|\/abandon)?$/.exec(path);
      if (run && method === 'GET' && !run[2]) return reply(res,200,queue.get(run[1]));
      if (run && method === 'POST' && run[2]==='/cancel') return reply(res,200,queue.cancel(run[1]));
      if (run && method === 'POST' && run[2]==='/abandon') return reply(res,200,queue.abandon(run[1]));
      throw new ApiError(404,'not_found');
    } catch (error) {
      if (error instanceof ApiError) return reply(res,error.status,{code:error.code,message:error.message});
      if (error instanceof z.ZodError) return reply(res,400,{code:'invalid_request',issues:error.issues.map(issue=>({path:issue.path,message:issue.message}))});
      return reply(res,400,{code:'request_failed',message:error instanceof Error ? error.message : 'Unknown error'});
    }
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  const timer = setInterval(() => {
    try { queue.tick();queue.driveDistributed(); } catch { console.error('Coordinator tick failed'); }
  },1000);
  server.on('close',()=>clearInterval(timer));
  return server;
}
