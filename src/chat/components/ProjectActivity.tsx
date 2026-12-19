import { ProjectTasks } from './ProjectTasks';
import type { Task } from '../../services/ai/project-tasks';
import { useState } from 'react';
import { Bot, Check, ChevronDown, ChevronRight, CircleAlert, LoaderCircle, Minus, Users, X } from 'lucide-react';
import type { AgentToolActivity as Entry } from '../services/toolActivity';
import { ToolActivityFeed, getToolLabel } from './ToolActivityFeed';
import './ProjectActivity.css';

export const isDelegate = (item: Entry) => !!item.delegateName || item.tool.startsWith('agent_');
const nameOf = (item: Entry) => item.delegateName || getToolLabel(item.tool.slice(6));
const states = { running: LoaderCircle, done: Check, error: CircleAlert, cancelled: Minus };
const labels = { running: 'Working', done: 'Completed', error: 'Failed', cancelled: 'Stopped' };

export function splitActivity(entries: Entry[]) {
  const delegates = entries.filter(isDelegate);
  const logs = new Map<string, Entry[]>(delegates.map(item => [item.id, []]));
  const main: Entry[] = [];
  for (const entry of entries) {
    if (isDelegate(entry)) continue;
    const owner = entry.ownerRunId && logs.get(entry.ownerRunId);
    if (owner) owner.push(entry);
    else main.push(entry);
  }
  return { delegates, logs, main };
}

export function ConversationTrace({ activities, open }: { activities: Entry[]; open: (id: string) => void }) {
  const { main, delegates } = splitActivity(activities);
  return <>
    <ToolActivityFeed activities={main}/>
    {delegates.length > 0 && <div className="team-links">
      {delegates.map(item => {
        const Status = states[item.status];
        return <button key={item.id} type="button" onClick={() => open(item.id)} data-status={item.status}>
          <Bot size={14}/><strong>{nameOf(item)}</strong><Status size={13}/>{labels[item.status]}<ChevronRight size={12}/>
        </button>;
      })}
    </div>}
  </>;
}

function Run({ item, logs, expanded, toggle, parent }: {
  item: Entry; logs: Entry[]; expanded: boolean; toggle: () => void; parent?: Entry;
}) {
  const Status = states[item.status];
  const tools = logs.filter(log => !log.kind || log.kind === 'tool');
  const current = tools.find(log => log.status === 'running');
  const failed = tools.filter(log => log.status === 'error').length;
  const task = String(item.args?.request ?? item.args?.task ?? '');
  const notes = logs.filter(log => log.kind === 'note' && log.text?.trim() && log.text.trim() !== item.result?.trim());
  const duration = item.startedAt && item.finishedAt ? Math.max(1, Math.round((item.finishedAt - item.startedAt) / 1000)) : null;
  return <article className="team-run" data-status={item.status}>
    <button className="team-head" type="button" onClick={toggle} aria-expanded={expanded}>
      <i><Bot size={18}/></i>
      <span><strong dir="auto">{nameOf(item)}</strong>
        <small><Status size={12}/>{labels[item.status]} · {tools.length} {tools.length === 1 ? 'tool' : 'tools'}
          {duration ? ' · ' + duration + 's' : ''}{failed ? ' · ' + failed + ' failed' : ''}</small>
      </span>
      {expanded ? <ChevronDown size={16}/> : <ChevronRight size={16}/>}
    </button>
    {parent && <small className="team-parent">Via {nameOf(parent)}</small>}
    {task && <p className="team-task" dir="auto">{task}</p>}
    {item.status === 'running' && <div className="team-current" dir="auto">
      {current?.progressMessage || (current ? getToolLabel(current.tool) : item.progressMessage || (notes.length ? 'Preparing response…' : 'Working on assignment…'))}
    </div>}
    {expanded && <div className="team-log">
      {tools.length > 0 && <><h4>Tool calls</h4><ToolActivityFeed activities={tools} nested/></>}
      {notes.length > 0 && <details open={item.status === 'running'}><summary>Updates</summary>
        {notes.map(note => <p key={note.id} dir="auto">{note.text}</p>)}</details>}
      {item.result && <><h4>{item.status === 'error' ? 'Error' : 'Result'}</h4>
        <pre dir="auto">{item.result}</pre></>}
      {!tools.length && !notes.length && !item.result && <small>{item.status === 'running' ? 'Waiting for first update…' : 'No output recorded.'}</small>}
    </div>}
  </article>;
}

export function ActivityPanel({ tasks, activities, close, latest, selected, select }: {
  tasks?: Task[]; activities: Entry[]; close: () => void; latest?: () => void; selected?: string; select: (id?: string) => void;
}) {
  const { delegates, logs } = splitActivity(activities);
  const active = delegates.filter(item => item.status === 'running').length;
  const [runningOnly, setRunningOnly] = useState(false);
  return <aside className="pa-panel" aria-label="Delegated agents" dir="ltr">
    <header><Users size={17}/><strong>Tasks</strong><small>{active + (tasks?.reduce((n,t)=>n+t.jobs.filter(j=>j.status==="running").length+Number(!!t.reporting),0) || 0)} active</small>
      <button type="button" onClick={close} aria-label="Close agents"><X size={17}/></button>
    </header>
    {latest && <button className="team-latest" type="button" onClick={latest}>Return to latest agents →</button>}
    {delegates.length > 1 && <nav>{['All', 'Running'].map((name,i) =>
      <button type="button" key={name} aria-pressed={runningOnly === !!i} onClick={() => { setRunningOnly(!!i); if (i) select(undefined); }}>{name} {i ? active : delegates.length}</button>)}</nav>}
    <div className="team-list">
      <ProjectTasks items={tasks ?? []}/>
      {!!tasks?.length && !!delegates.length && <strong>Chat agents</strong>}
      {runningOnly && !active && !selected && <p>No agents running</p>}
      {delegates.filter(item => !runningOnly || item.status === 'running' || item.id === selected).map(item =>
        <Run key={item.id} item={item} logs={logs.get(item.id) ?? []} expanded={item.id === selected}
          parent={delegates.find(parent => parent.id === item.ownerRunId)}
          toggle={() => select(item.id === selected ? undefined : item.id)}/>)}
    </div>
  </aside>;
}
