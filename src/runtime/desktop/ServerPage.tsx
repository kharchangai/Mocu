import { LiveSharesPanel } from './LiveSharesPanel';
import {RemoteDesktop} from './RemoteDesktop';
import { serverHostCapability, serverHostTools } from '../contracts/server-tools';
import { usePendingRemote } from './remote-outbox';
import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Activity, AlertCircle, CheckCircle2, Clock3, Cpu, Monitor, RefreshCw, Server, ShieldCheck, Zap } from 'lucide-react';
import type { ServerRunSummary, ServerWorkerStatus, WorkerState } from '../contracts/server-status';
import { PersonalServerSettings } from './PersonalServerSettings';
import { refreshServerStatus, useServerStatus } from './server-status';
import { desktopClient, syncRemote, deliveryFailure } from './remote-sync';
import { desktopWorkerConfig } from './desktop-worker';
import { readSettings } from '../../store';
import './server-page.css';

const workerLabels:Record<WorkerState,string>={ready:'Ready',busy:'Working',offline:'Offline',never_seen:'Waiting for first heartbeat',revoked:'Access revoked',unregistered:'Not paired'};
const runLabels:Record<string,string>={queued:'Queued',running:'Running',waiting_approval:'Awaiting approval',succeeded:'Completed',failed:'Failed',cancelled:'Cancelled',expired:'Expired',needs_review:'Needs review',partial:'Partially completed'};
const events:Record<string,string>={queued:'Waiting for a worker',leased:'Worker accepted the job',checkpoint:'Progress saved',agent_progress:'Agent working',effect_intent:'Executing an external action',waiting_approval:'Waiting for your approval',approval_granted:'Approval granted, waiting to resume',distributed_started:'Distributed execution started',schedule_created:'Schedule created',succeeded:'Completed',failed:'Failed',cancelled:'Cancelled',needs_review:'An external effect needs review',lease_expired:'Worker lease ended',lease_revoked:'Worker access revoked',effect_abandoned:'Review closed'};
const waitLabels:Record<string,string>={ready:'Waiting for a worker to accept the job',offline:'Matching worker is offline',busy:'Worker is busy',missing_capability:'Required model or tool unavailable',policy_conflict:'Execution policy excludes worker'};
function describeRun(run:ServerRunSummary) {
  if(run.status==='queued'&&run.waitingReasons?.length)return run.waitingReasons.includes('ready')?waitLabels.ready:run.waitingReasons.map(reason=>waitLabels[reason]??reason).join(' · ');
  const event=events[run.latestEvent]??run.latestEvent.replace(/_/g,' ');
  const agent=run.step??run.agentName;
  return [event,agent,run.agentToolCalls?`${run.agentToolCalls} completed tool calls`:undefined].filter(Boolean).join(' · ');
}
const labelRun=(status:string)=>runLabels[status]??status.replace(/_/g,' ');
const ago=(time:number|null,now:number)=>{
  if(!time)return 'No heartbeat yet';
  const seconds=Math.max(0,Math.floor((now-time)/1000));
  if(seconds<5)return 'Just now';
  if(seconds<60)return `${seconds}s ago`;
  if(seconds<3600)return `${Math.floor(seconds/60)}m ago`;
  if(seconds<86400)return `${Math.floor(seconds/3600)}h ago`;
  return `${Math.floor(seconds/86400)}d ago`;
};
const tone=(status:string)=>['ready','succeeded'].includes(status)?'good':['busy','running'].includes(status)?'working':['waiting_approval','needs_review','queued','partial'].includes(status)?'attention':['failed','offline','revoked'].includes(status)?'bad':'muted';
const deviceName=(worker:ServerWorkerStatus)=>worker.kind==='server'?'VPS worker':worker.kind==='desktop'?(desktopWorkerConfig()?.id===worker.id?'This PC':'Desktop worker'):'Unregistered worker';

function StateBadge({text,color}:{text:string;color:string}) {
  return <span className={`server-badge server-badge--${color}`}><span className="server-dot" aria-hidden="true"/>{text}</span>;
}
function Stat({icon:Icon,label,value,detail}:{icon:typeof Server;label:string;value:string|number;detail:string}) {
  return <div className="server-stat"><span className="server-stat-icon"><Icon size={18}/></span><div><span className="server-stat-label">{label}</span><strong>{value}</strong><small>{detail}</small></div></div>;
}

