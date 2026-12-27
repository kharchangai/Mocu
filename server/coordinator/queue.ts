import { setTimeout as sleep } from 'node:timers/promises';
import { runGraph } from '../../src/runtime/core/graph-runner';
import { executionOrder,type Node } from '../../src/runtime/core/graph';
import { diagnosticText,type BuildRun,type BuildRunStep } from '../../src/runtime/core/graph-trace';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { matches } from '../../src/triggers/types';
import { resolvePolicy,policyDefinition,policyLevel,type PolicyRule } from '../../src/runtime/contracts/policy';
import { remoteRuleSchema,signalSchema,type RemoteSignal } from '../../src/runtime/contracts/triggers';
import { nextCalendar,calendarSchema,type Calendar } from '../../src/runtime/contracts/calendar';
import { requestSchema, chooseWorker, eligible, type RunRequest, type Worker } from '../../src/runtime/contracts/execution';
import type { System } from '../../src/runtime/core/graph';
import type { ServerStatus, ServerRunSummary, ServerWorkerStatus } from '../../src/runtime/contracts/server-status';
import { releaseCapabilities,effectful,modelCapability,nodeCapabilities,toolCapability } from '../worker/model';
import { validateRelativePath } from '../../src/runtime/sync/project';
import { fileChangeSchema } from '../worker/workspace';
import { z } from 'zod';
import {extensionInstallCapability,extensionPackageSchema,type ExtensionDeployment} from '../../src/runtime/contracts/extension-package';
import { validateRelease } from '../worker/graph';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message = code) { super(message); }
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const json = (value: unknown) => JSON.stringify(value, (_, entry: unknown) =>
  entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.entries(entry).sort(([a],[b]) => a<b?-1:a>b?1:0))
    : entry);
type Row = Record<string, string | number | null>;
const leaseMs = 45_000;
const presenceMs = 30_000;
const journalEnabled=(request:RunRequest)=>request.placement.strategy==='once'&&(request.live||request.placement.mode==='server_only');

export type ClientGrant = {id:string; scope:string; capabilities:string[]; devices:string[]};
export type PairingGrant = {id:string; role:'worker'|'client'; kind:Worker['kind']; scope:string; capabilities:string[]; devices:string[]};

