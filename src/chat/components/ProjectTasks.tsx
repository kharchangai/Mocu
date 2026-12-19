import { getPendingAskUserQuestion, resolveAskUserAnswer, subscribeToAskUserQuestions } from '../../services/ai/tools/ask-user-tool';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Asterisk, ChevronRight, CircleCheck, Clock3, Layers } from 'lucide-react';
import { controlTask, readTasks, storageWarning, subscribeTasks, working, type Task } from '../../services/ai/project-tasks';
import './ProjectTasks.css';

export function useProjectTasks(path:string,chat:string|null) {
  const store = useSyncExternalStore(subscribeTasks,readTasks);
  return store.filter(t=>t.chat===chat && t.path===path.trim());
}

function Question({id}:{id:string}) {
  const question = useSyncExternalStore(subscribeToAskUserQuestions,()=>getPendingAskUserQuestion(id));
  const [answer,setAnswer] = useState('');
  if (!question) return null;
  const submit = (value:string) => {
    if (value.trim()) resolveAskUserAnswer(question.toolCallId,value.trim(),id);
    setAnswer('');
  };
  return <div className="task-body">
    <p dir="auto">{question.question}</p>
    {question.options.map(option=><button key={option} onClick={()=>submit(option)}>{option}</button>)}
    <textarea dir="auto" placeholder="Your answer" value={answer} onChange={e=>setAnswer(e.target.value)}/>
    <button onClick={()=>submit(answer)}>Reply</button>
  </div>;
}

function Row({t}:{t:Task}) {
  const [draft,setDraft] = useState('');
  const [now,tick] = useState(Date.now);
  const running = working(t);
  useEffect(()=>{
    if (!running) return;
    const timer=setInterval(()=>tick(Date.now()),1000);
    return ()=>clearInterval(timer);
  },[running]);
  const active = t.jobs.filter(j=>j.status==='running');
  const done = t.jobs.filter(j=>j.status==='done').length;
  const seconds = Math.max(0,Math.floor((now-t.started)/1000));
  const status = t.cancelled?'Stopped':t.paused?'Report paused':t.reporting?'Writing report':t.error?'Report failed':active.length?active.length+' working':done===t.jobs.length?'Done':'Needs attention';
  const accent = ['#9171db','#dc8153','#279a89','#568cda','#cf618a'][t.id.charCodeAt(0)%5];
  return <>
    {active.map(j=>j.runId && <Question key={j.runId} id={j.runId}/>)}
    <details className="task-row">
    <summary>
      <Asterisk size={25} strokeWidth={3.5} color={accent} className={running?'task-spin':''}/>
      <span><b dir="auto">{t.title}</b><small>{status} · {done}/{t.jobs.length} done</small></span>
      {running ? <time>{Math.floor(seconds/60)}m {seconds%60}s</time>:<time>{new Date(t.started).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</time>}
      <ChevronRight size={14}/>
    </summary>
    <div className="task-body">
      <p dir="auto">{t.request}</p>
      {t.jobs.map((j,i)=><details key={i}>
        <summary>{j.tool.replace(/^agent_/,'').replace(/_/g,' ')} · {j.status}</summary>
        <pre dir="auto">{JSON.stringify(j.args,null,2)}</pre>
        {j.status==='running' && j.label}
        {j.log.map(l=><details key={l.id}><summary>{l.tool} · {l.status}</summary><pre dir="auto">{l.result}</pre></details>)}
        <pre dir="auto">{j.output}</pre>
      </details>)}
      {t.reports.map((r,i)=><details key={i}><summary>Report {i+1}</summary><pre dir="auto">{r.text}</pre></details>)}
      {t.error && <p role="alert">{t.error}</p>}
      {t.policy!=='none' && <p dir="auto">{t.followUp}</p>}
      {t.policy!=='none' && !t.cancelled && (running || t.paused || t.error || done<t.jobs.length) && <>
        <textarea dir="auto" placeholder="Revise report instructions" value={draft} onChange={e=>setDraft(e.target.value)}/>
        {draft.trim() && <button onClick={()=>{controlTask(t,'update',draft);setDraft('')}}>Apply</button>}
        <button onClick={()=>controlTask(t,t.paused||t.error?'resume':'pause')}>{t.paused||t.error?'Resume report':'Pause report'}</button>
      </>}
      {running && <button onClick={()=>controlTask(t,'cancel')}>Stop</button>}
      {!running && done<t.jobs.length && <button onClick={()=>controlTask(t,'retry')}>Retry unfinished</button>}
      {!running && <button onClick={()=>controlTask(t,'dismiss')}>Dismiss</button>}
    </div>
  </details></>;
}
export function ProjectTasks({items}:{items:Task[]}) {
  if (!items.length) return null;
  return <div className="project-tasks">
    <strong><Layers size={15}/> Background tasks</strong>
    {storageWarning && <p role="alert">Storage full. New results may not survive restart.</p>}
    {[true,false].map(active=>{
      const group=items.filter(t=>!!working(t)===active);
      return group.length?<section key={String(active)}>
        <small>{active?<Clock3 size={13}/>:<CircleCheck size={13}/>} {active?'Working':'History'} · {group.length}</small>
        {group.map(t=><Row key={t.id} t={t}/>)}
      </section>:null;
    })}
  </div>;
}
