import { confirm } from '@tauri-apps/plugin-dialog';
import { usePendingRemote } from './remote-outbox';
import { discoverFiles,taskSnapshot } from './task-files';
import { taskPlacement } from './live-run';
import { checkServer } from './dispatch';
import { rules } from '../../triggers/store';
import type { Rule } from '../../triggers/types';
import { beginRuleHandoff,returnRuleHandoff,ruleHandoffs } from './trigger-handoff';
import { configureProject,disableProject,projectMappings } from './project-sync';
import { useEffect } from 'react';
import { listSchedules } from '../../schedule/storage';
import type { ScheduleItem } from '../../schedule/types';
import { freezeSchedule,returnSchedule } from './schedule-handoff';
import { publishBundle,remapAgentSystems } from '../sync/connection';
import { desktopWorkerConfig,pairDesktopWorker,unpairDesktopWorker } from './desktop-worker';
import { useRef, useState } from 'react';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { Client } from '../contracts/client';
import type { RunRequest } from '../contracts/execution';
import type { System } from '../core/graph';
import type { BuildRun } from '../core/graph-trace';
import { collectPortableGraph } from './portable-resource';
import { desktopClient,pairedConnection, redeemDesktop, enqueueRemote, receivedRemote, syncRemote, syncStatus } from './remote-sync';
import { readBuildRuns, saveBuildRun } from '../../build/run-history';
import { useServerStatus,refreshServerStatus } from './server-status';

type RemoteRun = { id: string; status: string; placementPlan?:{selected:string|null;candidates:{worker:{id:string};reason:string}[]}; result?: {output?: unknown; trace?: BuildRun}; error?: string };

