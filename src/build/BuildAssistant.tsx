import { useEffect, useRef, useState } from 'react';
import { ArrowUp, GitBranch, Sparkles, Square, X } from 'lucide-react';
import { isTauri } from '@tauri-apps/api/core';
import { open as chooseFolder } from '@tauri-apps/plugin-dialog';
import type { System } from './system';
import { historyKey, readThread, type Entry } from './workshop';
import type { BuildPlan, BuildRunLink } from './assistant-plan';
import { type ArchitectureAttachment } from './architecture-attachment';

export function BuildAssistant({ open, selected, onClose, onOpenSystem }: {
  open: boolean; selected?: System; onClose: () => void;
  onOpenSystem: (id: string, options?: { keepAssistant?:boolean; runId?:string }) => void;
}) {
  const [input, setInput] = useState('');
  const key = historyKey('build', selected?.id ?? '');
  const [threads, setThreads] = useState<Record<string, Entry[]>>({});
  const messages = threads[key] ?? readThread(key);
  const [workspace, setWorkspace] = useState('');
  const [activity, setActivity] = useState('');
  const [savedId, setSavedId] = useState('');
  const [plan, setPlan] = useState<BuildPlan>();
  const [run, setRun] = useState<BuildRunLink>();
  const [runWhenReady, setRunWhenReady] = useState(false);
  const [architecture, setArchitecture] = useState<ArchitectureAttachment>();
  const [readingArchitecture, setReadingArchitecture] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const thread = useRef<HTMLDivElement>(null);
  const selection = useRef(selected?.id);
  selection.current = selected?.id;

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (open && thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [open, messages, activity, error]);

  async function send(message = input, runRequested = runWhenReady) {
    const text = message.trim();
    if (!text || request.current || readingArchitecture) return;
    const controller = new AbortController();
    request.current = controller;
    setInput('');
    setError('');
    setPlan(undefined);
    setSavedId('');
    setRun(undefined);
    setRunWhenReady(false);
    setActivity('Opening the assistant');
    let targetId = '';
    let transcript = messages;
    function remember(entry: Entry) {
      const next = transcript = [...transcript, entry].slice(-60);
      try { localStorage.setItem(key, JSON.stringify(next)); }
      catch { setError('This conversation could not be saved locally.'); }
      setThreads(previous => ({...previous, [key]:next}));
    }
    remember({role:'user', text:architecture ? text + '\n\n📎 ' + architecture.name : text});
    try {
      const [{ answerBuildRequest }, { conversation }] = await Promise.all([import('./build-assistant'), import('./agent-session')]);
      const reply = await answerBuildRequest(conversation(messages), text, selected?.id, controller.signal, setActivity, id => {
        targetId = id;
        setSavedId(id);
        setRun(current => current?.systemId === id ? current : undefined);
      }, workspace, {runRequested,onPlan:setPlan,onRun:setRun,architecture});
      remember({role:'assistant', text:reply.answer});
    } catch (cause) {
      if (controller.signal.aborted) setError('Stopped. Any changes already saved are available in Build.');
      else setError(cause instanceof Error ? cause.message : String(cause));
      setInput((value) => value || text);
    } finally {
      request.current = null;
      setActivity('');
      if (targetId && targetId !== selected?.id && selection.current === selected?.id) {
        const targetKey = historyKey('build',targetId);
        if (!readThread(targetKey).length) {
          try { localStorage.setItem(targetKey,JSON.stringify(transcript)); }
          catch { setError('The conversation could not be attached to the saved workflow.'); }
          setThreads(previous => ({...previous,[targetKey]:transcript}));
        }
        onOpenSystem(targetId,{keepAssistant:true});
      }
    }
  }

  if (!open) return null;
  return <aside className="build-assistant" aria-label="Build assistant">
    <header>
      <span className="build-assistant-icon"><Sparkles size={17} /></span>
      <div><h2>Build assistant</h2><small>{selected?.name ?? 'All systems'}</small></div>
      <button aria-label="Close Build assistant" onClick={onClose}><X size={17} /></button>
    </header>
    <div className="build-assistant-thread" ref={thread} role="log">
      {!messages.length && <div className="build-assistant-empty">
        <h3>{selected ? 'What would you like to change?' : 'What do you want to build?'}</h3>
        <p>Describe the workflow and what it should produce. You can also ask how Build works.</p>
      </div>}
      {messages.map(({ role, text }, index) => <div key={index} className={`build-assistant-message is-${role}`} dir="auto">{text}</div>)}
      {activity && <small className="build-assistant-status">{activity}…</small>}
      {error && <p role="alert" className="build-assistant-error">{error}</p>}
    </div>
    {plan && <details className="build-assistant-plan" key={plan.title} open={Boolean(activity)}>
      <summary dir="auto">{plan.title} · {plan.steps.filter(step => step.status === 'done').length}/{plan.steps.length}</summary>
      <ol>{plan.steps.map(step => <li key={step.id} dir="auto">
        <span>{step.status === 'done' ? '✓' : step.status === 'working' ? '↻' : step.status === 'blocked' ? '!' : '○'} {step.title}</span>
        {step.note && <small>{step.note}</small>}
      </li>)}</ol>
    </details>}
    {selected && !activity && !run && <button className="build-assistant-open" onClick={() => void send('Inspect the latest run of this workflow. Identify the failing step and explain how to fix it.',false)}>Inspect latest run</button>}
    {savedId && selected?.id !== savedId && <button className="build-assistant-open" disabled={Boolean(activity)} onClick={() => onOpenSystem(savedId)}><GitBranch size={16} /> Open saved workflow</button>}
    {run && <button className="build-assistant-open" disabled={Boolean(activity)} onClick={() => onOpenSystem(run.systemId,{runId:run.id})}>View run · {run.status}</button>}
    {isTauri() && <button className="build-assistant-open" disabled={Boolean(activity)} title={workspace || selected?.projectPath}
      onClick={async () => {
        try {
          const folder = await chooseFolder({directory:true});
          if (typeof folder === 'string') setWorkspace(folder);
        } catch (cause) { setError(String(cause)); }
      }}>{workspace ? 'Change terminal folder' : 'Choose terminal folder'}</button>}
    <label className="build-assistant-attachment">Attach design (.md, .zip)
      <input type="file" accept=".md,.markdown,.zip" disabled={Boolean(activity) || readingArchitecture} onChange={async event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!file) return;
        setReadingArchitecture(true); setError('');
        setArchitecture(undefined);
        try {
          const { readArchitectureFile } = await import('./architecture-zip');
          setArchitecture(await readArchitectureFile(file));
        } catch (cause) { setError(String(cause)); }
        finally { setReadingArchitecture(false); }
      }}/>
    </label>
    {architecture && <div className="build-assistant-attachment"><span dir="auto">{architecture.name}{architecture.files && " · " + architecture.files.size + " files · " + architecture.entry}</span>
      <button type="button" disabled={Boolean(activity)} aria-label="Remove architecture attachment" onClick={() => setArchitecture(undefined)}><X size={14}/></button>
    </div>}
    <label className="build-assistant-run-option"><input type="checkbox" checked={runWhenReady} disabled={Boolean(activity)}
      onChange={event => setRunWhenReady(event.target.checked)}/> Run when ready</label>
    <form className="build-assistant-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <textarea aria-label="Message Build assistant" dir="auto" placeholder={architecture ? 'Ask to build, revise or review this design…' : 'Describe a workflow or ask a question…'} value={input} rows={3}
        onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
        }} />
      {activity ? <button type="button" aria-label="Stop assistant" onClick={() => request.current?.abort()}><Square size={15} /></button>
        : <button type="submit" className="build-primary" disabled={!input.trim() || readingArchitecture} aria-label="Send message"><ArrowUp size={17} /></button>}
    </form>
  </aside>;
}