export class Queue {
  private db: DatabaseSync;
  private distributed=new Map<string,AbortController>();
  private closed=false;
  constructor(path: string, private now = Date.now) {
    this.db = new DatabaseSync(path);
    const version=Number(this.db.prepare('PRAGMA user_version').get()?.user_version??0);
    if(version>2){this.db.close();throw new Error('Coordinator database schema is newer than this server');}
    this.db.exec(`
      PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS releases(id TEXT PRIMARY KEY, graph TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS blobs(hash TEXT PRIMARY KEY, content TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS blob_sizes(hash TEXT PRIMARY KEY REFERENCES blobs(hash),size INTEGER NOT NULL);
      INSERT OR IGNORE INTO blob_sizes SELECT hash,length(content)*3/4-CASE WHEN substr(content,-2)='==' THEN 2 WHEN substr(content,-1)='=' THEN 1 ELSE 0 END FROM blobs;
      CREATE TABLE IF NOT EXISTS snapshots(id TEXT PRIMARY KEY, manifest TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, kind TEXT NOT NULL, token TEXT UNIQUE NOT NULL, seen INTEGER NOT NULL DEFAULT 0, capabilities TEXT NOT NULL DEFAULT '[]', revoked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, request_id TEXT UNIQUE NOT NULL, request TEXT NOT NULL, release_id TEXT NOT NULL REFERENCES releases(id), status TEXT NOT NULL, created INTEGER NOT NULL, worker TEXT, epoch INTEGER NOT NULL DEFAULT 0, expires INTEGER, result TEXT, error TEXT);
      CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL REFERENCES runs(id), kind TEXT NOT NULL, time INTEGER NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS approvals(id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), node_id TEXT NOT NULL, release_id TEXT NOT NULL, input_hash TEXT NOT NULL, parameters TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE(run_id,node_id));
      CREATE TABLE IF NOT EXISTS agent_progress(run_id TEXT NOT NULL REFERENCES runs(id),node_id TEXT NOT NULL,position INTEGER NOT NULL,kind TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(run_id,node_id,position));
      CREATE TABLE IF NOT EXISTS effects(run_id TEXT NOT NULL REFERENCES runs(id), node_id TEXT NOT NULL, state TEXT NOT NULL, PRIMARY KEY(run_id,node_id));
      CREATE TABLE IF NOT EXISTS checkpoints(run_id TEXT NOT NULL REFERENCES runs(id), node_id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(run_id,node_id));
      CREATE TABLE IF NOT EXISTS receipts(run_id TEXT PRIMARY KEY REFERENCES runs(id), time INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS schedules(id TEXT PRIMARY KEY, request TEXT NOT NULL, next INTEGER, interval_ms INTEGER);
      CREATE TABLE IF NOT EXISTS schedule_calendars(id TEXT PRIMARY KEY REFERENCES schedules(id), calendar TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS scoped_schedules(id TEXT PRIMARY KEY REFERENCES schedules(id), scope TEXT NOT NULL, fingerprint TEXT NOT NULL, paused_next INTEGER);
      CREATE TABLE IF NOT EXISTS bindings(id TEXT PRIMARY KEY, request TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS pairing_tickets(code TEXT PRIMARY KEY, grant_json TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS worker_grants(id TEXT PRIMARY KEY REFERENCES devices(id), capabilities TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS clients(id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, scope TEXT NOT NULL, capabilities TEXT NOT NULL, devices TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS extension_deployments(ref TEXT NOT NULL,worker TEXT NOT NULL REFERENCES devices(id),scope TEXT NOT NULL,hash TEXT NOT NULL REFERENCES blobs(hash),commands TEXT NOT NULL,name TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'pending',error TEXT,PRIMARY KEY(ref,worker));
      CREATE TABLE IF NOT EXISTS scope_blobs(scope TEXT NOT NULL,hash TEXT NOT NULL REFERENCES blobs(hash),PRIMARY KEY(scope,hash));
      CREATE TABLE IF NOT EXISTS blob_uploads(scope TEXT NOT NULL,hash TEXT NOT NULL,size INTEGER NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(scope,hash));
      CREATE TABLE IF NOT EXISTS blob_parts(scope TEXT NOT NULL,hash TEXT NOT NULL,idx INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(scope,hash,idx));
      CREATE TABLE IF NOT EXISTS scope_resources(scope TEXT NOT NULL, kind TEXT NOT NULL, resource_id TEXT NOT NULL, PRIMARY KEY(scope,kind,resource_id));
      CREATE TABLE IF NOT EXISTS scope_runs(scope TEXT NOT NULL, run_id TEXT NOT NULL REFERENCES runs(id), PRIMARY KEY(scope,run_id));
      CREATE TABLE IF NOT EXISTS client_receipts(client_id TEXT NOT NULL REFERENCES clients(id), run_id TEXT NOT NULL REFERENCES runs(id), time INTEGER NOT NULL, PRIMARY KEY(client_id,run_id));
      CREATE TABLE IF NOT EXISTS project_heads(scope TEXT NOT NULL, project_id TEXT NOT NULL, snapshot_id TEXT NOT NULL REFERENCES snapshots(id), revision INTEGER NOT NULL, PRIMARY KEY(scope,project_id));
      CREATE TABLE IF NOT EXISTS remote_rules(scope TEXT NOT NULL,id TEXT NOT NULL,body TEXT NOT NULL,revision INTEGER NOT NULL, PRIMARY KEY(scope,id));
      CREATE TABLE IF NOT EXISTS remote_signals(scope TEXT NOT NULL,id TEXT NOT NULL,body TEXT NOT NULL, PRIMARY KEY(scope,id));
      CREATE TABLE IF NOT EXISTS rule_dispatch(scope TEXT NOT NULL,rule_id TEXT NOT NULL,event_id TEXT NOT NULL,revision INTEGER NOT NULL,status TEXT NOT NULL,due INTEGER NOT NULL,run_id TEXT,PRIMARY KEY(scope,rule_id,event_id));
      CREATE TABLE IF NOT EXISTS run_links(parent TEXT NOT NULL REFERENCES runs(id),child TEXT NOT NULL UNIQUE REFERENCES runs(id),label TEXT NOT NULL,PRIMARY KEY(parent,label));
      CREATE TABLE IF NOT EXISTS execution_policies(scope TEXT NOT NULL,level TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(scope,level,id));
      CREATE TABLE IF NOT EXISTS coordinator_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS run_digests(run_id TEXT PRIMARY KEY REFERENCES runs(id),digest TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS queue_order ON runs(status, created);
      PRAGMA user_version=2;
    `);
    if(!this.all('PRAGMA table_info(extension_deployments)').some(column=>column.name==='name'))
      this.db.exec("ALTER TABLE extension_deployments ADD COLUMN name TEXT NOT NULL DEFAULT ''");
  }
  close() { this.closed=true;for(const controller of this.distributed.values())controller.abort();this.db.close(); }
  private one(sql: string, ...args: (string | number | null)[]) { return this.db.prepare(sql).get(...args) as Row | undefined; }
  private all(sql: string, ...args: (string | number | null)[]) { return this.db.prepare(sql).all(...args) as Row[]; }
  private exec(sql: string, ...args: (string | number | null)[]) { return this.db.prepare(sql).run(...args); }
  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  private pendingEffect(id: string): boolean {
    return Boolean(this.one("SELECT node_id FROM effects WHERE run_id=? AND state='pending'",id));
  }
  private releaseLease(id: string, reason: string, otherwise: string) {
    const uncertain=this.pendingEffect(id)||Boolean(this.one("SELECT runs.id FROM run_links JOIN runs ON runs.id=run_links.child WHERE parent=? AND (runs.status='needs_review' OR EXISTS(SELECT 1 FROM effects WHERE effects.run_id=runs.id AND effects.state='pending'))",id));
    const status=uncertain?'needs_review':otherwise;
    this.exec('UPDATE runs SET status=?,worker=NULL,expires=NULL,error=? WHERE id=?',status,status==='needs_review'?'ambiguous_effect':null,id);
    this.event(id,status==='needs_review'?'needs_review':reason);
    if(['cancelled','expired','needs_review','failed'].includes(status))this.exec("UPDATE approvals SET status='closed' WHERE run_id=? AND status='pending'",id);
    if(this.distributed.has(id))this.distributed.get(id)!.abort();
    if(['cancelled','expired','needs_review','partial'].includes(status)){
      for(const row of this.all("SELECT runs.id FROM run_links JOIN runs ON runs.id=run_links.child WHERE parent=? AND runs.status IN ('queued','running','waiting_approval')",id))this.releaseLease(String(row.id),reason,otherwise);
    }
  }
  private event(id: string, kind: string, payload: unknown = {}) {
    this.exec('INSERT INTO events(run_id,kind,time,payload) VALUES(?,?,?,?)', id, kind, this.now(), json(payload));
  }
  private dependencies(graph:System):Record<string,System> {
    const found:Record<string,System>=Object.create(null);
    let visited=0;
    const visit=(current:System,ancestors:string[])=>{
      if(++visited>500) throw new ApiError(400,'dependency_limit');
      if(ancestors.includes(current.id)||ancestors.length>=8) throw new ApiError(400,'nested_cycle_or_limit');
      for(const node of current.nodes.filter(node=>node.kind==='system')){
        const release=this.one('SELECT graph FROM releases WHERE id=?',node.ref);
        if(!release) throw new ApiError(404,'missing_nested_release');
        const nested=JSON.parse(String(release.graph)) as System;
        found[node.ref]=nested;
        visit(nested,[...ancestors,current.id]);
      }
    };
    visit(graph,[]);
    if(Buffer.byteLength(json(found))>512*1024) throw new ApiError(413,'dependency_bundle_too_large');
    return found;
  }
  private nodePlacement(graph:System,worker:Worker){
    return [graph,...Object.values(this.dependencies(graph))].every(item=>item.nodes.every(node=>{
      const policy=node.placement;
      return !policy||(!policy.deviceId||policy.deviceId===worker.id)&&
        (policy.mode!=='desktop_only'||worker.kind==='desktop')&&(policy.mode!=='server_only'||worker.kind==='server');
    }));
  }
  private requirements(graph:System){
    return [...new Set([ ...releaseCapabilities(graph),...Object.values(this.dependencies(graph)).flatMap(releaseCapabilities) ])];
  }
  private findNode(runId:string,nodeId:string){
    let graph=JSON.parse(String(this.one('SELECT graph FROM releases WHERE id=(SELECT release_id FROM runs WHERE id=?)',runId)!.graph)) as System;
    const parts=nodeId.split('/');
    for(const [index,part] of parts.entries()){
      const node=graph.nodes.find(item=>item.id===part);
      if(!node)return;
      if(index===parts.length-1)return node;
      if(node.kind!=='system')return;
      graph=JSON.parse(String(this.one('SELECT graph FROM releases WHERE id=?',node.ref)!.graph)) as System;
    }
  }
  publish(value: unknown) {
    const graph = validateRelease(value);
    this.dependencies(graph);
    if (Buffer.byteLength(json(graph))>128*1024) throw new ApiError(413,'release_too_large');
    const id = hash(json(graph));
    this.exec('INSERT OR IGNORE INTO releases VALUES(?,?)', id, json(graph));
    return {id};
  }
  prepareBlob(scope:string,hashValue:string,size:number){
    if(!/^[a-f0-9]{64}$/.test(hashValue)||!Number.isInteger(size)||size<0||size>16*1024*1024)throw new ApiError(400,'invalid_blob');
    if(this.one('SELECT hash FROM scope_blobs WHERE scope=? AND hash=?',scope,hashValue))return {complete:true,missing:[]};
    const current=this.one('SELECT size FROM blob_uploads WHERE scope=? AND hash=?',scope,hashValue);
    if(current&&current.size!==size)throw new ApiError(409,'upload_conflict');
    if(!current&&Number(this.one('SELECT COUNT(*) AS count FROM blob_uploads WHERE scope=?',scope)!.count)>=100)throw new ApiError(429,'upload_budget');
    this.exec('INSERT OR IGNORE INTO blob_uploads VALUES(?,?,?,?)',scope,hashValue,size,this.now());
    const present=new Set(this.all('SELECT idx FROM blob_parts WHERE scope=? AND hash=?',scope,hashValue).map(row=>Number(row.idx)));
    return {complete:false,missing:Array.from({length:Math.ceil(size/(256*1024))},(_,index)=>index).filter(index=>!present.has(index))};
  }
  uploadBlobPart(scope:string,hashValue:string,index:number,data:string){
    const upload=this.one('SELECT size FROM blob_uploads WHERE scope=? AND hash=?',scope,hashValue);
    if(!upload)throw new ApiError(404,'upload_not_found');
    const size=Number(upload.size),expected=Math.min(256*1024,size-index*256*1024);
    const bytes=Buffer.from(data,'base64');
    if(!Number.isInteger(index)||index<0||expected<=0||bytes.length!==expected||bytes.toString('base64')!==data)throw new ApiError(400,'invalid_blob_part');
    const previous=this.one('SELECT data FROM blob_parts WHERE scope=? AND hash=? AND idx=?',scope,hashValue,index);
    if(previous&&previous.data!==data)throw new ApiError(409,'upload_conflict');
    this.exec('INSERT OR IGNORE INTO blob_parts VALUES(?,?,?,?)',scope,hashValue,index,data);
  }
  abortBlob(scope:string,hashValue:string){return this.tx(()=>{this.exec('DELETE FROM blob_parts WHERE scope=? AND hash=?',scope,hashValue);this.exec('DELETE FROM blob_uploads WHERE scope=? AND hash=?',scope,hashValue);return {aborted:true};});}
  commitBlob(scope:string,hashValue:string){
    return this.tx(()=>{
      if(this.one('SELECT hash FROM scope_blobs WHERE scope=? AND hash=?',scope,hashValue))return {hash:hashValue};
      const upload=this.one('SELECT size FROM blob_uploads WHERE scope=? AND hash=?',scope,hashValue);
      if(!upload)throw new ApiError(404,'upload_not_found');
      const parts=this.all('SELECT data FROM blob_parts WHERE scope=? AND hash=? ORDER BY idx',scope,hashValue);
      const bytes=Buffer.concat(parts.map(row=>Buffer.from(String(row.data),'base64')));
      if(bytes.length!==upload.size||createHash('sha256').update(bytes).digest('hex')!==hashValue)throw new ApiError(409,'blob_hash_mismatch');
      this.exec('INSERT OR IGNORE INTO blobs VALUES(?,?)',hashValue,bytes.toString('base64'));
      this.exec('INSERT OR IGNORE INTO blob_sizes VALUES(?,?)',hashValue,bytes.length);
      this.exec('INSERT OR IGNORE INTO scope_blobs VALUES(?,?)',scope,hashValue);
      this.exec('DELETE FROM blob_parts WHERE scope=? AND hash=?',scope,hashValue);
      this.exec('DELETE FROM blob_uploads WHERE scope=? AND hash=?',scope,hashValue);
      return {hash:hashValue};
    });
  }
  commitSnapshot(scope:string,manifest:{path:string;encoding:'utf8'|'base64';hash:string}[]){
    return this.tx(()=>{
      const paths=new Set<string>();let total=0;
      for(const file of manifest){
        validateRelativePath(file.path);
        if(paths.has(file.path.toLowerCase()))throw new ApiError(400,'duplicate_snapshot_path');
        paths.add(file.path.toLowerCase());
        if(!this.one('SELECT hash FROM scope_blobs WHERE scope=? AND hash=?',scope,file.hash))throw new ApiError(403,'blob_not_granted');
        const content=Buffer.from(String(this.one('SELECT content FROM blobs WHERE hash=?',file.hash)!.content),'base64');
        if(file.encoding==='utf8'&&!Buffer.from(content.toString('utf8'),'utf8').equals(content))throw new ApiError(400,'invalid_utf8_blob');
        total+=content.length;
      }
      if(total>64*1024*1024)throw new ApiError(413,'snapshot_too_large');
      const sorted=manifest.slice().sort((a,b)=>a.path.localeCompare(b.path));
      const id=hash(json(sorted));
      this.exec('INSERT OR IGNORE INTO snapshots VALUES(?,?)',id,json(sorted));
      if(scope!=='owner')this.grantResource(scope,'snapshot',id);
      return {id,manifest:sorted};
    });
  }
  private snapshotManifest(id:string){
    const row=this.one('SELECT manifest FROM snapshots WHERE id=?',id);
    if(!row)throw new ApiError(404,'missing_snapshot');
    return JSON.parse(String(row.manifest)) as {path:string;encoding:'utf8'|'base64';hash:string}[];
  }
  private snapshotSize(id:string){
    return this.snapshotManifest(id).reduce((size,file)=>size+Number(this.one('SELECT size FROM blob_sizes WHERE hash=?',file.hash)!.size),0);
  }
  workerBlob(id:string,worker:Worker,epoch:number,hashValue:string,index:number){
    this.lease(id,worker,epoch);
    const snapshotId=this.get(id).request.snapshotId;
    if(!snapshotId||!this.snapshotManifest(snapshotId).some(file=>file.hash===hashValue))throw new ApiError(403,'blob_not_granted');
    return this.blobPart(hashValue,index);
  }
  private blobPart(hashValue:string,index:number){
    const size=Number(this.one('SELECT size FROM blob_sizes WHERE hash=?',hashValue)!.size);
    const offset=index*256*1024;
    if(!Number.isInteger(index)||offset<0||offset>=size)throw new ApiError(400,'invalid_blob_part');
    const end=Math.min(size,offset+256*1024),aligned=Math.floor(offset/3)*3;
    const startCharacter=aligned/3*4,endCharacter=Math.ceil(end/3)*4;
    const encoded=String(this.one('SELECT substr(content,?,?) AS part FROM blobs WHERE hash=?',startCharacter+1,endCharacter-startCharacter,hashValue)!.part);
    return {data:Buffer.from(encoded,'base64').subarray(offset-aligned,end-aligned).toString('base64')};
  }
  publishSnapshot(files: {path:string;encoding:'utf8'|'base64';content:string}[]) {
    return this.tx(() => {
      const paths = new Set<string>();
      const manifest = files.map(file => {
        if (file.path.split('/').some(part=>!part || part==='.' || part==='..' || !/^[A-Za-z0-9_. -]+$/.test(part) || ['.git','.mocu','settings.json'].includes(part.toLowerCase()) || part.toLowerCase().startsWith('.env') || /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))
          || paths.has(file.path.toLowerCase())) throw new ApiError(400,'invalid_snapshot_path');
        paths.add(file.path.toLowerCase());
        const bytes=Buffer.from(file.content,file.encoding==='base64'?'base64':'utf8');
        if(file.encoding==='base64'&&bytes.toString('base64')!==file.content) throw new ApiError(400,'invalid_base64');
        const digest=createHash('sha256').update(bytes).digest('hex');
        this.exec('INSERT OR IGNORE INTO blobs VALUES(?,?)',digest,bytes.toString('base64'));this.exec('INSERT OR IGNORE INTO blob_sizes VALUES(?,?)',digest,bytes.length);
        return {path:file.path,encoding:file.encoding,hash:digest};
      }).sort((a,b)=>a.path.localeCompare(b.path));
      const id = hash(json(manifest));
      this.exec('INSERT OR IGNORE INTO snapshots VALUES(?,?)',id,json(manifest));
      return {id,manifest};
    });
  }
  snapshot(id: string) {
    const row = this.one('SELECT manifest FROM snapshots WHERE id=?',id);
    if (!row) throw new ApiError(404,'missing_snapshot');
    const manifest = JSON.parse(String(row.manifest)) as {path:string;encoding:'utf8'|'base64';hash:string}[];
    return {id, files:manifest.map(file=>{
      const encoded=String(this.one('SELECT content FROM blobs WHERE hash=?',file.hash)!.content);
      return {...file,content:file.encoding==='utf8'?Buffer.from(encoded,'base64').toString('utf8'):encoded};
    })};
  }
  createPairing(grant:PairingGrant) {
    if(grant.role==='client'&&(grant.scope==='owner'||!grant.devices.length||!grant.capabilities.length)) throw new ApiError(400,'empty_client_grant');
    const code=randomBytes(24).toString('hex');
    const expires=this.now()+600_000;
    this.exec('INSERT INTO pairing_tickets VALUES(?,?,?)',hash(code),json(grant),expires);
    return {code,expires};
  }
  redeemPairing(code:string) {
    return this.tx(()=>{
      const ticket=this.one('SELECT * FROM pairing_tickets WHERE code=? AND expires>?',hash(code),this.now());
      if(!ticket) throw new ApiError(401,'invalid_pairing');
      const grant=JSON.parse(String(ticket.grant_json)) as PairingGrant;
      const token=randomBytes(32).toString('hex');
      if(grant.role==='worker'){
        if(this.one('SELECT id FROM devices WHERE id=?',grant.id)) throw new ApiError(409,'device_exists');
        this.exec('INSERT INTO devices(id,kind,token) VALUES(?,?,?)',grant.id,grant.kind,hash(token));
        this.exec('INSERT INTO worker_grants VALUES(?,?)',grant.id,json(grant.capabilities));
      }else{
        if(this.one('SELECT id FROM clients WHERE id=?',grant.id)) throw new ApiError(409,'client_exists');
        this.exec('INSERT INTO clients(id,token,scope,capabilities,devices) VALUES(?,?,?,?,?)',grant.id,hash(token),grant.scope,json(grant.capabilities),json(grant.devices));
      }
      this.exec('DELETE FROM pairing_tickets WHERE code=?',hash(code));
      return {id:grant.id,role:grant.role,scope:grant.scope,token};
    });
  }
  authenticateClient(token:string):ClientGrant|undefined{
    const row=this.one('SELECT * FROM clients WHERE token=? AND revoked=0',hash(token));
    return row&&{id:String(row.id),scope:String(row.scope),capabilities:JSON.parse(String(row.capabilities)),devices:JSON.parse(String(row.devices))};
  }
  ensureClient(client:ClientGrant){
    if(!this.one('SELECT id FROM clients WHERE id=? AND scope=? AND revoked=0',client.id,client.scope))throw new ApiError(403,'client_revoked');
  }
  clientHasServer(client:ClientGrant,id:string){
    this.ensureClient(client);
    return client.devices.includes(id)&&!!this.one("SELECT id FROM devices WHERE id=? AND kind='server' AND revoked=0",id);
  }
  grantExtensions(id:string,worker:string,commands:string[]){
    const client=this.one('SELECT devices,capabilities FROM clients WHERE id=? AND revoked=0',id);
    const device=this.one("SELECT capabilities FROM devices WHERE id=? AND kind='server' AND revoked=0",worker);
    if(!client||!device||!JSON.parse(String(client.devices)).includes(worker))throw new ApiError(403,'device_not_granted');
    const available=new Set<string>(JSON.parse(String(device.capabilities)));
    const capabilities=new Set<string>(JSON.parse(String(client.capabilities)));
    for(const command of commands)if(command===extensionInstallCapability||available.has(command)&&/^tool\.[a-f0-9]{64}$/.test(command))capabilities.add(command);
    if(capabilities.size>2048)throw new ApiError(400,'too_many_capabilities');
    this.exec('UPDATE clients SET capabilities=? WHERE id=?',json([...capabilities]),id);
    return {ok:true};
  }
  deployExtension(client:ClientGrant,hashValue:string){
    if(!client.capabilities.includes(extensionInstallCapability))throw new ApiError(403,'extension_install_not_granted');
    if(!this.one('SELECT hash FROM scope_blobs WHERE scope=? AND hash=?',client.scope,hashValue))throw new ApiError(403,'blob_not_granted');
    const blob=this.one('SELECT content FROM blobs WHERE hash=?',hashValue)!;
    const pkg=extensionPackageSchema.parse(JSON.parse(Buffer.from(String(blob.content),'base64').toString('utf8')));
    const ref='ext-'+hash(json([client.scope,hashValue]));
    const servers=client.devices.filter(id=>this.one("SELECT id FROM devices WHERE id=? AND kind='server' AND revoked=0",id));
    if(!servers.length)throw new ApiError(409,'no_server_worker');
    return this.tx(()=>{
      for(const worker of servers)this.exec('INSERT OR IGNORE INTO extension_deployments(ref,worker,scope,hash,commands,name) VALUES(?,?,?,?,?,?)',ref,worker,client.scope,hashValue,json(pkg.commands),pkg.id);
      this.exec("UPDATE extension_deployments SET status='pending',error=NULL WHERE scope=? AND ref=? AND status='failed'",client.scope,ref);
      return {ref};
    });
  }
  private deployment(row:Row):ExtensionDeployment{
    return {ref:String(row.ref),worker:String(row.worker),hash:String(row.hash),size:Number(row.size),commands:JSON.parse(String(row.commands)),status:row.status as ExtensionDeployment['status'],...(row.error?{error:String(row.error)}:{})};
  }
  clientDeployments(client:ClientGrant,ref:string){
    return this.all('SELECT d.*,s.size FROM extension_deployments d JOIN blob_sizes s ON d.hash=s.hash WHERE d.scope=? AND d.ref=?',client.scope,ref)
      .filter(row=>client.devices.includes(String(row.worker))).map(row=>this.deployment(row));
  }
  workerDeployments(worker:Worker){
    if(worker.kind!=='server')throw new ApiError(403,'not_server_worker');
    return this.all('SELECT d.*,s.size FROM extension_deployments d JOIN blob_sizes s ON d.hash=s.hash WHERE d.worker=?',worker.id).map(row=>this.deployment(row));
  }
  extensionPart(worker:Worker,ref:string,index:number){
    const row=this.one('SELECT hash FROM extension_deployments WHERE ref=? AND worker=?',ref,worker.id);
    if(!row||worker.kind!=='server')throw new ApiError(403,'extension_not_granted');
    return this.blobPart(String(row.hash),index);
  }
  extensionStatus(worker:Worker,ref:string,status:ExtensionDeployment['status'],error?:string){
    if(worker.kind!=='server'||!this.exec('UPDATE extension_deployments SET status=?,error=? WHERE worker=? AND ref=?',status,error??null,worker.id,ref).changes)throw new ApiError(403,'extension_not_granted');
    return {ok:true};
  }
  private deploymentCapabilities(scope?:string,worker?:string){
    const rows=scope?this.all('SELECT ref,commands FROM extension_deployments WHERE scope=?',scope):this.all('SELECT ref,commands FROM extension_deployments WHERE worker=?',worker!);
    return rows.flatMap(row=>(JSON.parse(String(row.commands)) as string[]).map(command=>toolCapability('extension',String(row.ref),command)));
  }
  revokeClient(id:string) {
    if(!this.exec('UPDATE clients SET revoked=1 WHERE id=? AND revoked=0',id).changes) throw new ApiError(404,'client_not_found');
  }
  private grantResource(scope:string,kind:string,id:string){
    this.exec('INSERT OR IGNORE INTO scope_resources VALUES(?,?,?)',scope,kind,id);
  }
  private requireResource(scope:string,kind:string,id:string){
    if(!this.one('SELECT resource_id FROM scope_resources WHERE scope=? AND kind=? AND resource_id=?',scope,kind,id)) throw new ApiError(403,'resource_not_granted');
  }
  private validateClientRelease(client:ClientGrant, graph:System){
    const dependencies=this.dependencies(graph);
    for(const id of Object.keys(dependencies)) this.requireResource(client.scope,'release',id);
    const capabilities=[...releaseCapabilities(graph),...Object.values(dependencies).flatMap(releaseCapabilities)];
    const granted=new Set([...client.capabilities,...this.deploymentCapabilities(client.scope)]);
    if(capabilities.some(capability=>!granted.has(capability))) throw new ApiError(403,'capability_not_granted');
  }
  revokeResource(scope:string,kind:'release'|'snapshot',id:string){
    return this.tx(()=>{
      this.requireResource(scope,kind,id);
      this.exec('DELETE FROM scope_resources WHERE scope=? AND kind=? AND resource_id=?',scope,kind,id);
      const uses=(request:RunRequest)=>{
        if(kind==='snapshot')return request.snapshotId===id;
        if(request.releaseId===id)return true;
        const graph=JSON.parse(String(this.one('SELECT graph FROM releases WHERE id=?',request.releaseId)!.graph)) as System;
        return Object.prototype.hasOwnProperty.call(this.dependencies(graph),id);
      };
      for(const row of this.all("SELECT runs.id,runs.request FROM runs JOIN scope_runs ON runs.id=scope_runs.run_id WHERE scope=? AND status IN ('queued','running','waiting_approval')",scope)){
        if(uses(requestSchema.parse(JSON.parse(String(row.request)))))this.releaseLease(String(row.id),'resource_revoked','cancelled');
      }
      for(const row of this.all('SELECT schedules.id,schedules.request FROM schedules JOIN scoped_schedules ON schedules.id=scoped_schedules.id WHERE scope=?',scope)){
        if(uses(requestSchema.parse(JSON.parse(String(row.request)))))this.exec('UPDATE schedules SET next=NULL WHERE id=?',String(row.id));
      }
      for(const row of this.all('SELECT * FROM remote_rules WHERE scope=?',scope)){
        const rule=remoteRuleSchema.parse(JSON.parse(String(row.body)));
        if(uses(rule.request))this.exec('UPDATE remote_rules SET body=?,revision=revision+1 WHERE scope=? AND id=?',json({...rule,rule:{...rule.rule,mode:'paused'}}),scope,String(row.id));
      }
      if(kind==='snapshot'){
        const retained=new Set(this.all("SELECT resource_id FROM scope_resources WHERE scope=? AND kind='snapshot'",scope).flatMap(row=>this.snapshotManifest(String(row.resource_id)).map(file=>file.hash)));
        for(const file of this.snapshotManifest(id))if(!retained.has(file.hash))this.exec('DELETE FROM scope_blobs WHERE scope=? AND hash=?',scope,file.hash);
      }
      return {id,status:'revoked'};
    });
  }
  clientPublish(client:ClientGrant,value:unknown) {
    const graph=validateRelease(value);
    this.validateClientRelease(client,graph);
    const release=this.publish(graph);
    this.grantResource(client.scope,'release',release.id);
    return release;
  }
  clientSnapshot(client:ClientGrant,files:Parameters<Queue['publishSnapshot']>[0]){
    const snapshot=this.publishSnapshot(files);
    this.grantResource(client.scope,'snapshot',snapshot.id);
    for(const file of snapshot.manifest)this.exec('INSERT OR IGNORE INTO scope_blobs VALUES(?,?)',client.scope,file.hash);
    return snapshot;
  }
  clientGetSnapshot(client:ClientGrant,id:string){
    this.requireResource(client.scope,'snapshot',id);
    return this.snapshot(id);
  }
  projectHead(client:ClientGrant,projectId:string){
    const row=this.one('SELECT snapshot_id,revision FROM project_heads WHERE scope=? AND project_id=?',client.scope,projectId);
    return row?{snapshotId:String(row.snapshot_id),revision:Number(row.revision)}:null;
  }
  updateProject(client:ClientGrant,projectId:string,base:number,snapshotId:string){
    this.requireResource(client.scope,'snapshot',snapshotId);
    return this.tx(()=>{
      const current=this.projectHead(client,projectId);
      if(current?.snapshotId===snapshotId) return current;
      if((current?.revision??0)!==base) throw new ApiError(409,'project_conflict');
      const revision=base+1;
      this.exec('INSERT INTO project_heads VALUES(?,?,?,?) ON CONFLICT(scope,project_id) DO UPDATE SET snapshot_id=excluded.snapshot_id,revision=excluded.revision',client.scope,projectId,snapshotId,revision);
      return {snapshotId,revision};
    });
  }
  applyChanges(client:ClientGrant,projectId:string,runId:string){
    const run=this.clientRun(client,runId);
    if(run.status!=='succeeded'||!run.request.snapshotId)throw new ApiError(409,'run_has_no_completed_snapshot');
    const proposed=z.object({changeset:z.array(fileChangeSchema).max(50)}).passthrough().parse(run.result).changeset;
    const original=this.snapshot(run.request.snapshotId).files;
    const head=this.projectHead(client,projectId);
    if(!head)throw new ApiError(404,'project_not_found');
    const current=this.snapshot(head.snapshotId).files;
    const files=new Map(current.map(file=>[file.path,file]));
    const conflicts:string[]=[];
    for(const change of proposed){
      if(change.file&&change.file.path!==change.path)throw new ApiError(400,'invalid_changeset');
      if((original.find(file=>file.path===change.path)?.hash??null)!==change.baseHash)throw new ApiError(409,'invalid_changeset_base');
      const currentHash=files.get(change.path)?.hash??null;
      const nextHash=change.file?createHash('sha256').update(Buffer.from(change.file.content,change.file.encoding==='base64'?'base64':'utf8')).digest('hex'):null;
      if(currentHash===nextHash)continue;
      if(currentHash!==change.baseHash){conflicts.push(change.path);continue;}
      if(change.file)files.set(change.path,{...change.file,hash:nextHash!});
      else files.delete(change.path);
    }
    if(conflicts.length)return {status:'conflict',conflicts,head};
    const selected=[...files.values()].map(({path,encoding,content})=>({path,encoding,content}));
    const total=selected.reduce((sum,file)=>sum+Buffer.byteLength(file.content),0);
    if(total>64*1024*1024)throw new ApiError(413,'snapshot_too_large');
    const manifest=selected.map(file=>{const bytes=Buffer.from(file.content,file.encoding==='base64'?'base64':'utf8');const digest=createHash('sha256').update(bytes).digest('hex');this.exec('INSERT OR IGNORE INTO blobs VALUES(?,?)',digest,bytes.toString('base64'));this.exec('INSERT OR IGNORE INTO blob_sizes VALUES(?,?)',digest,bytes.length);this.exec('INSERT OR IGNORE INTO scope_blobs VALUES(?,?)',client.scope,digest);return {path:file.path,encoding:file.encoding,hash:digest};});
    const next=this.commitSnapshot(client.scope,manifest);
    return {status:'applied',head:this.updateProject(client,projectId,head.revision,next.id)};
  }
  setPolicy(scope:string,level:unknown,id:string,expected:number,value:unknown){
    const type=policyLevel.parse(level),definition=policyDefinition.parse(value);
    return this.tx(()=>{
      const previous=this.one('SELECT revision,body FROM execution_policies WHERE scope=? AND level=? AND id=?',scope,type,id);
      if(previous?.body===json(definition))return {revision:Number(previous.revision)};
      if(Number(previous?.revision??0)!==expected)throw new ApiError(409,'stale_revision');
      const revision=expected+1;
      this.exec('INSERT INTO execution_policies VALUES(?,?,?,?,?) ON CONFLICT(scope,level,id) DO UPDATE SET revision=excluded.revision,body=excluded.body',scope,type,id,revision,json(definition));
      return {revision};
    });
  }
  policies(scope:string):PolicyRule[]{
    return this.all('SELECT * FROM execution_policies WHERE scope=?',scope).map(row=>({level:policyLevel.parse(row.level),id:String(row.id),revision:Number(row.revision),definition:policyDefinition.parse(JSON.parse(String(row.body)))}));
  }
  private resolveRequest(scope:string,request:RunRequest):RunRequest{
    const {policyVersion:_version,intentHash:_hash,...original}=request;
    if(!original.policyContext)return original;
    try{
      const result=resolvePolicy(this.policies(scope),original.policyContext,original.placement);
      return {...original,placement:result.placement,policyVersion:result.rules,intentHash:hash(json(original))};
    }catch(error){throw new ApiError(409,'policy_conflict',error instanceof Error?error.message:String(error));}
  }
  private clientRequest(client:ClientGrant,value:unknown){
    const request=this.resolveRequest(client.scope,requestSchema.parse(value));
    this.requireResource(client.scope,'release',request.releaseId);
    if(request.snapshotId) this.requireResource(client.scope,'snapshot',request.snapshotId);
    const graph=JSON.parse(String(this.one('SELECT graph FROM releases WHERE id=?',request.releaseId)!.graph)) as System;
    this.validateClientRelease(client,graph);
    const allowedDevices=client.devices.filter(id=>!request.placement.allowedDevices||request.placement.allowedDevices.includes(id));
    if(!allowedDevices.length||request.placement.deviceId&&!allowedDevices.includes(request.placement.deviceId)) throw new ApiError(403,'device_not_granted');
    return {...request,placement:{...request.placement,allowedDevices}};
  }
  clientSubmit(client:ClientGrant,value:unknown){
    const request=this.clientRequest(client,value);
    return this.tx(()=>{
      const run=this.insert({...request,requestId:'client-'+hash(json([client.scope,request.requestId]))});
      this.exec('INSERT OR IGNORE INTO scope_runs VALUES(?,?)',client.scope,String(run.id));
      return run;
    });
  }
  clientSchedule(client:ClientGrant,id:string,value:unknown,next:number,interval:number|null,calendar?:Calendar){
    const request=this.clientRequest(client,value);
    const scheduleId='scoped-'+hash(json([client.scope,id]));
    const fingerprint=hash(json([request,next,interval,calendar]));
    return this.tx(()=>{
      const previous=this.one('SELECT fingerprint FROM scoped_schedules WHERE id=?',scheduleId);
      if(previous){
        if(previous.fingerprint!==fingerprint)throw new ApiError(409,'schedule_handoff_conflict');
        return {id:scheduleId};
      }
      this.schedule(scheduleId,request,next,interval,calendar);
      this.exec('INSERT INTO scoped_schedules(id,scope,fingerprint) VALUES(?,?,?)',scheduleId,client.scope,fingerprint);
      return {id:scheduleId};
    });
  }
  clientSchedules(client:ClientGrant){
    return this.all('SELECT schedules.* FROM schedules JOIN scoped_schedules ON schedules.id=scoped_schedules.id WHERE scope=?',client.scope).map(row=>({...row,request:JSON.parse(String(row.request))}));
  }
  clientPause(client:ClientGrant,id:string){
    return this.tx(()=>{
      const scope=this.one('SELECT * FROM scoped_schedules WHERE id=? AND scope=?',id,client.scope);
      if(!scope)throw new ApiError(404,'schedule_not_found');
      const schedule=this.one('SELECT next FROM schedules WHERE id=?',id)!;
      const next=schedule.next??scope.paused_next;
      this.exec('UPDATE scoped_schedules SET paused_next=? WHERE id=?',next,id);
      this.pauseSchedule(id);
      return {id,next};
    });
  }
  clientRuns(client:ClientGrant,inbox=false){
    return this.all(inbox?
      "SELECT runs.* FROM runs JOIN scope_runs ON runs.id=scope_runs.run_id LEFT JOIN client_receipts ON client_receipts.run_id=runs.id AND client_receipts.client_id=? WHERE scope_runs.scope=? AND client_receipts.run_id IS NULL AND runs.status IN ('succeeded','failed','cancelled','expired','needs_review','partial') ORDER BY created LIMIT 200":
      'SELECT runs.* FROM runs JOIN scope_runs ON runs.id=scope_runs.run_id WHERE scope_runs.scope=? ORDER BY created DESC LIMIT 100',
      ...(inbox?[client.id,client.scope]:[client.scope])).map(row=>this.view(row));
  }
  clientRun(client:ClientGrant,id:string){
    if(!this.one('SELECT run_id FROM scope_runs WHERE scope=? AND run_id=?',client.scope,id)) throw new ApiError(404,'run_not_found');
    return this.get(id);
  }
  clientStatus(client:ClientGrant):ServerStatus {
    const now=this.now();
    const summary=(row:Row):ServerRunSummary=>{
      const id=String(row.id);
      const latest=this.one('SELECT kind,time,payload FROM events WHERE run_id=? ORDER BY seq DESC LIMIT 1',id);
      const payload=latest?JSON.parse(String(latest.payload)):null;
      const nodeId=typeof payload?.nodeId==='string'?payload.nodeId:null;
      const activeNode=nodeId?this.findNode(id,nodeId):undefined;
      const step=nodeId?activeNode?.title??nodeId:null;
      const agentName=activeNode?.kind==='agent'?activeNode.title:typeof row.agentName==='string'?row.agentName:undefined;
      const agentToolCalls=Number(this.one("SELECT COUNT(*) AS count FROM agent_progress WHERE run_id=? AND kind IN ('tool','read')",id)?.count??0);
      const waitingReasons=row.status==='queued'?[...new Set(this.plan(requestSchema.parse(JSON.parse(String(row.request)))).candidates.map(candidate=>candidate.reason))]:[];
      return {id,title:String(row.title??'Workflow'),status:String(row.status),worker:row.worker===null?null:String(row.worker),
        created:Number(row.created),updatedAt:Number(latest?.time??row.created),latestEvent:String(latest?.kind??row.status),step,waitingReasons,
        completedSteps:Number(this.one('SELECT COUNT(*) AS count FROM checkpoints WHERE run_id=?',id)?.count??0),agentName,agentToolCalls,error:row.error===null?null:String(row.error)};
    };
    const runFields="runs.id,runs.status,runs.worker,runs.created,runs.error,runs.request,json_extract(releases.graph,'$.name') AS title,(SELECT json_extract(value,'$.title') FROM json_each(releases.graph,'$.nodes') WHERE json_extract(value,'$.kind')='agent' LIMIT 1) AS agentName";
    const granted=new Set([...client.capabilities,...this.deploymentCapabilities(client.scope)]);
    const workers:ServerWorkerStatus[]=client.devices.map(id=>{
      const device=this.one('SELECT id,kind,seen,capabilities,revoked FROM devices WHERE id=?',id);
      if(!device)return {id,kind:'unknown',state:'unregistered',lastSeen:null,capabilities:[],activeRun:null};
      const seen=Number(device.seen);
      const active=this.one("SELECT id FROM runs WHERE worker=? AND status='running' AND expires>?",id,now);
      const state=device.revoked?'revoked':active?'busy':seen===0?'never_seen':seen<=now-presenceMs?'offline':'ready';
      const visible=active&&this.one(`SELECT ${runFields} FROM runs JOIN releases ON releases.id=runs.release_id WHERE runs.id=? AND EXISTS(SELECT 1 FROM scope_runs WHERE scope=? AND (run_id=runs.id OR run_id=(SELECT parent FROM run_links WHERE child=runs.id)))`,String(active.id),client.scope);
      return {id,kind:device.kind as Worker['kind'],state,lastSeen:seen||null,
        capabilities:(JSON.parse(String(device.capabilities)) as string[]).filter(capability=>granted.has(capability)),activeRun:visible?summary(visible):null};
    });
    const runRows=`SELECT ${runFields} FROM runs JOIN releases ON releases.id=runs.release_id JOIN scope_runs ON runs.id=scope_runs.run_id WHERE scope=?`;
    const runs=[...this.all(`${runRows} AND runs.status IN ('running','waiting_approval','queued','needs_review') ORDER BY runs.created DESC`,client.scope),...this.all(`${runRows} AND runs.status NOT IN ('running','waiting_approval','queued','needs_review') ORDER BY runs.created DESC LIMIT 50`,client.scope)].map(summary);
    const counts=Object.fromEntries(this.all('SELECT status,COUNT(*) AS count FROM runs JOIN scope_runs ON scope_runs.run_id=runs.id WHERE scope=? GROUP BY status',client.scope).map(row=>[String(row.status),Number(row.count)]));
    const extensions=this.all('SELECT ref,name,worker,status,error FROM extension_deployments WHERE scope=? ORDER BY rowid DESC LIMIT 100',client.scope)
      .filter(row=>client.devices.includes(String(row.worker))).map(row=>({ref:String(row.ref),name:String(row.name||row.ref),worker:String(row.worker),status:row.status as ExtensionDeployment['status'],...(row.error?{error:String(row.error)}:{})}));
    return {version:1,liveRuns:true,chatReasoning:true,extensions,serverTime:now,heartbeatTimeoutMs:presenceMs,workers,runs,counts,
      approvals:this.pendingApprovalRows(client).map(row=>({id:String(row.id),runId:String(row.run_id),nodeId:String(row.node_id),created:Number(row.created)})),
      scheduled:Number(this.one('SELECT COUNT(*) AS count FROM schedules JOIN scoped_schedules ON schedules.id=scoped_schedules.id WHERE scope=? AND next IS NOT NULL',client.scope)?.count??0),recoveryHold:this.recoveryHold()};
  }
  clientReceipt(client:ClientGrant,id:string){
    const run=this.clientRun(client,id);
    if(!['succeeded','failed','cancelled','expired','needs_review','partial'].includes(run.status)) throw new ApiError(409,'run_incomplete');
    this.exec('INSERT OR IGNORE INTO client_receipts VALUES(?,?,?)',client.id,id,this.now());
  }
  pair(id: string, kind: Worker['kind']) {
    const token = randomBytes(32).toString('hex');
    try { this.exec('INSERT INTO devices(id,kind,token) VALUES(?,?,?)', id, kind, hash(token)); }
    catch { throw new ApiError(409, 'device_exists'); }
    return {id, token};
  }
  authenticate(token: string): Worker | undefined {
    const row = this.one('SELECT * FROM devices WHERE token=? AND revoked=0', hash(token));
    return row && {id: String(row.id), kind: row.kind as Worker['kind'], capabilities: JSON.parse(String(row.capabilities))};
  }
  revoke(id: string) {
    return this.tx(() => {
      if (!this.exec('UPDATE devices SET revoked=1 WHERE id=? AND revoked=0',id).changes) throw new ApiError(404,'device_not_found');
      for (const row of this.all("SELECT id FROM runs WHERE worker=? AND status='running'",id)) {
        this.releaseLease(String(row.id),'lease_revoked','queued');
      }
    });
  }
  heartbeat(worker: Worker, capabilities: string[]) {
    const grant=this.one('SELECT capabilities FROM worker_grants WHERE id=?',worker.id);
    if(grant){const approved=[...JSON.parse(String(grant.capabilities)) as string[],...this.deploymentCapabilities(undefined,worker.id)];capabilities=capabilities.filter(capability=>approved.includes(capability));}
    this.exec('UPDATE devices SET seen=?, capabilities=? WHERE id=? AND revoked=0',this.now(),json(capabilities),worker.id);
  }
  private recoveryHold(){return Boolean(this.one("SELECT key FROM coordinator_meta WHERE key='recovery_hold'"));}
  private insert(request: RunRequest) {
    if(this.recoveryHold())throw new ApiError(503,'recovery_hold');
    if (!this.one('SELECT id FROM releases WHERE id=?',request.releaseId)) throw new ApiError(404,'missing_resource');
    if(request.snapshotId){const size=this.snapshotSize(request.snapshotId);if(size>256*1024&&request.snapshotMode!=='workspace')throw new ApiError(400,'large_snapshot_requires_workspace_mode');}
    if(request.placement.strategy==='each'){
      const ids=request.placement.eachDevices!;
      const devices=ids.map(id=>this.one('SELECT kind FROM devices WHERE id=? AND revoked=0',id));
      if(devices.some(device=>!device)||devices[0]!.kind===devices[1]!.kind)throw new ApiError(400,'each_requires_server_and_desktop');
      if(request.placement.allowedDevices&&ids.some(id=>!request.placement.allowedDevices!.includes(id)))throw new ApiError(403,'device_not_granted');
      const graph=JSON.parse(String(this.one('SELECT graph FROM releases WHERE id=?',request.releaseId)!.graph)) as System;
      if([graph,...Object.values(this.dependencies(graph))].some(item=>item.nodes.some(effectful))&&!request.placement.allowDuplicateEffects)
        throw new ApiError(400,'duplicate_effects_require_explicit_permission');
    }
    if (Buffer.byteLength(json(request))>256*1024) throw new ApiError(413,'input_too_large');
    const existing = this.one('SELECT * FROM runs WHERE request_id=?',request.requestId);
    if (existing) {
      const pruned=this.one('SELECT digest FROM run_digests WHERE run_id=?',String(existing.id));
      const stored=JSON.parse(String(existing.request));
      if(request.intentHash&&stored.intentHash===request.intentHash)return this.view(existing);
      if(pruned?pruned.digest!==hash(json(request)):existing.request!==json(request))throw new ApiError(409,'idempotency_conflict');
      return this.view(existing);
    }
    if (Number(this.one("SELECT COUNT(*) AS count FROM runs WHERE status IN ('queued','running','waiting_approval')")!.count)>=1000) throw new ApiError(429,'queue_full');
    const id = randomUUID();
    this.exec("INSERT INTO runs(id,request_id,request,release_id,status,created) VALUES(?,?,?,?,'queued',?)",id,request.requestId,json(request),request.releaseId,this.now());
    this.event(id,'queued');
    return this.get(id);
  }
  submit(value: unknown) { return this.tx(() => this.insert(this.resolveRequest('owner',requestSchema.parse(value)))); }
  private view(row: Row): {[key: string]: unknown; status: string; request: RunRequest; result: unknown} {
    const request=requestSchema.parse(JSON.parse(String(row.request)));
    return {...row, status: String(row.status), request, result: row.result === null ? null : JSON.parse(String(row.result)),
      ...(row.status==='queued'?{placementPlan:this.plan(request)}:{}),
      ...(request.placement.strategy!=='once'?{children:this.all('SELECT runs.id,runs.status,runs.worker,run_links.label FROM run_links JOIN runs ON runs.id=run_links.child WHERE parent=?',String(row.id))}:{})};
  }
  get(id: string) {
    const row = this.one('SELECT * FROM runs WHERE id=?',id);
    if (!row) throw new ApiError(404,'run_not_found');
    return this.view(row);
  }
  list() { return this.all('SELECT * FROM runs WHERE id NOT IN (SELECT child FROM run_links) ORDER BY created DESC LIMIT 100').map(row => this.view(row)); }
  devices() { return this.all('SELECT id,kind,seen,capabilities,revoked FROM devices').map(row=>({...row,capabilities:JSON.parse(String(row.capabilities))})); }
  resolvePlan(scope:string,request:RunRequest){const resolved=this.resolveRequest(scope,request);return {...this.plan(resolved),placement:resolved.placement,policyVersion:resolved.policyVersion};}
  plan(request:RunRequest) {
    const release=this.one('SELECT graph FROM releases WHERE id=?',request.releaseId);
    if (!release) throw new ApiError(404,'missing_resource');
    if(request.snapshotId){const size=this.snapshotSize(request.snapshotId);if(size>256*1024&&request.snapshotMode!=='workspace')throw new ApiError(400,'large_snapshot_requires_workspace_mode');}
    const graph=JSON.parse(String(release.graph)) as System;
    const requirements=this.requirements(graph);
    const candidates=this.all('SELECT * FROM devices WHERE revoked=0').filter(row=>!request.placement.allowedDevices||request.placement.allowedDevices.includes(String(row.id))).map(row=>{
      const worker:Worker={id:String(row.id),kind:row.kind as Worker['kind'],capabilities:JSON.parse(String(row.capabilities))};
      const missing=requirements.filter(capability=>!worker.capabilities.includes(capability));
      const reason=!eligible(request.placement,worker)||request.placement.strategy!=='split'&&!this.nodePlacement(graph,worker)?'policy_conflict':Number(row.seen)<=this.now()-presenceMs?'offline':missing.length?'missing_capability':
        this.one("SELECT id FROM runs WHERE status='running' AND worker=?",worker.id)?'busy':'ready';
      return {worker,reason,missing};
    });
    const selected=chooseWorker(request.placement,candidates.filter(candidate=>candidate.reason==='ready').map(candidate=>candidate.worker),requirements);
    const steps=request.placement.strategy==='split'?graph.nodes.filter(node=>!['input','condition','skill'].includes(node.kind)).map(node=>{
      const required=['build.data.v1',...nodeCapabilities(node),...(node.kind==='system'?this.requirements(this.dependencies(graph)[node.ref]):[])];
      const policy:RunRequest['placement']={...request.placement,strategy:'once',mode:node.placement?.mode??'auto',deviceId:node.placement?.deviceId??request.placement.deviceId,prefer:node.placement?.prefer??request.placement.prefer};
      const ready=candidates.filter(candidate=>eligible(policy,candidate.worker)&&required.every(cap=>candidate.worker.capabilities.includes(cap))&&candidate.reason!=='offline'&&candidate.reason!=='busy');
      return {nodeId:node.id,requirements:required,selected:chooseWorker(policy,ready.map(item=>item.worker),required)?.id??null};
    }):undefined;
    return {requirements,candidates,selected:selected?.id??null,...(steps?{steps}:{})};
  }
  private reap() {
    const now = this.now();
    for (const row of this.all("SELECT * FROM runs WHERE status IN ('queued','running','waiting_approval')")) {
      const request = requestSchema.parse(JSON.parse(String(row.request)));
      const id = String(row.id);
      if(!['queued','running','waiting_approval'].includes(String(this.one('SELECT status FROM runs WHERE id=?',id)?.status)))continue;
      if (request.deadline !== undefined && request.deadline <= now) {
        this.releaseLease(id,'expired','expired');
      } else if (row.status === 'running' && row.worker!==null && Number(row.expires) <= now && Number(row.epoch) >= 5) {
        this.releaseLease(id,'failed','failed');
        if (!this.pendingEffect(id)) this.exec("UPDATE runs SET error='retry_limit' WHERE id=?",id);
      } else if (row.status === 'running' && row.worker!==null && Number(row.expires) <= now) {
        this.releaseLease(id,'lease_expired','queued');
      }
    }
  }
  claim(worker: Worker) {
    return this.tx(() => {
      if(this.recoveryHold())return null;
      this.reap();
      const workers = this.all('SELECT * FROM devices WHERE revoked=0 AND seen>?',this.now()-presenceMs)
        .filter(row => !this.one("SELECT id FROM runs WHERE status='running' AND worker=?",String(row.id)))
        .map(row => ({id:String(row.id),kind:row.kind as Worker['kind'],capabilities:JSON.parse(String(row.capabilities))}));
      for (const row of this.all("SELECT * FROM runs WHERE status='queued' ORDER BY created,id")) {
        const request = requestSchema.parse(JSON.parse(String(row.request)));
        if(request.placement.strategy!=='once')continue;
        const graph = JSON.parse(String(this.one('SELECT graph FROM releases WHERE id=?',request.releaseId)!.graph));
        if (chooseWorker(request.placement,workers.filter(candidate=>this.nodePlacement(graph,candidate)),this.requirements(graph))?.id !== worker.id) continue;
        const id = String(row.id);
        const epoch = Number(row.epoch)+1;
        this.exec("UPDATE runs SET status='running',worker=?,epoch=?,expires=? WHERE id=?",worker.id,epoch,this.now()+leaseMs,id);
        this.event(id,'leased',{worker: worker.id, epoch,requirements:this.requirements(graph),placement:request.placement});
        const checkpoints = this.all('SELECT node_id,payload FROM checkpoints WHERE run_id=?',id).map(row=>({nodeId:row.node_id,payload:JSON.parse(String(row.payload))}));
        const large=request.snapshotId&&this.snapshotSize(request.snapshotId)>256*1024;
        const workspaceManifest=large?this.snapshotManifest(request.snapshotId!).map(file=>({...file,size:Number(this.one('SELECT size FROM blob_sizes WHERE hash=?',file.hash)!.size)})):undefined;
        const workspaceInput=request.snapshotId&&!large?{input:request.input,files:this.snapshot(request.snapshotId).files}:request.input;
        const input=request.snapshotMode==='workspace'?request.input:workspaceInput;
        const progress=journalEnabled(request)?this.all('SELECT * FROM agent_progress WHERE run_id=? ORDER BY position',id).map(row=>({nodeId:String(row.node_id),position:Number(row.position),kind:String(row.kind),value:JSON.parse(String(row.payload))})):undefined;
        return {id,epoch,leaseMs,graph,input,progress,workspaceInput,workspaceManifest,approval:request.approval,checkpoints,dependencies:this.dependencies(graph)};
      }
      return null;
    });
  }
  private lease(id: string, worker: Worker, epoch: number) {
    const row = this.one('SELECT * FROM runs WHERE id=?',id);
    if (!row || row.status !== 'running' || row.worker !== worker.id || row.epoch !== epoch || Number(row.expires)<=this.now())
      throw new ApiError(409,'lease_lost');
    const request = requestSchema.parse(JSON.parse(String(row.request)));
    if (request.deadline !== undefined && request.deadline <= this.now()) throw new ApiError(409,'lease_lost');
  }
  renew(id: string, worker: Worker, epoch: number) {
    return this.tx(() => {
      this.lease(id,worker,epoch);
      this.exec('UPDATE runs SET expires=? WHERE id=?',this.now()+leaseMs,id);
      this.exec('UPDATE devices SET seen=? WHERE id=? AND revoked=0',this.now(),worker.id);
      return {leaseMs};
    });
  }
  intent(id: string, worker: Worker, epoch: number, nodeId: string, parameters:unknown=null,journal=false) {
    return this.tx(() => {
      this.lease(id,worker,epoch);
      const node=this.findNode(id,nodeId);
      if(!node||!effectful(node))throw new ApiError(400,'unknown_effect');
      const run=this.get(id);
      const resumable=journal&&journalEnabled(run.request)&&node.kind==='agent';
      if(resumable&&this.one("SELECT 1 FROM effects WHERE run_id=? AND node_id=? AND state='resumable'",id,nodeId))return {approved:true};
      const root=String(this.one('SELECT parent FROM run_links WHERE child=?',id)?.parent??id);
      const daily=Number(this.one("SELECT COUNT(*) AS count FROM events WHERE kind='effect_intent' AND time>=?",this.now()-86400000)!.count);
      const limit=Number(process.env.MOCU_DAILY_EFFECT_LIMIT??1000);
      if(!Number.isFinite(limit)||daily>=limit)throw new ApiError(429,'effect_budget');
      const used=Number(this.one('SELECT COUNT(*) AS count FROM effects WHERE run_id=? OR run_id IN (SELECT child FROM run_links WHERE parent=?)',root,root)!.count);
      if(used>=(this.get(root).request.maxEffects??128))throw new ApiError(429,'effect_budget');
      if(run.request.approval==='effectful'){
        const params=json(parameters??null);
        if(Buffer.byteLength(params)>256*1024)throw new ApiError(413,'approval_parameters_too_large');
        const inputHash=hash(params);
        const previous=this.one('SELECT * FROM approvals WHERE run_id=? AND node_id=?',id,nodeId);
        if(previous&&(previous.input_hash!==inputHash||previous.release_id!==run.request.releaseId))throw new ApiError(409,'approval_conflict');
        if(previous?.status==='denied')throw new ApiError(403,'approval_denied');
        if(previous?.status!=='approved'){
          if(this.pendingEffect(id)){this.releaseLease(id,'needs_review','needs_review');return {approved:false};}
          if(!previous)this.exec('INSERT INTO approvals VALUES(?,?,?,?,?,?,?,?)',randomUUID(),id,nodeId,run.request.releaseId,inputHash,params,'pending',this.now());
          this.exec("UPDATE runs SET status='waiting_approval',worker=NULL,expires=NULL WHERE id=?",id);
          this.event(id,'waiting_approval',{nodeId});
          return {approved:false};
        }
      }
      if (this.one('SELECT state FROM effects WHERE run_id=? AND node_id=?',id,nodeId)) throw new ApiError(409,'effect_already_started');
      this.exec('INSERT INTO effects VALUES(?,?,?)',id,nodeId,resumable?'resumable':'pending');
      this.event(id,'effect_intent',{nodeId});
      return {approved:true};
    });
  }
  agentProgress(id:string,worker:Worker,epoch:number,nodeId:string,position:number,kind:'model'|'begin'|'tool'|'read',value:unknown){
    return this.tx(()=>{
      this.lease(id,worker,epoch);
      const state=this.one('SELECT state FROM effects WHERE run_id=? AND node_id=?',id,nodeId)?.state;
      if(!journalEnabled(this.get(id).request)||this.findNode(id,nodeId)?.kind!=='agent')throw new ApiError(409,'invalid_progress_state');
      const payload=json(value??null);
      const existing=this.one('SELECT kind,payload FROM agent_progress WHERE run_id=? AND node_id=? AND position=?',id,nodeId,position);
      if(existing){if(existing.kind===kind&&existing.payload===payload)return;throw new ApiError(409,'progress_conflict');}
      const last=this.one('SELECT MAX(position) AS position FROM agent_progress WHERE run_id=? AND node_id=?',id,nodeId);
      if(Number(last?.position??-1)+1!==position)throw new ApiError(409,'invalid_progress_position');
      if(kind==='begin'&&state==='pending')return;
      if(state!==(kind==='tool'?'pending':'resumable'))throw new ApiError(409,'invalid_progress_state');
      if(kind==='begin'){
        this.exec("UPDATE effects SET state='pending' WHERE run_id=? AND node_id=?",id,nodeId);
        return;
      }
      if(Buffer.byteLength(payload)>512*1024)throw new ApiError(413,'progress_entry_too_large');
      this.exec('INSERT INTO agent_progress VALUES(?,?,?,?,?)',id,nodeId,position,kind,payload);
      this.exec("UPDATE effects SET state='resumable' WHERE run_id=? AND node_id=?",id,nodeId);
      this.event(id,'agent_progress',{nodeId,position,kind});
    });
  }
  workerPolicy(id:string,worker:Worker,epoch:number){
    this.lease(id,worker,epoch);
    const run=this.get(id);
    return {placement:run.request.placement,policyVersion:run.request.policyVersion,worker:worker.id,plan:this.plan(run.request)};
  }
  workerSchedule(id:string,worker:Worker,epoch:number,nodeId:string,value:unknown){
    return this.tx(()=>{
      this.lease(id,worker,epoch);
      if(this.one('SELECT parent FROM run_links WHERE child=?',id))throw new ApiError(403,'child_cannot_schedule');
      const node=this.findNode(id,nodeId);
      const grants=node?.portableAgent?[node.portableAgent,...Object.values(node.portableAgent.library??{})].flatMap(agent=>agent.tools):[];
      if(!node||!(node.kind==='tool'&&node.ref==='schedule_action'&&node.command==='schedule_action'||grants.some(tool=>tool.kind==='tool'&&tool.ref==='schedule_action'&&tool.command==='schedule_action')))throw new ApiError(403,'schedule_tool_not_granted');
      if(!this.one("SELECT node_id FROM effects WHERE run_id=? AND node_id=? AND state='pending'",id,nodeId))throw new ApiError(409,'missing_effect_intent');
      const args=z.object({action:z.literal('create'),next:z.number().int().positive(),intervalMs:z.number().int().min(60_000).nullable(),calendar:calendarSchema.optional(),input:z.json(),releaseId:z.string().optional()}).strict().parse(value);
      if(args.next<this.now()+60_000)throw new ApiError(400,'schedule_must_be_future');
      const request=this.get(id).request;
      const graph=JSON.parse(String(this.one('SELECT graph FROM releases WHERE id=?',request.releaseId)!.graph)) as System;
      const target=args.releaseId??request.releaseId;
      if(target!==request.releaseId&&!Object.prototype.hasOwnProperty.call(this.dependencies(graph),target))throw new ApiError(403,'schedule_release_not_granted');
      const scheduleId='agent-schedule-'+hash(json([id,nodeId,args]));
      if(this.one('SELECT id FROM schedules WHERE id=?',scheduleId))return {id:scheduleId};
      const count=Number(this.one("SELECT COUNT(*) AS count FROM events WHERE run_id=? AND kind='schedule_created'",id)!.count);
      if(count>=4)throw new ApiError(429,'schedule_budget');
      this.schedule(scheduleId,{...request,requestId:scheduleId,releaseId:target,input:args.input,deadline:undefined,intentHash:undefined,policyContext:undefined},args.next,args.intervalMs,args.calendar);
      const scope=this.one('SELECT scope FROM scope_runs WHERE run_id=?',id);
      if(scope)this.exec('INSERT INTO scoped_schedules(id,scope,fingerprint) VALUES(?,?,?)',scheduleId,String(scope.scope),hash(json(args)));
      this.event(id,'schedule_created',{scheduleId,nodeId});
      return {id:scheduleId};
    });
  }
  checkpoint(id: string, worker: Worker, epoch: number, nodeId: string, payload: unknown) {
    return this.tx(() => {
      this.lease(id,worker,epoch);
      const node=this.findNode(id,nodeId);
      if(!node)throw new ApiError(400,'unknown_node');
      if(effectful(node)&&!this.one('SELECT state FROM effects WHERE run_id=? AND node_id=?',id,nodeId))throw new ApiError(409,'missing_effect_intent');
      const existing = this.one('SELECT payload FROM checkpoints WHERE run_id=? AND node_id=?',id,nodeId);
      if (existing && existing.payload !== json(payload)) throw new ApiError(409,'checkpoint_conflict');
      const size=Number(this.one('SELECT COALESCE(SUM(length(CAST(payload AS BLOB))),0) AS size FROM checkpoints WHERE run_id=?',id)!.size);
      if (!existing && size+Buffer.byteLength(json(payload))>4*1024*1024) throw new ApiError(413,'checkpoint_budget');
      this.exec('INSERT OR IGNORE INTO checkpoints VALUES(?,?,?)',id,nodeId,json(payload));
      this.exec("UPDATE effects SET state='completed' WHERE run_id=? AND node_id=?",id,nodeId);
      this.exec('DELETE FROM agent_progress WHERE run_id=? AND node_id=?',id,nodeId);
      if (!existing) this.event(id,'checkpoint',{nodeId});
    });
  }
  finish(id: string, worker: Worker, epoch: number, result: unknown, error?: string) {
    return this.tx(() => {
      this.lease(id,worker,epoch);
      if (this.pendingEffect(id)) { this.releaseLease(id,'needs_review','needs_review'); if(error)this.exec('UPDATE runs SET error=? WHERE id=?','ambiguous_effect — '+error.slice(0,2000),id); return this.get(id); }
      const status = error === undefined ? 'succeeded' : 'failed';
      this.exec('UPDATE runs SET status=?,result=?,error=?,expires=NULL WHERE id=?',status,json(result ?? null),error ?? null,id);
      this.event(id,status);
      this.emitRunSignal(id,status,result);
      return this.get(id);
    });
  }
  cancel(id: string) {
    return this.tx(() => {
      this.get(id);
      const row=this.get(id);
      if (['queued','running','waiting_approval'].includes(row.status)) this.releaseLease(id,'cancelled','cancelled');
      return this.get(id);
    });
  }
  abandon(id: string) {
    return this.tx(()=>{
      if (this.get(id).status!=='needs_review') throw new ApiError(409,'review_not_required');
      this.exec("UPDATE runs SET status='cancelled',error='ambiguous_effect_abandoned' WHERE id=?",id);
      this.event(id,'effect_abandoned');
      return this.get(id);
    });
  }
  private pendingApprovalRows(client?:ClientGrant){
    const rows=this.all("SELECT * FROM approvals WHERE status='pending' ORDER BY created LIMIT 200");
    return rows.filter(row=>!client||this.one('SELECT run_id FROM scope_runs WHERE scope=? AND (run_id=? OR run_id=(SELECT parent FROM run_links WHERE child=?))',client.scope,String(row.run_id),String(row.run_id)));
  }
  approvals(client?:ClientGrant){
    return this.pendingApprovalRows(client).map(row=>({...row,id:String(row.id),parameters:JSON.parse(String(row.parameters)),node:this.findNode(String(row.run_id),String(row.node_id))}));
  }
  resolveApproval(id:string,decision:'approve'|'deny',client?:ClientGrant){
    return this.tx(()=>{
      const row=this.one('SELECT * FROM approvals WHERE id=?',id);
      if(!row||client&&!this.one('SELECT run_id FROM scope_runs WHERE scope=? AND (run_id=? OR run_id=(SELECT parent FROM run_links WHERE child=?))',client.scope,String(row.run_id),String(row.run_id)))throw new ApiError(404,'approval_not_found');
      const runId=String(row.run_id);
      if(row.status!=='pending'||this.get(runId).status!=='waiting_approval')throw new ApiError(409,'approval_inactive');
      this.exec('UPDATE approvals SET status=? WHERE id=?',decision==='approve'?'approved':'denied',id);
      if(decision==='approve'){this.exec("UPDATE runs SET status='queued' WHERE id=?",runId);this.event(runId,'approval_granted',{id});}
      else this.releaseLease(runId,'approval_denied','cancelled');
      return {id,status:decision};
    });
  }
  events(after: number) {
    return this.all('SELECT * FROM events WHERE seq>? ORDER BY seq LIMIT 200',after).map(row => ({...row,kind:String(row.kind),payload:JSON.parse(String(row.payload))}));
  }
  inbox() {
    return this.all("SELECT runs.* FROM runs LEFT JOIN receipts ON runs.id=receipts.run_id WHERE status IN ('succeeded','failed','cancelled','expired','needs_review','partial') AND receipts.run_id IS NULL AND runs.id NOT IN (SELECT child FROM run_links) ORDER BY created LIMIT 200").map(row => this.view(row));
  }
  receipt(id: string) {
    const row = this.get(id);
    if (!['succeeded','failed','cancelled','expired','needs_review','partial'].includes(String(row.status))) throw new ApiError(409,'run_incomplete');
    this.exec('INSERT OR IGNORE INTO receipts VALUES(?,?)',id,this.now());
  }
  schedule(id: string, request: RunRequest, next: number, interval: number | null, calendar?:Calendar) {
    if(request.policyContext&&!request.policyVersion)request=this.resolveRequest('owner',request);
    if (!this.one('SELECT id FROM releases WHERE id=?',request.releaseId)) throw new ApiError(404,'missing_resource');
    if(request.snapshotId){const size=this.snapshotSize(request.snapshotId);if(size>256*1024&&request.snapshotMode!=='workspace')throw new ApiError(400,'large_snapshot_requires_workspace_mode');}
    if (Buffer.byteLength(json(request))>256*1024) throw new ApiError(413,'input_too_large');
    const occurrence='schedule-'+hash(json([id,next]));
    if (this.one('SELECT id FROM runs WHERE request_id=?',occurrence)) throw new ApiError(409,'occurrence_already_registered');
    this.exec('INSERT INTO schedules VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET request=excluded.request,next=excluded.next,interval_ms=excluded.interval_ms',id,json(request),next,interval);
    if(calendar)this.exec('INSERT OR REPLACE INTO schedule_calendars VALUES(?,?)',id,json({...calendar,day:calendar.day??Number(new Intl.DateTimeFormat('en-US',{timeZone:calendar.zone,day:'numeric'}).format(new Date(next)))}));
    else this.exec('DELETE FROM schedule_calendars WHERE id=?',id);
  }
  pauseSchedule(id:string) {
    if(!this.exec('UPDATE schedules SET next=NULL WHERE id=?',id).changes) throw new ApiError(404,'schedule_not_found');
    return {id,status:'paused'};
  }
  schedules() { return this.all('SELECT * FROM schedules').map(row => ({...row,request:JSON.parse(String(row.request))})); }
  binding(id: string, request: RunRequest) {
    if (!this.one('SELECT id FROM releases WHERE id=?',request.releaseId)) throw new ApiError(404,'missing_resource');
    if(request.snapshotId){const size=this.snapshotSize(request.snapshotId);if(size>256*1024&&request.snapshotMode!=='workspace')throw new ApiError(400,'large_snapshot_requires_workspace_mode');}
    this.exec('INSERT INTO bindings VALUES(?,?) ON CONFLICT(id) DO UPDATE SET request=excluded.request',id,json(request));
  }
  disableBinding(id:string) {
    if(!this.exec('DELETE FROM bindings WHERE id=?',id).changes) throw new ApiError(404,'binding_not_found');
    return {id,status:'disabled'};
  }
  ingress(id: string, key: string, input: RunRequest['input']) {
    const binding = this.one('SELECT request FROM bindings WHERE id=?',id);
    if (!binding) throw new ApiError(404,'binding_not_found');
    return this.submit({...JSON.parse(String(binding.request)),requestId:'event-'+hash(json([id,key])),input});
  }
  setRule(scope:string,value:unknown,client?:ClientGrant){
    const definition=remoteRuleSchema.parse(value);
    const request=client?this.clientRequest(client,definition.request):this.resolveRequest(scope,definition.request);
    if(!this.one('SELECT id FROM releases WHERE id=?',request.releaseId))throw new ApiError(404,'missing_resource');
    if(client&&definition.conditionModel&&!client.capabilities.includes(modelCapability(definition.conditionModel)))throw new ApiError(403,'capability_not_granted');
    const previous=this.one('SELECT revision,body FROM remote_rules WHERE scope=? AND id=?',scope,definition.id);
    const body=json({...definition,request});
    if(previous?.body===body)return {id:definition.id,revision:Number(previous.revision)};
    const revision=Number(previous?.revision??0)+1;
    this.exec('INSERT INTO remote_rules VALUES(?,?,?,?) ON CONFLICT(scope,id) DO UPDATE SET body=excluded.body,revision=excluded.revision',scope,definition.id,body,revision);
    return {id:definition.id,revision};
  }
  rules(scope:string){
    return this.all('SELECT body,revision FROM remote_rules WHERE scope=?',scope).map(row=>({...JSON.parse(String(row.body)),revision:row.revision}));
  }
  disableRule(scope:string,id:string){
    const row=this.one('SELECT body,revision FROM remote_rules WHERE scope=? AND id=?',scope,id);
    if(!row)throw new ApiError(404,'rule_not_found');
    const rule=remoteRuleSchema.parse(JSON.parse(String(row.body)));
    return this.setRule(scope,{...rule,rule:{...rule.rule,mode:'paused'}});
  }
  registerSignal(scope:string,value:unknown){return this.tx(()=>this.insertSignal(scope,signalSchema.parse(value)));}
  private insertSignal(scope:string,signal:RemoteSignal){
      const previous=this.one('SELECT body FROM remote_signals WHERE scope=? AND id=?',scope,signal.id);
      if(previous){
        if(previous.body!==json(signal))throw new ApiError(409,'event_conflict');
        return {id:signal.id,duplicate:true};
      }
      this.exec('INSERT INTO remote_signals VALUES(?,?,?)',scope,signal.id,json(signal));
      for(const row of this.all('SELECT * FROM remote_rules WHERE scope=?',scope)){
        const {id,rule}=remoteRuleSchema.parse(JSON.parse(String(row.body)));
        if(!['active','shadow'].includes(rule.mode)||!matches({...rule,id,updated:0},signal))continue;
        const now=this.now();
        const active=this.all("SELECT * FROM rule_dispatch WHERE scope=? AND rule_id=? AND status IN ('pending','queued','shadow') ORDER BY due DESC",scope,id);
        const recent=active.filter(item=>Number(item.due)>=now-86400000);
        const observed=Number(this.one("SELECT COUNT(*) AS count FROM rule_dispatch WHERE scope=? AND rule_id=? AND due>=?",scope,id,now-rule.minutes*60000)!.count)+1;
        const status=rule.mode==='shadow'?'shadow':recent.length>=rule.daily?'ignored':observed<rule.count?'observing':rule.cooldown&&recent.some(item=>Number(item.due)>now-rule.cooldown*1000)?'ignored':'pending';
        const due=now+rule.debounce*1000;
        this.exec('INSERT INTO rule_dispatch VALUES(?,?,?,?,?,?,NULL)',scope,id,signal.id,Number(row.revision),status,due);
        if(status==='pending'&&(rule.debounce||rule.concurrency==='merge'))this.exec("UPDATE rule_dispatch SET due=? WHERE scope=? AND rule_id=? AND status='pending'",due,scope,id);
      }
      return {id:signal.id,duplicate:false};
  }
  private dispatchRules(){
    for(const row of this.all("SELECT * FROM rule_dispatch WHERE status='pending' AND due<=? ORDER BY due",this.now())){
      const scope=String(row.scope),id=String(row.rule_id),eventId=String(row.event_id);
      if(this.one('SELECT status FROM rule_dispatch WHERE scope=? AND rule_id=? AND event_id=?',scope,id,eventId)?.status!=='pending')continue;
      const current=this.one('SELECT * FROM remote_rules WHERE scope=? AND id=?',scope,id);
      const status=(state:string,runId:string|null=null)=>this.exec('UPDATE rule_dispatch SET status=?,run_id=? WHERE scope=? AND rule_id=? AND event_id=?',state,runId,scope,id,eventId);
      if(!current||current.revision!==row.revision){status('skipped');continue;}
      const definition=remoteRuleSchema.parse(JSON.parse(String(current.body)));
      const rule=definition.rule;
      if(rule.mode!=='active'){status('skipped');continue;}
      const busy=this.all("SELECT runs.id FROM rule_dispatch JOIN runs ON runs.id=rule_dispatch.run_id WHERE scope=? AND rule_id=? AND runs.status IN ('queued','running','waiting_approval')",scope,id);
      if(busy.length&&rule.concurrency==='ignore'){status('ignored');continue;}
      if(busy.length&&['queue','merge'].includes(rule.concurrency))continue;
      if(rule.concurrency==='replace')for(const run of busy)this.releaseLease(String(run.id),'cancelled','cancelled');
      if(busy.some(run=>this.get(String(run.id)).status==='needs_review')){status('skipped');continue;}
      let event=signalSchema.parse(JSON.parse(String(this.one('SELECT body FROM remote_signals WHERE scope=? AND id=?',scope,eventId)!.body)));
      if(rule.concurrency==='merge'){
        const pending=this.all("SELECT event_id FROM rule_dispatch WHERE scope=? AND rule_id=? AND status='pending' AND revision=? AND due<=? AND event_id<>?",scope,id,Number(row.revision),this.now(),eventId);
        const others=pending.map(item=>signalSchema.parse(JSON.parse(String(this.one('SELECT body FROM remote_signals WHERE scope=? AND id=?',scope,String(item.event_id))!.body))));
        if(others.length){
          event={...event,text:[event,...others].map(item=>item.text).join('\n').slice(0,32000),data:[event,...others].map(item=>item.data??item.text)};
          for(const other of pending)this.exec("UPDATE rule_dispatch SET status='merged' WHERE scope=? AND rule_id=? AND event_id=?",scope,id,String(other.event_id));
        }
      }
      let releaseId=definition.request.releaseId;
      if(rule.condition){
        const wrapper:System={id:'trigger-'+hash(json([scope,id])).slice(0,24),name:'Trigger condition',projectPath:'',nodes:[
          {id:'input',kind:'input',ref:'',title:'Event',x:0,y:0},
          {id:'decision',kind:'decision',ref:'decision',title:'Condition',x:1,y:0,command:definition.conditionModel,decision:{type:'noul',question:rule.condition,threshold:rule.threshold}},
          {id:'target',kind:'system',ref:releaseId,title:'Target',x:2,y:0},
        ],edges:[{from:'input',to:'decision',kind:'flow'},{from:'decision',to:'target',kind:'flow',branch:'yes'}]};
        releaseId=this.publish(wrapper).id;
      }
      const run=this.insert({...definition.request,releaseId,requestId:'rule-'+hash(json([scope,id,eventId])),input:{event,instruction:rule.instruction,chain:[...event.chain,id]}});
      if(scope!=='owner')this.exec('INSERT OR IGNORE INTO scope_runs VALUES(?,?)',scope,String(run.id));
      status('queued',String(run.id));
    }
  }
  private emitRunSignal(id:string,status:string,result:unknown){
    if(this.one('SELECT child FROM run_links WHERE child=?',id))return;
    if(!['succeeded','failed'].includes(status))return;
    const scope=String(this.one('SELECT scope FROM scope_runs WHERE run_id=?',id)?.scope??'owner');
    const linked=this.one('SELECT rule_id,event_id FROM rule_dispatch WHERE run_id=?',id);
    const parent=linked?this.one('SELECT body FROM remote_signals WHERE scope=? AND id=?',scope,String(linked.event_id)):undefined;
    const chain=parent?[...signalSchema.parse(JSON.parse(String(parent.body))).chain,String(linked!.rule_id)]:[];
    if(chain.length>=6)return;
    const row=this.one('SELECT release_id FROM runs WHERE id=?',id)!;
    this.insertSignal(scope,{id:'run:'+id,type:linked?'trigger.completed':status==='succeeded'?'system.completed':'system.failed',
      time:this.now(),path:'',chat:'',origin:String(row.release_id),text:diagnosticText(result)??status,chain});
  }
  private childRun(parent:string,label:string,request:RunRequest){
    return this.tx(()=>{
      if(this.get(parent).status!=='running')throw new Error('Parent no longer active');
      const run=this.insert({...request,requestId:'child-'+hash(json([parent,label])),intentHash:undefined,policyContext:undefined});
      this.exec('INSERT OR IGNORE INTO run_links VALUES(?,?,?)',parent,String(run.id),label);
      return String(run.id);
    });
  }
  private async awaitChild(id:string,signal:AbortSignal){
    while(!signal.aborted&&!this.closed){
      const run=this.get(id);
      if(!['queued','running','waiting_approval'].includes(run.status))return run;
      await sleep(250,undefined,{signal}).catch(()=>{});
    }
    throw new Error('Distributed parent stopped');
  }
  private distributedFinish(id:string,status:string,result:unknown,error?:string){
    if(this.closed)return;
    this.tx(()=>{
      if(this.get(id).status!=='running')return;
      this.exec('UPDATE runs SET status=?,result=?,error=? WHERE id=?',status,json(result??null),error??null,id);
      this.event(id,status);
      this.emitRunSignal(id,status,result);
    });
  }
  private async executeEach(id:string,request:RunRequest,signal:AbortSignal){
    const children=request.placement.eachDevices!.map(deviceId=>{
      const kind=String(this.one('SELECT kind FROM devices WHERE id=?',deviceId)!.kind);
      const child=this.childRun(id,deviceId,{...request,placement:{mode:kind==='desktop'?'desktop_only':'server_only',strategy:'once',deviceId,allowedDevices:[deviceId]}});
      return {deviceId,child};
    });
    const results=await Promise.all(children.map(async({deviceId,child})=>({deviceId,run:await this.awaitChild(child,signal)})));
    const successes=results.filter(item=>item.run.status==='succeeded').length;
    const status=results.some(item=>item.run.status==='needs_review')?'needs_review':successes===results.length?'succeeded':successes?'partial':'failed';
    this.distributedFinish(id,status,{branches:results.map(({deviceId,run})=>({deviceId,id:run.id,status:run.status,result:run.result,error:run.error}))});
  }
  private async executeSplit(id:string,request:RunRequest,signal:AbortSignal){
    const graph=JSON.parse(String(this.one('SELECT graph FROM releases WHERE id=?',request.releaseId)!.graph)) as System;
    const input=request.snapshotId&&request.snapshotMode!=='workspace'?{input:request.input,files:this.snapshot(request.snapshotId).files}:request.input;
    const trace:BuildRun={id,graph,startedAt:new Date().toISOString(),status:'running',steps:{}};
    const counts=new Map<string,number>();
    const changes=new Map<string,unknown>();
    async function failure(run:{status:string;error?:unknown}){
      if(run.status==='needs_review')throw new Error('ambiguous_child_effect');
      throw new Error('Child execution '+run.status+': '+String(run.error??''));
    }
    const invoke=async(node:Node,value:unknown,decision=false)=>{
      const index=counts.get(node.id)??0;
      counts.set(node.id,index+1);
      const childGraph:System={id:'step-'+node.id,name:node.title,projectPath:'',nodes:[
        {id:'mocu-input',kind:'input',ref:'',title:'Input',x:0,y:0},
        {...node,input:undefined,inputFields:undefined,placement:undefined,...(decision?{decision:{...node.decision!,includeResult:true}}:{})},
      ],edges:[{from:'mocu-input',to:node.id,kind:'flow'}]};
      if(node.id==='mocu-input')childGraph.nodes[0].id='mocu-step-input',childGraph.edges[0].from='mocu-step-input';
      const release=this.publish(childGraph);
      if(request.placement.deviceId&&node.placement?.deviceId&&request.placement.deviceId!==node.placement.deviceId)throw new ApiError(409,'policy_conflict');
      const placement:RunRequest['placement']={mode:node.placement?.mode??'auto',strategy:'once',deviceId:node.placement?.deviceId??request.placement.deviceId,allowedDevices:request.placement.allowedDevices,allowedKinds:request.placement.allowedKinds,prefer:node.placement?.prefer??request.placement.prefer};
      if(placement.deviceId&&placement.allowedDevices&&!placement.allowedDevices.includes(placement.deviceId))throw new ApiError(409,'policy_conflict');
      const child=this.childRun(id,node.id+'/'+index,{...request,releaseId:release.id,input:(value??null) as RunRequest['input'],snapshotMode:'workspace',placement});
      const run=await this.awaitChild(child,signal);
      if(run.status!=='succeeded')return failure(run);
      const result=run.result as {output:unknown;changeset?:{path:string}[]};
      for(const change of result.changeset??[]){
        const previous=changes.get(change.path);
        if(previous&&json(previous)!==json(change))throw new Error('Conflicting split changes');
        changes.set(change.path,change);
      }
      return result.output;
    };
    try{
      const output=await runGraph(graph,input,signal,trace,()=>{},{
        validate:executionOrder,save:()=>{},
        invoke:(node,value)=>invoke(node,value),
        decide:async(_,value,node)=>{
          const answer=await invoke(node,value,true) as {branch:string;label:string;decision:unknown};
          return {branch:answer.branch,label:answer.label,answer:answer.decision};
        },
        restore:nodeId=>{
          const row=this.one('SELECT payload FROM checkpoints WHERE run_id=? AND node_id=?',id,nodeId);
          if(!row)return;
          const payload=JSON.parse(String(row.payload)) as {step:BuildRunStep;value:unknown;changes?:[string,unknown][]};
          for(const [path,change] of payload.changes??[])changes.set(path,change);
          return payload;
        },
        checkpoint:async(nodeId,step,value)=>{
          if(this.get(id).status!=='running')throw new Error('Parent stopped');
          this.exec('INSERT OR IGNORE INTO checkpoints VALUES(?,?,?)',id,nodeId,json({step,value,changes:[...changes]}));
        },
      });
      trace.status='completed';trace.output=diagnosticText(output);
      this.distributedFinish(id,'succeeded',{output:output??null,trace,changeset:[...changes.values()]});
    }catch(error){
      if(signal.aborted||this.closed)return;
      const message=error instanceof Error?error.message:String(error);
      this.distributedFinish(id,message==='ambiguous_child_effect'?'needs_review':'failed',{trace},message);
    }
  }
  driveDistributed(){
    if(this.closed||this.recoveryHold())return;
    for(const row of this.all("SELECT * FROM runs WHERE status IN ('queued','running') AND worker IS NULL AND id NOT IN (SELECT child FROM run_links)")){
      const request=requestSchema.parse(JSON.parse(String(row.request)));
      const id=String(row.id);
      if(request.placement.strategy==='once'||this.distributed.has(id))continue;
      const controller=new AbortController();
      this.distributed.set(id,controller);
      if(row.status==='queued'){this.exec("UPDATE runs SET status='running' WHERE id=?",id);this.event(id,'distributed_started');}
      const execution=request.placement.strategy==='each'?this.executeEach(id,request,controller.signal):this.executeSplit(id,request,controller.signal);
      void execution.catch(error=>{
        if(!controller.signal.aborted&&!this.closed)this.distributedFinish(id,'failed',null,error instanceof Error?error.message:String(error));
      }).finally(()=>this.distributed.delete(id));
    }
  }
  backup(path:string){
    this.db.prepare('VACUUM INTO ?').run(path);
    return {path};
  }
  prepareRestoredDatabase(){
    this.tx(()=>{
      this.exec("INSERT OR REPLACE INTO coordinator_meta VALUES('recovery_hold','1')");
      for(const row of this.all("SELECT id FROM runs WHERE status IN ('queued','running','waiting_approval')")){
        const id=String(row.id);
        this.exec("UPDATE runs SET status='needs_review',worker=NULL,expires=NULL,epoch=epoch+1,error='restored_state_requires_review' WHERE id=?",id);
        this.event(id,'recovery_hold');
      }
      this.exec("UPDATE approvals SET status='closed' WHERE status='pending'");
      this.exec("UPDATE schedules SET next=NULL");
      for(const row of this.all('SELECT * FROM remote_rules')){
        const definition=remoteRuleSchema.parse(JSON.parse(String(row.body)));
        this.exec('UPDATE remote_rules SET body=?,revision=revision+1 WHERE scope=? AND id=?',json({...definition,rule:{...definition.rule,mode:'paused'}}),String(row.scope),String(row.id));
      }
    });
  }
  resumeAfterRestore(){
    this.exec("DELETE FROM coordinator_meta WHERE key='recovery_hold'");
    return {recoveryHold:false};
  }
  stats(){
    return {recoveryHold:this.recoveryHold(),runs:this.all('SELECT status,COUNT(*) AS count FROM runs GROUP BY status'),
      devices:this.all('SELECT id,kind,seen,revoked FROM devices').map(row=>({id:row.id,kind:row.kind,online:Number(row.seen)>this.now()-presenceMs&&!row.revoked})),
      blobs:this.one('SELECT COUNT(*) AS count,COALESCE(SUM(length(content)),0) AS encodedBytes FROM blobs'),
      checkpoints:this.one('SELECT COUNT(*) AS count,COALESCE(SUM(length(payload)),0) AS bytes FROM checkpoints'),
      pendingApprovals:this.one("SELECT COUNT(*) AS count FROM approvals WHERE status='pending'")?.count};
  }
  pruneResults(before:number,apply=false){
    const parents=this.all("SELECT * FROM runs WHERE created<? AND status IN ('succeeded','failed','cancelled','expired','partial') AND id NOT IN(SELECT child FROM run_links) AND id NOT IN(SELECT run_id FROM run_digests)",before);
    const ids:string[]=[];
    for(const row of parents){
      const id=String(row.id);
      const scope=this.one('SELECT scope FROM scope_runs WHERE run_id=?',id);
      const delivered=scope?Boolean(this.one('SELECT 1 AS ok WHERE NOT EXISTS(SELECT id FROM clients WHERE scope=? AND revoked=0 AND NOT EXISTS(SELECT 1 FROM client_receipts WHERE client_id=clients.id AND run_id=?)) AND EXISTS(SELECT 1 FROM client_receipts WHERE run_id=?)',String(scope.scope),id,id)):
        Boolean(this.one('SELECT run_id FROM receipts WHERE run_id=?',id));
      const children=this.all('SELECT runs.id,runs.status FROM run_links JOIN runs ON runs.id=run_links.child WHERE parent=?',id);
      if(!delivered||this.pendingEffect(id)||children.some(child=>!['succeeded','failed','cancelled','expired','partial'].includes(String(child.status))||this.pendingEffect(String(child.id))))continue;
      ids.push(id,...children.map(child=>String(child.id)));
    }
    if(apply)this.tx(()=>{
      for(const id of ids){
        const row=this.one('SELECT request FROM runs WHERE id=?',id)!;
        const request=JSON.parse(String(row.request));
        this.exec('INSERT OR IGNORE INTO run_digests VALUES(?,?)',id,hash(String(row.request)));
        this.exec('UPDATE runs SET result=NULL,request=?,error=NULL WHERE id=?',json({...request,input:null}),id);
        this.exec('DELETE FROM agent_progress WHERE run_id=?',id);
        this.exec('DELETE FROM checkpoints WHERE run_id=?',id);
        this.exec("UPDATE events SET payload='{}' WHERE run_id=?",id);
        this.exec("UPDATE approvals SET parameters='null' WHERE run_id=?",id);
      }
    });
    return {eligible:ids.length,applied:apply,ids};
  }
  tick() {
    this.tx(() => {
      if(this.recoveryHold())return;
      this.reap();
      this.exec('DELETE FROM pairing_tickets WHERE expires<=?',this.now());
      for(const row of this.all('SELECT scope,hash FROM blob_uploads WHERE created<?',this.now()-86400000)){
        this.exec('DELETE FROM blob_parts WHERE scope=? AND hash=?',String(row.scope),String(row.hash));this.exec('DELETE FROM blob_uploads WHERE scope=? AND hash=?',String(row.scope),String(row.hash));
      }
      this.dispatchRules();
      for (const row of this.all('SELECT * FROM schedules WHERE next<=?',this.now())) {
        const next = Number(row.next);
        const run=this.insert({...requestSchema.parse(JSON.parse(String(row.request))),requestId:'schedule-'+hash(json([row.id,next]))});
        const scope=this.one('SELECT scope FROM scoped_schedules WHERE id=?',String(row.id));
        if(scope)this.exec('INSERT OR IGNORE INTO scope_runs VALUES(?,?)',String(scope.scope),String(run.id));
        this.insertSignal(String(scope?.scope??'owner'),{id:'schedule:'+hash(json([row.id,next])),type:'schedule.fired',time:this.now(),path:'',chat:'',origin:String(row.id),text:'Schedule fired',chain:[]});
        const calendar=this.one('SELECT calendar FROM schedule_calendars WHERE id=?',String(row.id));
        this.exec('UPDATE schedules SET next=? WHERE id=?',calendar?nextCalendar(next,JSON.parse(String(calendar.calendar))):row.interval_ms?next+Number(row.interval_ms):null,String(row.id));
      }
    });
  }
}
