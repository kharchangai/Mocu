import {invoke} from '@tauri-apps/api/core';
import { useState,useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Zap,Plus,Clock3,Pause,Play,Trash2,X,Sparkles,Settings2,Search,ArrowRight,GitBranch,Bot,Bell,Plug,FlaskConical } from 'lucide-react';
import { open,confirm } from '@tauri-apps/plugin-dialog';
import { definition, fresh, sources, type Rule,type Source,type RecordRow, validate } from './types';
import { rules,save,removeRule,history,subscribe,setting,configure } from './store';
import { defaults,simulate,samples,type Preferences } from './engine';
import { event } from './events';
import { loadProjectWorkspaces } from '../chat/services/projectWorkspaces';
import { loadSystems } from '../build/storage';
import { loadCatalog } from '../build/resources';
import type { Catalog } from '../build/system';
import './triggers.css';

const label=(s:string)=>s.replace(/[._]/g,' ').replace(/^./,x=>x.toUpperCase());
const projects=()=>loadProjectWorkspaces().map(p=><option key={p.path} value={p.path}>{p.name}</option>);
function useCatalog(){
  const [catalog,set]=useState<Catalog>();
  useEffect(()=>{void loadCatalog().then(set).catch(console.error)},[]);
  return catalog;
}
export function TriggerEditor({initial,close}:{initial:Rule;close:(saved?:Rule)=>void}){
  const [r,set]=useState(initial);
  const [sample,input]=useState('');
  const [report,show]=useState('');
  const [prompt,describe]=useState('');
  const [busy,wait]=useState(false);
  const [error,warn]=useState('');
  const catalog=useCatalog();
  const patch=(values:Partial<Rule>)=>set(old=>({...old,...values}));
  const file=r.source.startsWith('file.');
  const chat=r.source.startsWith('chat.');
  const systems=loadSystems();
  const commands=catalog?.extensions.find(x=>x.manifest.id===r.target)?.manifest.commands?.filter(x=>!x.interactive);
  async function act(fn:()=>Promise<void>){
    wait(true);warn('');
    try{await fn()}catch(err){warn(String(err))}finally{wait(false)}
  }
  async function draft(){
    const {getMainAgentLlm}=await import('../services/ai/llm');
    const model=await getMainAgentLlm('');
    const response=await model.invoke([['system','Return only a JSON object with name, source, condition (yes/no question or empty for deterministic), instruction, action (agent, system or notify), target (exact agent name or system ID). Use this catalog: '+JSON.stringify({sources,agents:catalog?.agents.map(a=>a.agentName),systems:systems.map(({id,name})=>({id,name}))})],['human',prompt]]);
    const parsed=definition.parse(JSON.parse(String(response.content).replace(/^```(?:json)?\s*|\s*```$/g,'')));
    patch({name:parsed.name,source:parsed.source,condition:parsed.condition,instruction:parsed.instruction,mode:'shadow',
      ...(!r.node?{action:parsed.action,target:parsed.target}:{}),delivery:'notify'});
  }
  async function submit(){
    validate(r);
    if(r.source==='extension.event'&&!r.origin)throw Error('Choose a trusted source extension.');
    if(r.action==='agent'&&!catalog?.agents.some(a=>a.agentName===r.target))throw Error('Select an installed agent.');
    if(r.action==='system'&&!systems.some(s=>s.id===r.target))throw Error('Select a saved system.');
    if(r.action==='extension'&&!commands?.some(c=>c.id===r.command))throw Error('Select a non-interactive command.');
    close(await save(r));
  }
  return createPortal(<div className="tg tg-mask"><form role="dialog" aria-modal="true" aria-label="Trigger editor" className="tg-editor" onSubmit={e=>{e.preventDefault();void act(submit)}}>
    <header><Zap size={19}/><b>{r.node?'Build trigger':'Trigger editor'}</b><button type="button" aria-label="Close" onClick={()=>close()}><X size={17}/></button></header>
    <div className="tg-scroll">
      <details className="tg-ai"><summary><Sparkles size={16}/> Create with AI</summary>
        <textarea dir="auto" placeholder="When should Mocu act, and what should it do?" value={prompt} onChange={e=>describe(e.target.value)}/>
        <button type="button" disabled={!prompt.trim()||busy||!catalog} onClick={()=>void act(draft)}>Generate draft</button>
      </details>
      <label>Name<input dir="auto" required value={r.name} onChange={e=>patch({name:e.target.value})}/></label>
      <h3>01　Listen for</h3>
      <div className="tg-pair">
        <label>Event<select value={r.source} onChange={e=>patch({source:e.target.value as Source,origin:'',folder:'',path:'',delivery:'notify'})}>{sources.filter(x=>x!=='custom').map(x=><option key={x} value={x}>{label(x)}</option>)}</select></label>
        <label>Project<select disabled={file||r.source==='webhook.received'||r.source==='extension.event'||r.source==='schedule.fired'} value={r.path} onChange={e=>patch({path:e.target.value})}><option value="">All projects</option>{projects()}</select></label>
      </div>
      {file?<button type="button" onClick={async()=>{const folder=await open({directory:true});if(typeof folder==='string')patch({folder})}}>{r.folder||'Choose folder…'}</button>:
        r.source==='extension.event'?<label>Source extension<select value={r.origin} required onChange={e=>patch({origin:e.target.value})}><option value="">Select extension</option>{catalog?.extensions.map(({manifest:m})=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>:
        !chat&&<label>Source name or ID<input placeholder="Any source" value={r.origin} onChange={e=>patch({origin:e.target.value})}/></label>}
      <h3>02　Match</h3>
      <label>Contains any of<input placeholder="Optional · earnings | revenue | AI" dir="auto" value={r.filter} onChange={e=>patch({filter:e.target.value})}/></label>
      <label>AI decision · optional<textarea dir="auto" placeholder="Does this discussion include signs of market stress?" value={r.condition} onChange={e=>patch({condition:e.target.value})}/></label>
      <h3>03　Run in background</h3>
      {r.node?<p>Start {systems.find(s=>s.id===r.target)?.name} through this input.</p>:<div className="tg-pair">
        <label>Action<select value={r.action} onChange={e=>patch({action:e.target.value as Rule['action'],target:'',command:'',delivery:'notify'})}>{['agent','system','extension','notify'].map(x=><option key={x} value={x}>{label(x)}</option>)}</select></label>
        {r.action!=='notify'&&<label>Target<select required value={r.target} onChange={e=>patch({target:e.target.value,command:''})}><option value="">Choose…</option>
          {r.action==='agent'?catalog?.agents.map(a=><option key={a.id}>{a.agentName}</option>):r.action==='system'?systems.map(s=><option key={s.id} value={s.id}>{s.name}</option>):catalog?.extensions.map(({manifest:m})=><option key={m.id} value={m.id}>{m.name}</option>)}
        </select></label>}
      </div>}
      {r.action==='extension'&&<label>Command<select required value={r.command} onChange={e=>patch({command:e.target.value})}><option value="">Choose command</option>{commands?.map(c=><option key={c.id} value={c.id}>{c.title||c.id}</option>)}</select></label>}
      {(r.action==='agent'||r.delivery==='resume')&&<label>Assignment<textarea dir="auto" value={r.instruction} placeholder="What should the agent do with the event?" onChange={e=>patch({instruction:e.target.value})}/></label>}
      <div className="tg-pair">
        <label>Result<select disabled={r.action==='notify'} value={r.delivery} onChange={e=>patch({delivery:e.target.value as Rule['delivery']})}>
          <option value="notify">Notify me</option><option value="silent">History only</option><option value="conditional">Notify if important</option>{r.path&&<option value="memory">Project memory</option>}{chat&&<><option value="chat">Send to chat</option><option value="resume">Project report</option></>}
        </select></label>
        <label>Mode<select value={r.mode} onChange={e=>patch({mode:e.target.value as Rule['mode']})}>
          {r.mode==='suggested'&&<option value="suggested">Suggested</option>}<option value="shadow">Shadow · observe only</option><option value="active">Active</option><option value="paused">Paused</option></select></label>
      </div>
      <details><summary>Limits &amp; repeated events</summary>
        <label>When already running<select value={r.concurrency} onChange={e=>patch({concurrency:e.target.value as Rule['concurrency']})}>{['queue','ignore','replace','merge','parallel'].map(x=><option key={x} value={x}>{label(x)}</option>)}</select></label>
        <div className="tg-pair">{([['cooldown','Cooldown · seconds'],['daily','Runs per day'],['count','Matches required'],['minutes','Window · minutes'],['debounce','Debounce · seconds'],['threshold','AI threshold · 0–1'],['budget','AI checks per day']] as const).map(([k,title])=><label key={k}>{title}<input type="number" step={k==='threshold'?0.01:1} value={r[k]} onChange={e=>patch({[k]:Number(e.target.value)})}/></label>)}</div>
      </details>
      <details><summary><FlaskConical size={15}/> Test without actions</summary>
        <textarea value={sample} onChange={e=>input(e.target.value)} placeholder="Paste an event or message"/>
        <button type="button" disabled={busy||!sample} onClick={()=>void act(async()=>show(await simulate(r,[event(r.source==='chat.message.any'?'chat.message.user':r.source,sample,{origin:r.folder||r.origin,path:r.path})])))}>Test match</button>
        <button type="button" disabled={busy} onClick={()=>void act(async()=>show(await simulate(r,await samples(r))))}>Replay up to 20 events</button>
        <p>AI conditions use model calls. Replay checks matching only.</p><pre dir="auto">{report}</pre>
      </details>
      <p>Active actions run with the selected resource’s permissions. Events and results are stored locally.</p>
    </div>
    {error&&<p role="alert">{error}</p>}
    <footer><button type="button" onClick={()=>close()}>Cancel</button><button disabled={busy} className="tg-primary">{busy?'Working…':r.mode==='active'?'Save & activate':'Save trigger'}</button></footer>
  </form></div>,document.body);
}

function Webhook(){
  const [session,set]=useState<[string,string]|null>(null);
  const [error,warn]=useState('');
  async function change(action:string){
    try{set(await invoke<[string,string]|null>('trigger_webhook',{action}));warn('')}
    catch(e){warn(String(e))}
  }
  useEffect(()=>{void change('status')},[]);
  return <section className="tg-card">
    <h3>Local webhook</h3>
    <p>Accept JSON from local applications for this session. Create a Webhook received rule first. Requests require a bearer token. Maximum 64 KB.</p>
    {session&&<><pre>{session[0]}</pre>
      <button onClick={()=>void navigator.clipboard.writeText(session[1])}>Copy bearer token</button>
      <p>Send a POST with Authorization: Bearer &lt;token&gt;. Stopping the listener revokes this token.</p></>}
    <button className="tg-primary" onClick={()=>void change(session?'stop':'start')}>{session?'Stop listener':'Start local listener'}</button>
    {error&&<p role="alert">{error}</p>}
  </section>
}

function Discovery(){
  const catalog=useCatalog();
  const [path,choose]=useState('');
  const [policy,set]=useState<Preferences>(defaults);
  useEffect(()=>{let stale=false;void setting('discovery:'+path,defaults).then(p=>{if(!stale)set(p)});return ()=>{stale=true}},[path]);
  function change(p:Preferences){set(p);void configure('discovery:'+path,p)}
  return <section className="tg-card">
    <h3>Discover repeated assignments</h3>
    <select value={path} onChange={e=>choose(e.target.value)}><option value="">Choose a project</option>{projects()}</select>
    {path&&<><select value={policy.mode} onChange={e=>change({...policy,mode:e.target.value as Preferences['mode']})}>{['manual','suggest','automatic'].map(m=><option key={m} value={m}>{label(m)}</option>)}</select>
      <p>Suggest reviews repeated assignments with your model. Automatic can activate chat rules only for agents you authorize below, using their configured permissions.</p>
      {policy.mode==='automatic'&&catalog?.agents.map(({agentName:a})=><label key={a}><span><input type="checkbox" checked={policy.allowed.includes(a)} onChange={e=>change({...policy,allowed:e.target.checked?[...policy.allowed,a]:policy.allowed.filter(x=>x!==a)})}/> {a}</span></label>)}
    </>}
  </section>;
}
export function Triggers(){
  const [items,set]=useState<Rule[]>([]);
  const [logs,record]=useState<RecordRow[]>([]);
  const [editor,edit]=useState<Rule>();
  const [tab,go]=useState('All');
  const [query,search]=useState('');
  const [error,warn]=useState('');
  useEffect(()=>{
    let seq=0;
    function refresh(){const id=++seq;void Promise.all([rules(),history()]).then(([a,b])=>{if(id===seq){set(a);record(b)}}).catch(err=>warn(String(err)))}
    refresh();return subscribe(refresh)
  },[]);
  const shown=items.filter(r=>(tab==='All'||tab==='Build'&&r.node||tab.toLowerCase()===r.mode)&&[r.name,r.target,r.source,r.condition].join(' ').toLowerCase().includes(query.toLowerCase()));
  return <main className="tg tg-page">
    <header><Zap size={25}/><h1>Triggers</h1><button className="tg-primary" onClick={()=>edit({...fresh(),mode:'shadow'})}><Plus size={16}/>New trigger</button></header>
    <p>{items.filter(r=>r.mode==='active').length} active　·　{items.filter(r=>r.mode==='suggested').length} suggestions　·　{items.filter(r=>r.mode==='shadow').length} observing</p>
    <nav>{['All','Active','Suggested','Paused','Shadow','Build','History','Discovery','Webhook'].map(x=><button key={x} aria-pressed={tab===x} onClick={()=>go(x)}>{x}</button>)}</nav>
    {error&&<p role="alert">{error}</p>}
    {tab==='Webhook'?<Webhook/>:tab==='Discovery'?<Discovery/>:tab==='History'?<section>{!logs.length&&<p>No events recorded yet.</p>}{logs.map(x=><details key={x.id}><summary><Clock3 size={15}/>{items.find(i=>i.id===x.rid)?.name||'Trigger'} · {x.status} · {new Date(x.time).toLocaleString()}</summary><pre dir="auto">{x.detail}</pre></details>)}</section>:<>
      <label className="tg-search"><Search size={16}/><input placeholder="Search triggers and actions" value={query} onChange={e=>search(e.target.value)}/></label>
      {!shown.length&&<div className="tg-empty"><Zap size={28}/><h3>{items.length?'No matching triggers':'Start with an event'}</h3><p>Watch a project discussion, a folder or an extension. Test your rule in shadow mode before enabling it.</p></div>}
      {shown.map(r=>{
        const Icon={agent:Bot,system:GitBranch,extension:Plug,notify:Bell}[r.action];
        return <article className="tg-card" key={r.id}>
          <header><Icon size={20}/><b dir="auto">{r.name}</b><small data-state={r.mode}>{r.mode}</small>
            <button title="Edit trigger" onClick={()=>edit(r)}><Settings2 size={16}/></button>
            <button title={r.mode==='active'?'Pause':'Review and enable'} onClick={()=>r.mode==='active'?void save({...r,mode:'paused'}).catch(err=>warn(String(err))):edit({...r,mode:'active'})}>{r.mode==='active'?<Pause size={15}/>:<Play size={15}/>}</button>
            <button title="Delete trigger" onClick={async()=>{if(await confirm('Delete '+r.name+'?'))await removeRule(r.id)}}><Trash2 size={15}/></button>
          </header>
          <div className="tg-route">{label(r.source)}<ArrowRight size={14}/>{r.condition&&<><Sparkles size={14}/>Decision<ArrowRight size={14}/></>}{r.action==='system'?loadSystems().find(s=>s.id===r.target)?.name||'Missing system':r.target||'Notify me'}</div>
          <p dir="auto">{r.condition||r.filter||r.folder||r.reason}</p>
          <p>{r.path||'All projects'} · {r.cooldown}s cooldown · {r.daily} runs/day</p>
          <details><summary>Recent activity</summary>{logs.filter(l=>l.rid===r.id).slice(0,8).map(l=><pre key={l.id}>{new Date(l.time).toLocaleString()} · {l.status}{'\n'}{l.detail}</pre>)}</details>
        </article>
      })}
    </>}
    {editor&&<TriggerEditor initial={editor} close={()=>edit(undefined)}/>}
  </main>;
}