function WorkerCard({worker,now,live,modelNames,hostToolNames}:{worker:ServerWorkerStatus;now:number;live:boolean;modelNames:Record<string,string>;hostToolNames:Record<string,string>}) {
  const models=worker.capabilities.filter(value=>value.startsWith('model.'));
  const tools=worker.capabilities.filter(value=>value.startsWith('tool.'));
  const data=worker.capabilities.includes('build.data.v1');
  const Icon=worker.kind==='desktop'?Monitor:Server;
  return <article className="server-worker-card">
    <div className="server-worker-header"><div className="server-worker-identity"><span className="server-worker-icon"><Icon size={21}/></span><div><h3>{deviceName(worker)}</h3><span className="server-worker-id" title={worker.id}>{worker.id}</span></div></div><StateBadge text={live?workerLabels[worker.state]:`Last known: ${workerLabels[worker.state]}`} color={live?tone(worker.state):'muted'}/></div>
    <div className="server-worker-meta"><Activity size={14}/><span>Heartbeat {worker.lastSeen?ago(worker.lastSeen,now):'not received'}</span></div>
    <div className="server-worker-caps">
      {data&&<span><CheckCircle2 size={13}/> Build data</span>}
      {models.length>0&&<span><Cpu size={13}/> {models.length} {models.length===1?'text model':'text models'}</span>}
      {tools.length>0&&<span><Zap size={13}/> {tools.length} {tools.length===1?'host tool':'host tools'}</span>}
      {tools.filter(tool=>hostToolNames[tool]).map(tool=><span key={tool}><CheckCircle2 size={13}/>{hostToolNames[tool]}</span>)}
      {!worker.capabilities.length&&<span className="server-muted">No reported capabilities</span>}
    </div>
    {worker.activeRun ? <div className="server-worker-job"><span className="server-job-label">{live?'Current job':'Last reported job'}</span><strong>{worker.activeRun.title}</strong><small>{describeRun(worker.activeRun)} · {worker.activeRun.completedSteps} saved checkpoints</small></div> : <div className="server-worker-idle">{worker.state==='busy'?'Working on a job outside this connection’s scope.':worker.state==='ready'?'Available for matching jobs.':worker.state==='offline'?'The worker has stopped reporting.':worker.state==='revoked'?'This connection cannot use this worker.':'Waiting for the worker to become available.'}</div>}
    {models.length>0&&<details className="server-worker-details"><summary>Text models ({models.length})</summary><ul>{models.map(model=><li key={model} title={model}>{modelNames[model]??`Model ${model.slice(6,14)}`}</li>)}</ul></details>}
  </article>;
}