export function ServerRuns({system,input,onOpenServer}: {system:System;input:string;onOpenServer:()=>void}) {
  const live=useServerStatus();
  const pendingEntries=usePendingRemote();
  const [localRules,setLocalRules]=useState<Rule[]>([]);
  const [conditionModel,setConditionModel]=useState('');
  useEffect(()=>{void rules().then(items=>setLocalRules(items.filter(item=>item.action==='system'&&item.target===system.id)));},[system.id]);
  const [localSchedules,setLocalSchedules]=useState<ScheduleItem[]>([]);
  useEffect(()=>{void listSchedules().then(items=>setLocalSchedules(items.filter(item=>item.systemId===system.id)));},[system.id]);
  const [projectId,setProjectId]=useState(system.id);
  const [projectRoot,setProjectRoot]=useState(system.projectPath);
  const [projectFiles,setProjectFiles]=useState('');
  const [snapshotId,setSnapshotId]=useState('');
  const [worker,setWorker]=useState(desktopWorkerConfig);
  const [workerCode,setWorkerCode]=useState('');
  const [workerModel,setWorkerModel]=useState('');
  const [workerRoot,setWorkerRoot]=useState('');
  const [workerTools,setWorkerTools]=useState('[]');
  const [profile,setProfile]=useState(pairedConnection);
  const [pairingCode,setPairingCode]=useState('');
  const [syncMessage,setSyncMessage]=useState('');
  const [url,setUrl]=useState('http://127.0.0.1:8787');
  const [token,setToken]=useState('');
  const [mode,setMode]=useState<RunRequest['placement']['mode']>('server_only');
  const [strategy,setStrategy]=useState<RunRequest['placement']['strategy']>('once');
  const [eachServer,setEachServer]=useState('');
  const [eachDesktop,setEachDesktop]=useState('');
  const [inherit,setInherit]=useState(false);
  const [approval,setApproval]=useState(false);
  const [approvals,setApprovals]=useState<{id:string;node_id:string;parameters:unknown}[]>([]);
  const [duplicateEffects,setDuplicateEffects]=useState(false);
  const [device,setDevice]=useState('');
  const [scheduledTime,setScheduledTime]=useState('');
  const [repeat,setRepeat]=useState<'once'|'daily'|'weekly'>('once');
  const [schedules,setSchedules]=useState<{id:string;next:number|null;interval_ms:number|null}[]>([]);
  const [runs,setRuns]=useState<RemoteRun[]>([]);
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const pendingSchedule=useRef<{fingerprint:string;id:string} | undefined>(undefined);
  const pending=useRef<{fingerprint:string;requestId:string} | undefined>(undefined);
  const prefix=profile?'/v1/client':'/v1';

  useEffect(()=>{
    const changed=()=>setProfile(pairedConnection());
    window.addEventListener('mocu-server-connection',changed);
    return ()=>window.removeEventListener('mocu-server-connection',changed);
  },[]);
  useEffect(()=>{
    if(!profile){setRuns([]);setSchedules([]);setApprovals([]);setMode('server_only');return;}
    const localWorker=desktopWorkerConfig();
    setWorker(localWorker);
    if(localWorker?.url===profile.url){setEachDesktop(localWorker.id);setDevice(localWorker.id);}
    void desktopClient(profile).call<{devices:string[]}>('GET','/v1/client/me').then(grant=>{
      setEachServer(grant.devices.find(id=>id!==localWorker?.id)??'');
    }).catch(error=>setSyncMessage(String(error)));
    let refreshing=false,closed=false;
    const refreshPaired=async()=>{
      if(refreshing||closed)return;
      refreshing=true;
      try{await refresh(desktopClient(profile));}
      catch(error){if(!closed)setSyncMessage(String(error));}
      finally{refreshing=false;}
    };
    void refreshPaired();
    const timer=setInterval(()=>void refreshPaired(),5000);
    return ()=>{closed=true;clearInterval(timer);};
  },[profile?.id,profile?.url]);

  async function act(action: (client: Client)=>Promise<void>) {
    setBusy(true);setNotice('');
    try {
      if (profile) await action(desktopClient(profile));
      else {
        if (!token.trim()) throw new Error('Connect a personal server in Settings, or enter an owner token.');
        await action(new Client(url,token,(request,init)=>tauriFetch(request,{...init,maxRedirections:0})));
      }
    } catch (error) {setNotice(error instanceof Error ? error.message : String(error));}
    finally {setBusy(false);}
  }
  async function publish(client:Client, graph:System, dependencies:Record<string,System>,ancestors:string[]=[]):Promise<{id:string}> {
    if(ancestors.includes(graph.id)||ancestors.length>=8) throw new Error('Circular or deeply nested workflow');
    const nodes=await Promise.all(graph.nodes.map(async node=>{
      if(node.kind!=='system') return node;
      const nested=dependencies[node.ref];
      if(!nested) throw new Error('Missing nested workflow '+node.title);
      const release=await publish(client,nested,dependencies,[...ancestors,graph.id]);
      return {...node,ref:release.id};
    }));
    return client.call('POST','/v1/releases',{...graph,projectPath:'',nodes:remapAgentSystems(graph,nodes)});
  }
  function getPlacement():RunRequest['placement']{
    return {mode,strategy:mode==='hybrid'?strategy:mode==='auto'&&strategy==='split'?'split':'once',...(mode==='desktop_only'?{deviceId:device}:{}),
      ...(mode==='hybrid'&&strategy==='each'?{eachDevices:[eachServer,eachDesktop] as [string,string],allowDuplicateEffects:duplicateEffects}:{})};
  }
  async function prepare(client:Client):Promise<RunRequest> {
    const bundle=await collectPortableGraph(system,{serverGui:profile?.managed&&mode!=='desktop_only',serverOnly:profile?.managed&&mode==='server_only'});
    if(profile&&mode!=='desktop_only')await (await import('./extension-deployment')).prepareExtensions(profile,bundle);
    const releaseId=profile?await publishBundle(client,bundle.graph,bundle.dependencies):(await publish(client,bundle.graph,bundle.dependencies)).id;
    let value:RunRequest['input']=input;
    try {value=JSON.parse(input);} catch { /* use plain text */ }
    const placement=getPlacement();
    return {v:1,requestId:crypto.randomUUID(),releaseId,input:value,placement,approval:approval?'effectful':'none',...(snapshotId?{snapshotId,snapshotMode:'workspace' as const}:{}),...(inherit?{policyContext:{system:system.id,override:false}}:{})};
  }
  async function refresh(client:Client) {
    const [recent,inbox]=await Promise.all([client.call<RemoteRun[]>('GET',prefix+'/runs'),client.call<RemoteRun[]>('GET',prefix+'/inbox')]);
    setSchedules(await client.call('GET',prefix+'/schedules'));
    setApprovals(await client.call('GET',prefix+'/approvals'));
    setRuns([...new Map([...recent,...inbox].map(run=>[run.id,run])).values()]);
  }
  async function queueCurrent(quick=false,backup=false){
    if(!profile)return;
    setBusy(true);
    try{
      let value:RunRequest['input']=input;try{value=JSON.parse(input);}catch{/* text */}
      const bundle=await collectPortableGraph(system,{defaultModel:quick,serverGui:profile.managed&&(quick||mode!=='desktop_only'),serverOnly:profile.managed&&(quick?!backup:mode==='server_only')});
      const mapping=quick?projectMappings().find(m=>m.profileId===profile.id&&m.url===profile.url&&m.root===system.projectPath&&!m.backup):undefined;
      const workers=quick||mode!=='desktop_only'?await (await import('./extension-deployment')).prepareExtensions(profile,bundle,live.connection==='connected'?live.status?.workers:undefined):live.status?.workers;
      if(quick)await checkServer(bundle,workers,tools=>confirm('Continue without these unavailable agent tools? '+tools.join(', ')));
      if(mapping&&(!mapping.head||mapping.pending))throw new Error('Project sync is incomplete.');
      let snapshot=quick?mapping?.head?.snapshotId:snapshotId;
      if(quick&&!mapping&&system.projectPath){
        const files=await discoverFiles(system.projectPath,[input,...system.nodes.map(n=>[n.input,...Object.values(n.inputFields??{})].join(' '))].join(' '));
        if(files.length)snapshot=await taskSnapshot(profile,system.projectPath,[],files);
      }
      await enqueueRemote({id:crypto.randomUUID(),connectionId:profile.id,url:profile.url,graph:bundle.graph,dependencies:bundle.dependencies,input:value,live:backup||undefined,placement:quick?taskPlacement(profile,live,backup):getPlacement(),snapshotId:snapshot||undefined,snapshotMode:snapshot?'workspace':undefined,approval:approval?'effectful':'none',...(quick?{policyContext:{system:system.id,project:mapping?.id,override:false}}:inherit?{policyContext:{system:system.id,override:false}}:{})});
      setSyncMessage('Saved to the local delivery queue. Follow progress in Server.');
      void syncRemote().then(()=>refreshServerStatus());
    }catch(error){setSyncMessage(String(error));}
    finally{setBusy(false);}
  }
  return <section className="build-server-runs">
    <div className="build-server-heading"><div><strong>Run this workflow on your server</strong><small>{profile?live.connection==='connected'?`${live.status?.workers.filter(worker=>worker.state==='ready').length??0} workers ready · live`:live.connection==='update-required'?'Connected · update available for live status':'Connection will retry automatically':'Connect your VPS from the Server tab.'}</small></div><button onClick={onOpenServer}>Server &amp; workers</button></div>
    {profile&&<div className="build-row build-server-connection-actions">
        <button onClick={async()=>{try{await syncRemote();await refresh(desktopClient(profile));setSyncMessage(syncStatus()||'Synchronized');}catch(error){setSyncMessage(String(error));}}}>Sync now</button>
        <span>{pendingEntries.filter(item=>item.connectionId===profile.id).length} waiting to sync</span>
    </div>}
    {profile&&<button className="build-primary" disabled={busy} onClick={()=>void queueCurrent(true)}>{busy?'Preparing…':'Run on server'}</button>}
    {profile&&<button disabled={busy} title="Prefer this PC, resume on server if disconnected" onClick={()=>void queueCurrent(true,true)}>Run on PC + server backup</button>}
    {syncMessage&&<p role="status">{syncMessage}</p>}
    <details open={!profile}><summary>Advanced settings, schedules and transfers</summary>
    {!profile?.managed&&<details>
      <summary>Desktop execution worker</summary>
      {worker?<div className="build-row"><span>Paired worker · {worker.id}</span><button onClick={()=>{unpairDesktopWorker();setWorker(undefined);}}>Stop desktop worker</button></div>:
        <div className="build-row">
          <label>Worker pairing code<input type="password" value={workerCode} onChange={e=>setWorkerCode(e.target.value)}/></label>
          <label>Approved local model<input value={workerModel} onChange={e=>setWorkerModel(e.target.value)} placeholder="Exact model name"/></label>
          <label>Approved project root<input value={workerRoot} onChange={e=>setWorkerRoot(e.target.value)}/></label>
          <label>Approved tools (JSON)<textarea value={workerTools} onChange={e=>setWorkerTools(e.target.value)}/></label>
          <button disabled={!workerCode} onClick={async()=>{try{setWorker(await pairDesktopWorker(url,workerCode,workerModel,workerRoot,JSON.parse(workerTools)));setWorkerCode('');}catch(error){setSyncMessage(String(error));}}}>Pair worker</button>
        </div>}
      <p>Approved local extension and MCP tools may operate on this machine. GUI tools are available only while the desktop window is visible.</p>
    </details>}
    {profile&&<details>
      <summary>Project file synchronization</summary>
      <div className="build-row">
        <label>Project ID<input value={projectId} onChange={event=>setProjectId(event.target.value)}/></label>
        <label>Approved local root<input value={projectRoot} onChange={event=>setProjectRoot(event.target.value)}/></label>
        <label>Relative files, one per line<textarea value={projectFiles} onChange={event=>setProjectFiles(event.target.value)}/></label>
        <button onClick={()=>{try{configureProject(profile,projectId,projectRoot,projectFiles.split('\n').map(path=>path.trim()).filter(Boolean));setSyncMessage('Configured explicit project files');void syncRemote();}catch(error){setSyncMessage(String(error));}}}>Enable project sync</button>
        <button onClick={()=>{disableProject(profile,projectId);setSyncMessage('Project sync disabled');}}>Disable</button>
        <button onClick={async()=>{await syncRemote();const mapping=projectMappings().find(item=>item.id===projectId&&item.profileId===profile.id);setSnapshotId(mapping?.head?.snapshotId??'');setSyncMessage(syncStatus()||'Selected latest confirmed snapshot');}}>Use synced snapshot</button>
        <label>Run snapshot ID<input value={snapshotId} onChange={event=>setSnapshotId(event.target.value)}/></label>
      </div>
    </details>}
    {profile&&receivedRemote().filter(run=>run.status==='succeeded'&&run.result?.changeset?.length).map(run=><div key={run.id} className="build-server-result">
      <strong>Proposed file changes · {run.id}</strong><pre>{JSON.stringify(run.result?.changeset,null,2)}</pre>
      <button onClick={async()=>{try{const result=await desktopClient(profile).call<{status:string;conflicts?:string[]}>('POST','/v1/client/projects/apply',{id:projectId,runId:run.id});setSyncMessage(result.status+(result.conflicts?' · '+result.conflicts.join(', '):''));if(result.status==='applied')await syncRemote();}catch(error){setSyncMessage(String(error));}}}>Apply to approved project {projectId}</button>
    </div>)}
    {profile&&localRules.length>0&&<details>
      <summary>Transfer local triggers</summary>
      <label>Exact model for semantic conditions<input value={conditionModel} onChange={event=>setConditionModel(event.target.value)}/></label>
      {localRules.map(rule=><div key={rule.id} className="build-row">
        <span>{rule.name} · {ruleHandoffs().find(mapping=>mapping.id===rule.id&&mapping.profileId===profile.id)?.state??rule.mode}</span>
        {ruleHandoffs().some(mapping=>mapping.id===rule.id&&mapping.profileId===profile.id)?<button onClick={async()=>{try{await returnRuleHandoff(profile,rule.id);await syncRemote();setLocalRules((await rules()).filter(item=>item.action==='system'&&item.target===system.id));setSyncMessage(syncStatus()||'Returned');}catch(error){setSyncMessage(String(error));}}}>Return to desktop</button>:
          <button disabled={rule.mode!=='active'||!!rule.condition&&!conditionModel} onClick={async()=>{try{
            const bundle=await collectPortableGraph(system,{serverGui:profile.managed&&mode!=='desktop_only',serverOnly:profile.managed&&mode==='server_only'});if(mode!=='desktop_only')await (await import('./extension-deployment')).prepareExtensions(profile,bundle);const releaseId=await publishBundle(desktopClient(profile),bundle.graph,bundle.dependencies);
            await beginRuleHandoff(profile,rule,{v:1,requestId:rule.id,releaseId,input:null,placement:getPlacement()},conditionModel||undefined);
            await syncRemote();setLocalRules((await rules()).filter(item=>item.action==='system'&&item.target===system.id));setSyncMessage(syncStatus()||'Transferred');
          }catch(error){setSyncMessage(String(error));}}}>Transfer trigger</button>}
      </div>)}
    </details>}
    {profile&&localSchedules.length>0&&<details>
      <summary>Transfer local schedules</summary>
      {localSchedules.map(item=><div key={item.id} className="build-row">
        <span>{item.title} · {item.time} · {item.remote?.state??'local'}</span>
        {!item.remote&&item.status==='pending'?<button onClick={async()=>{try{
          const bundle=await collectPortableGraph(system,{serverGui:profile.managed&&mode!=='desktop_only',serverOnly:profile.managed&&mode==='server_only'});
          if(mode!=='desktop_only')await (await import('./extension-deployment')).prepareExtensions(profile,bundle);
          const releaseId=await publishBundle(desktopClient(profile),bundle.graph,bundle.dependencies);
          let value:RunRequest['input']=item.agentInput??'';try{value=JSON.parse(String(value));}catch{/* text */}
          await freezeSchedule(item.id,profile,{v:1,requestId:item.id,releaseId,input:value,placement:getPlacement(),snapshotId:snapshotId||undefined,snapshotMode:snapshotId?'workspace':undefined,approval:approval?'effectful':'none',...(inherit?{policyContext:{system:system.id,override:false}}:{})});
          await syncRemote();setLocalSchedules((await listSchedules()).filter(entry=>entry.systemId===system.id));setSyncMessage(syncStatus()||'Transferred');
        }catch(error){setSyncMessage(String(error));}}}>Transfer to server</button>:item.remote?<button onClick={async()=>{try{await returnSchedule(item,profile);await syncRemote();setLocalSchedules((await listSchedules()).filter(entry=>entry.systemId===system.id));setSyncMessage(syncStatus()||'Returned');}catch(error){setSyncMessage(String(error));}}}>Return to desktop</button>:null}
      </div>)}
    </details>}

    <p>Server execution sends the selected graph, nested supported graphs and workflow input to your server. Portable agents, approved tools and model workflows require matching server capabilities. Model steps may send input to the configured provider and incur charges. The server administrator can access submitted data.</p>
    {!profile&&<details>
      <summary>Advanced connection to an existing server</summary>
      <div className="build-row">
      <label>Server URL<input type="url" value={url} onChange={event=>setUrl(event.target.value)} disabled={busy}/></label>
      <label>Owner token<input type="password" autoComplete="off" value={token} onChange={event=>setToken(event.target.value)} disabled={busy}/></label>
      <label>One-time client pairing code<input type="password" value={pairingCode} onChange={event=>setPairingCode(event.target.value)}/></label>
      <button disabled={!pairingCode} onClick={async()=>{try{setProfile(await redeemDesktop(url,pairingCode));setPairingCode('');setSyncMessage('Paired');}catch(error){setSyncMessage(String(error));}}}>Pair client</button>
      </div>
    </details>}
    <div className="build-row">
      <label>Execution location<select value={mode} disabled={busy} onChange={e=>setMode(e.target.value as typeof mode)}>
        <option value="server_only">Server only</option><option value="auto">Automatic</option>
        {(!profile?.managed||worker?.managed)&&<><option value="hybrid">Hybrid</option><option value="desktop_only">Specific desktop worker</option></>}
      </select></label>
      {(mode==='hybrid'||mode==='auto')&&<label>Strategy<select value={strategy} onChange={event=>setStrategy(event.target.value as typeof strategy)}>
        <option value="once">One result</option><option value="split">Split steps</option>{mode==='hybrid'&&<option value="each">Independent runs on each device</option>}
      </select></label>}
      {mode==='hybrid'&&strategy==='each'&&<><label>Server worker{live.status?<select value={eachServer} onChange={e=>setEachServer(e.target.value)}><option value="">Choose worker</option>{live.status.workers.filter(item=>item.kind==='server').map(item=><option key={item.id} value={item.id}>{item.id} · {item.state}</option>)}</select>:<input value={eachServer} onChange={e=>setEachServer(e.target.value)}/>}</label>
        <label>Desktop worker{live.status?<select value={eachDesktop} onChange={e=>setEachDesktop(e.target.value)}><option value="">Choose worker</option>{live.status.workers.filter(item=>item.kind==='desktop').map(item=><option key={item.id} value={item.id}>{item.id} · {item.state}</option>)}</select>:<input value={eachDesktop} onChange={e=>setEachDesktop(e.target.value)}/>}</label>
        <label><input type="checkbox" checked={duplicateEffects} onChange={e=>setDuplicateEffects(e.target.checked)}/>Allow explicitly duplicated external effects</label></>}
      <label><input type="checkbox" checked={inherit} onChange={event=>setInherit(event.target.checked)}/>Use saved server policy defaults</label>
      <label><input type="checkbox" checked={approval} onChange={event=>setApproval(event.target.checked)}/>Require approval before effectful steps</label>
      {mode==='desktop_only'&&<label>Desktop worker{live.status?<select value={device} disabled={busy} onChange={e=>setDevice(e.target.value)}><option value="">Choose worker</option>{live.status.workers.filter(item=>item.kind==='desktop').map(item=><option key={item.id} value={item.id}>{item.id} · {item.state}</option>)}</select>:<input value={device} disabled={busy} onChange={e=>setDevice(e.target.value)}/>}</label>}
      {profile&&<button className="build-primary" disabled={busy||(mode==='desktop_only'&&!device)||(mode==='hybrid'&&strategy==='each'&&(!eachServer||!eachDesktop))} onClick={()=>void queueCurrent()}>Queue workflow</button>}
      {!profile&&<button disabled={busy||!token.trim()} onClick={()=>void act(async client=>{
        const request=await prepare(client);
        const fingerprint=JSON.stringify([url,request.releaseId,request.input,request.placement]);
        if (pending.current?.fingerprint!==fingerprint) pending.current={fingerprint,requestId:crypto.randomUUID()};
        const run=await client.call<RemoteRun>('POST','/v1/runs',{...request,requestId:pending.current.requestId});
        pending.current=undefined;
        setNotice('Submitted '+run.id);
        await refresh(client);
      })}>Publish and run</button>}
      <button disabled={busy||(!profile&&!token.trim())} onClick={()=>void act(refresh)}>Refresh runs</button>
    </div>
    <div className="build-row">
      <label>First remote run<input type="datetime-local" value={scheduledTime} disabled={busy} onChange={event=>setScheduledTime(event.target.value)}/></label>
      <label>Repeat<select value={repeat} disabled={busy} onChange={event=>setRepeat(event.target.value as typeof repeat)}>
        <option value="once">Once</option><option value="daily">Every 24 hours</option><option value="weekly">Every 7 days</option>
      </select></label>
      <button disabled={busy||!scheduledTime||(!profile&&!token.trim())} onClick={()=>void act(async client=>{
        const next=new Date(scheduledTime).getTime();
        if(!Number.isFinite(next)||next<=Date.now()) throw new Error('Choose a future time.');
        const request=await prepare(client);
        const intervalMs=repeat==='once'?null:repeat==='daily'?86400000:604800000;
        const fingerprint=JSON.stringify([profile?.id,profile?.url??url,request.releaseId,request.input,request.placement,next,intervalMs]);
        if(pendingSchedule.current?.fingerprint!==fingerprint) pendingSchedule.current={fingerprint,id:crypto.randomUUID()};
        const id=pendingSchedule.current.id;
        await client.call('PUT',prefix+'/schedules',{id,request:{...request,requestId:id},next,intervalMs});
        pendingSchedule.current=undefined;
        setNotice('Remote schedule registered: '+id);
        await refresh(client);
      })}>Schedule on server</button>
    </div>
    </details>
    {notice&&<p role="status">{notice}</p>}
    {schedules.map(schedule=><div key={schedule.id} className="build-server-result">
      <strong>Schedule · {schedule.id}</strong> · {schedule.next===null?'Inactive':new Date(schedule.next).toLocaleString()}
      {schedule.next!==null&&<button disabled={busy} onClick={()=>void act(async client=>{
        await client.call('POST',prefix+'/schedules/pause',{id:schedule.id});await refresh(client);
      })}>Pause</button>}
    </div>)}
    {approvals.map(item=><div key={item.id} className="build-server-result">
      <strong>Approval required · {item.node_id}</strong><pre>{JSON.stringify(item.parameters,null,2)}</pre>
      {(['approve','deny'] as const).map(decision=><button key={decision} onClick={async()=>{try{
        if(profile){await desktopClient(profile).call('POST','/v1/client/approvals/resolve',{id:item.id,decision});setApprovals(await desktopClient(profile).call('GET','/v1/client/approvals'));}
        else await act(async client=>{await client.call('POST','/v1/approvals/resolve',{id:item.id,decision});await refresh(client);});
      }catch(error){setNotice(String(error));}}}>{decision}</button>)}
    </div>)}
    {runs.map(run=><div key={run.id} className="build-server-result">
      <strong>{run.id}</strong> · {run.status}
      {run.error&&<p>{run.error}</p>}
      {run.status==='queued'&&run.placementPlan&&<p>{run.placementPlan.selected?'Ready: '+run.placementPlan.selected:run.placementPlan.candidates.map(item=>item.worker.id+' · '+item.reason).join(', ')||'Waiting for a paired worker'}</p>}
      {run.result&&<pre>{JSON.stringify(run.result.output??run.result,null,2)}</pre>}
      {['queued','running','waiting_approval'].includes(run.status)?<button disabled={busy} onClick={()=>void act(async client=>{
        await client.call('POST',prefix+'/runs/'+run.id+'/cancel');await refresh(client);
      })}>Cancel</button>:null}
      {run.status==='needs_review'&&<button disabled={busy} onClick={()=>void act(async client=>{
        await client.call('POST',prefix+'/runs/'+run.id+'/abandon');await refresh(client);
      })}>Abandon uncertain run</button>}
      {run.status==='succeeded'&&run.result?.trace?.graph.id===system.id&&<button disabled={busy} onClick={()=>void act(async client=>{
        const trace=run.result?.trace;
        if(!trace||trace.id!==run.id) throw new Error('Invalid run trace');
        saveBuildRun(trace);
        if (!readBuildRuns(system.id).some(item=>item.id===trace.id)) throw new Error('Unable to persist the run locally');
        await client.call('POST',prefix+'/receipts',{id:run.id});
        setNotice('Imported '+run.id);
      })}>Import into Build history</button>}
    </div>)}
  </section>;
}