type ApprovalDetail={id:string;node_id:string;parameters:unknown};
type RunDetail={id:string;status:string;worker?:string|null;error?:string|null;result?:unknown;request?:{placement?:unknown}};
function resultOutput(result:unknown){
  return result!==null&&typeof result==='object'&&'output' in result?result.output:result;
}
type ActivityFilter='all'|'active'|'attention'|'finished';
export function ServerPage({onOpenBuild}:{onOpenBuild:()=>void}) {
  const live=useServerStatus();
  const {profile,status,connection,lastUpdated,error}=live;
  const [busy,setBusy]=useState(false);
  const [actionError,setActionError]=useState('');
  const [review,setReview]=useState<ApprovalDetail>();
  const [detail,setDetail]=useState<RunDetail>();
  const [filter,setFilter]=useState<ActivityFilter>('all');
  const [search,setSearch]=useState('');
  const detailRef=useRef<HTMLDivElement>(null);
  const [modelNames,setModelNames]=useState<Record<string,string>>({});
  const [hostToolNames,setHostToolNames]=useState<Record<string,string>>({});
  useEffect(()=>{
    let closed=false;
    void Promise.all(serverHostTools.map(async tool=>[await serverHostCapability(tool),({'server_info':'System info','terminal_executor':'Terminal','server_browser':'Google Chrome','server_desktop':'Graphical desktop','desktop_vision_action':'Screen vision'}[tool.ref]??tool.name)] as const)).then(entries=>{if(!closed)setHostToolNames(Object.fromEntries(entries));}).catch(()=>{});
    return()=>{closed=true;};
  },[]);
  const [serverHost,setServerHost]=useState('');
  useEffect(()=>{
    let closed=false;
    void readSettings().then(async settings=>{
      const entries=await Promise.all([...new Set([settings.llmModel,settings.cheapModel,settings.mediumModel,settings.expensiveModel,settings.summarizeModel,settings.extractModel].filter(Boolean))].map(async name=>{
        const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(name)));
        return ['model.'+Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join(''),name] as const;
      }));
      if(!closed)setModelNames(Object.fromEntries(entries));
    }).catch(()=>{});
    return()=>{closed=true;};
  },[]);
  useEffect(()=>{setReview(undefined);setDetail(undefined);setActionError('');},[profile?.id,profile?.url]);
  useEffect(()=>{if(detail)detailRef.current?.scrollIntoView({block:'nearest',behavior:'smooth'});},[detail?.id]);
  useEffect(()=>{
    let closed=false;
    setServerHost('');
    if(profile?.managed)void invoke<{address:{host:string;port:number}}|null>('vps_profile').then(saved=>{if(!closed&&saved)setServerHost(`${saved.address.host}:${saved.address.port}`);}).catch(()=>{});
    else if(profile)setServerHost(new URL(profile.url).host);
    return()=>{closed=true;};
  },[profile?.id,profile?.url]);
  const isLive=connection==='connected';
  const workers=status?.workers??[];
  const counts=status?.counts??{};
  const online=workers.filter(worker=>worker.state==='ready'||worker.state==='busy').length;
  const ready=workers.filter(worker=>worker.state==='ready').length;
  const connectionLabel=connection==='connected'?'Connected':connection==='connecting'?'Connecting':connection==='unreachable'?'Connection interrupted':connection==='update-required'?'Server update available':'Not connected';
  const connectionTone=connection==='connected'?'good':connection==='connecting'?'working':connection==='unreachable'?'bad':connection==='update-required'?'attention':'muted';
  const pendingEntries = usePendingRemote();
  const localJobs=profile?pendingEntries.filter(item=>item.connectionId===profile.id&&item.url===profile.url):[];
  const localQueue=localJobs.length;
  const runs=status?.runs??[];
  const visibleRuns=runs.filter(run=>{
    const active=['queued','running','waiting_approval'].includes(run.status);
    const attention=['waiting_approval','needs_review','failed','partial'].includes(run.status);
    const matched=filter==='all'||(filter==='active'&&active)||(filter==='attention'&&attention)||(filter==='finished'&&!active&&run.status!=='needs_review');
    const query=search.trim().toLowerCase();
    return matched&&(!query||`${run.title} ${run.id} ${labelRun(run.status)}`.toLowerCase().includes(query));
  });
  const workerFor=(id:string|null)=>{const device=workers.find(worker=>worker.id===id);return device?deviceName(device):id?'Assigned worker':'—';};
  async function act(work:()=>Promise<void>) {
    setBusy(true);setActionError('');
    try{await work();await refreshServerStatus();}catch(error){setActionError(String(error));}finally{setBusy(false);}
  }
  async function updateRun(run:ServerRunSummary,action:'cancel'|'abandon') {
    if(!profile)return;
    await act(async()=>{await desktopClient(profile).call('POST',`/v1/client/runs/${run.id}/${action}`);await syncRemote();});
  }
  async function loadRun(id:string) {
    if(!profile)return;
    await act(async()=>setDetail(await desktopClient(profile).call<RunDetail>('GET',`/v1/client/runs/${id}`)));
  }
  return <div className="server-page">
    <div className="server-page-inner">
      <header className="server-page-header"><div><div className="server-page-title"><h1>Server &amp; workers</h1><StateBadge text={connectionLabel} color={connectionTone}/></div><p>Monitor connected devices, queued jobs and execution progress.</p></div><button type="button" className="server-action" disabled={busy||!profile} onClick={()=>void act(async()=>{await syncRemote(true);})}><RefreshCw size={16}/> Refresh</button></header>
      {profile ? <>
        <div className="server-connection-strip"><span><ShieldCheck size={16}/> {profile.managed?'Private SSH connection':'HTTPS connection'}{serverHost?` · ${serverHost}`:''}</span><span>{connection==='connected'?`Live · ${lastUpdated?new Date(lastUpdated).toLocaleTimeString():'Updating'} · every 3s`:lastUpdated?`Last response ${new Date(lastUpdated).toLocaleTimeString()}`:'Waiting for server response'}</span></div>
        {actionError&&<div className="server-alert server-alert--error" role="alert"><AlertCircle size={20}/><div><strong>Action could not be completed</strong><p>{actionError}</p></div></div>}
        {connection==='unreachable'&&<div className="server-alert server-alert--error"><AlertCircle size={20}/><div><strong>Unable to reach the server</strong><p>{status?'The information below is from the last successful update. Mocu will retry automatically.':'Mocu will retry automatically. Check your internet connection and VPS access.'}</p>{error&&<details><summary>Connection details</summary><small>{error}</small></details>}</div></div>}
        {connection==='update-required'&&<div className="server-alert"><AlertCircle size={20}/><div><strong>Update your server for live monitoring</strong><p>The server connection is working. This version does not publish worker status yet. Update through Connection management below to see heartbeats and live jobs.</p></div></div>}
        {status?.recoveryHold&&<div className="server-alert"><AlertCircle size={20}/><div><strong>Recovery hold active</strong><p>New work is paused until server recovery is completed.</p></div></div>}
        {localQueue>0&&<div className="server-alert"><AlertCircle size={20}/><div><strong>{localQueue} local {localQueue===1?'job is':'jobs are'} waiting for delivery</strong>{localJobs.map(job=>{const failure=deliveryFailure(job.id);return <div key={job.id}><p>{job.graph.name}</p><small>{failure?.message??'Waiting to send…'}</small><p>{failure?.blocked?'Delivery stopped. Resolve the error and use Refresh to retry.':'Mocu will retry automatically.'}</p></div>;})}</div></div>}
        <div className="server-stat-grid">
          <Stat icon={Server} label="Workers online" value={status?`${online}/${workers.length}`:'—'} detail={status?`${ready} ready for work`:'Awaiting worker status'}/>
          <Stat icon={Activity} label="Running" value={status?counts.running??0:'—'} detail="Active remote jobs"/>
          <Stat icon={Clock3} label="Queued" value={status?counts.queued??0:'—'} detail={localQueue?`${localQueue} waiting to sync from this PC`:'Accepted by the server'}/>
          <Stat icon={AlertCircle} label="Needs attention" value={status?(counts.waiting_approval??0)+(counts.needs_review??0):'—'} detail="Approvals and uncertain effects"/>
        </div>
        <section className="server-section"><div className="server-section-heading"><div><h2>Workers</h2><p>{isLive?'Heartbeat and capacity for devices approved on this connection.':'Worker availability is shown when live monitoring is connected.'}</p></div>{status&&<span className="server-muted">{workers.length} approved</span>}</div>
          {workers.length>0?<div className="server-worker-grid">{workers.map(worker=><WorkerCard key={worker.id} worker={worker} now={status!.serverTime} live={isLive} modelNames={modelNames} hostToolNames={hostToolNames}/>)}</div>:live.legacyDevices?.length?<div className="server-worker-grid">{live.legacyDevices.map(id=><article className="server-worker-card" key={id}><div className="server-worker-header"><div className="server-worker-identity"><span className="server-worker-icon"><Server size={20}/></span><div><h3>Paired device</h3><span className="server-worker-id">{id}</span></div></div><StateBadge color="muted" text="Status unavailable"/></div></article>)}</div>:<div className="server-empty">{connection==='connecting'?'Checking the server…':'No worker status available.'}</div>}
        </section>
        {!!status?.approvals.length&&<section className="server-section"><div className="server-section-heading"><div><h2>Approvals</h2><p>Review the exact requested action before allowing it to run.</p></div></div><div className="server-panel">{status.approvals.map(approval=><div className="server-approval" key={approval.id}><div><strong>{approval.nodeId}</strong><small>Waiting for approval · {ago(approval.created,status.serverTime)}</small></div><button className="server-action" disabled={!isLive||busy} onClick={()=>void act(async()=>{const items=await desktopClient(profile).call<ApprovalDetail[]>('GET','/v1/client/approvals');const item=items.find(item=>item.id===approval.id);if(!item)throw new Error('This approval is no longer pending.');setReview(item);})}>Review action</button></div>)}{review&&<div className="server-review"><strong>Requested parameters · {review.node_id}</strong><pre>{JSON.stringify(review.parameters,null,2)}</pre><div className="server-actions">{(['approve','deny'] as const).map(decision=><button key={decision} className={decision==='approve'?'server-primary':'server-action'} disabled={busy||!isLive} onClick={()=>void act(async()=>{await desktopClient(profile).call('POST','/v1/client/approvals/resolve',{id:review.id,decision});setReview(undefined);})}>{decision==='approve'?'Approve':'Deny'}</button>)}<button className="server-action" onClick={()=>setReview(undefined)}>Close</button></div></div>}</div></section>}
        <LiveSharesPanel key={`shares:${profile.id}:${profile.url}`} profile={profile}/>
        {profile.managed&&<RemoteDesktop key={`desktop:${profile.id}:${profile.url}`} profile={profile} live={isLive} busy={workers.some(worker=>worker.kind==='server'&&worker.state==='busy')}/>}
        {!!status?.extensions?.length&&<section className="server-section">
          <div className="server-section-heading"><div><h2>Extensions</h2><p>Packages prepared automatically for server tasks.</p></div></div>
          <div className="server-panel">{status.extensions.map(extension=><div className="server-approval" key={extension.ref+extension.worker}>
            <div><strong>{extension.name}</strong><small>{workerFor(extension.worker)}{extension.error?' · '+extension.error:''}</small></div>
            <StateBadge text={extension.status==='ready'?'Installed':extension.status==='failed'?'Installation failed':'Preparing dependencies'} color={extension.status==='ready'?'good':extension.status==='failed'?'bad':'working'}/>
          </div>)}</div>
        </section>}
        <section className="server-section"><div className="server-section-heading"><div><h2>Execution activity</h2><p>Current jobs and up to 50 recent results on your personal server.</p></div><button className="server-action" type="button" onClick={onOpenBuild}>Open Build</button></div>
          {status&&<div className="server-activity-filters"><div role="group" aria-label="Filter jobs">{(['all','active','attention','finished'] as const).map(item=><button type="button" key={item} aria-pressed={filter===item} onClick={()=>setFilter(item)}>{({all:'All',active:'Active',attention:'Needs attention',finished:'Finished'})[item]}</button>)}</div><input type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Search jobs" aria-label="Search server jobs"/></div>}
          <div className="server-panel server-activity">
          {visibleRuns.length?<><div className="server-table-head"><span>Workflow</span><span>Status</span><span>Worker</span><span>Updated</span><span>Actions</span></div>{visibleRuns.map(run=><div className="server-table-row" key={run.id}><div className="server-run-name"><strong>{run.title}</strong><small>{describeRun(run)}{run.completedSteps>0?` · ${run.completedSteps} checkpoints`:''}</small>{run.error&&<details className="server-run-error"><summary>View error</summary><p>{run.error}</p></details>}</div><StateBadge text={labelRun(run.status)} color={tone(run.status)}/><span className="server-table-worker">{workerFor(run.worker)}</span><span className="server-table-updated">{ago(run.updatedAt,status!.serverTime)}</span><div className="server-row-actions"><button className="server-link-action" disabled={busy||!isLive} onClick={()=>void loadRun(run.id)}>Details</button>{['queued','running','waiting_approval'].includes(run.status)?<button className="server-text-action" disabled={busy||!isLive} onClick={()=>void updateRun(run,'cancel')}>Cancel</button>:run.status==='needs_review'?<button className="server-text-action" disabled={busy||!isLive} onClick={()=>void updateRun(run,'abandon')}>Abandon</button>:null}</div></div>)}</>:<div className="server-empty">{status?runs.length?'No jobs match this filter.':'No server runs yet. Use Build or choose Server in the chat composer.':'Activity becomes available when the server reports its status.'}</div>}
          </div>
          {detail&&<div className="server-panel server-run-detail" ref={detailRef}><div className="server-section-heading"><div><h2>{runs.find(run=>run.id===detail.id)?.title??'Run details'}</h2><p title={detail.id}>{detail.id}</p></div><div className="server-actions"><button className="server-action" disabled={busy||!isLive} onClick={()=>void loadRun(detail.id)}>Refresh details</button><button className="server-action" onClick={()=>setDetail(undefined)}>Close</button></div></div><StateBadge text={labelRun(detail.status)} color={tone(detail.status)}/>{detail.error&&<p className="server-error-text">{detail.error}</p>}<h3>Output</h3>{detail.result!==null&&detail.result!==undefined?<pre>{JSON.stringify(resultOutput(detail.result),null,2)}</pre>:<p className="server-muted">No result has been stored yet.</p>}</div>}
          {status&&<p className="server-muted server-scheduled">{status.scheduled} active remote {status.scheduled===1?'schedule':'schedules'}</p>}</section>
        {connection==='update-required'?<section className="server-management"><PersonalServerSettings updateRequired/></section>:<details className="server-management"><summary>Connection management</summary><PersonalServerSettings/></details>}
      </>:<><section className="server-management server-onboarding"><PersonalServerSettings/></section><LiveSharesPanel/></>}
    </div>
  </div>;
}
