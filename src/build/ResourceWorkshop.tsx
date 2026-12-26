import { AgentThinking } from '../chat/components/agents/AgentThinking';
import type { GatewayModel } from '../services/ai/model-catalog';
import { groups, options, selectCapabilities } from './agent-capabilities';
import { confirm, open as chooseFolder } from '@tauri-apps/plugin-dialog';
import { isTauri } from '@tauri-apps/api/core';
import { useMemo } from 'react';
import { Play } from 'lucide-react';
import { changes, historyKey, readThread, relevantLogs, testGraph, type Entry } from './workshop';
import { diagnosticText, type BuildRun } from './run-history';
import { executeSystem, type Node, type Catalog, type System } from './system';
import { loadCatalog } from './resources';
import { OutputView } from './OutputView';
import { useEffect, useRef, useState } from 'react';
import { Plus, Sparkles, X } from 'lucide-react';
import { z } from 'zod';
import type { ExtensionCommand } from '../extensions/types/extension';
import type { ResourceDraft } from './resources';
import { resourceKinds } from './BuildCanvas';

export type WorkshopKind = 'agent' | 'skill' | 'extension';

const commandSchema = z.object({
  id: z.string().regex(/^[\w.-]+$/), title: z.string().trim().min(1), description: z.string().optional(),
  workflowInputs: z.array(z.string().trim().min(1).max(100)).optional(),
});

export function CommandEditor({ commands, onChange, busy }: { commands: ExtensionCommand[]; onChange: (value: ExtensionCommand[]) => void; busy: boolean }) {
  return <section className="build-command-editor">
    {commands.map((command, index) => <fieldset key={index} disabled={busy}>
      <legend>Command {index + 1}</legend>
      <label>Display name<input value={command.title} onChange={(event) => onChange(commands.map((item, i) => i === index ? { ...item, title: event.target.value } : item))} /></label>
      <label>Command ID<input value={command.id} onChange={(event) => onChange(commands.map((item, i) => i === index ? { ...item, id: event.target.value } : item))} /></label>
      <label>Inputs and behavior<textarea rows={2} value={command.description ?? ''} onChange={(event) => onChange(commands.map((item, i) => i === index ? { ...item, description: event.target.value } : item))} /></label>
      <label>Input field names<input key={`${command.id}:${command.workflowInputs?.join(',') ?? ''}`}
        defaultValue={command.workflowInputs?.join(', ') ?? ''} placeholder="query, limit"
        onBlur={(event) => onChange(commands.map((item, i) => i === index ? {
          ...item, workflowInputs: [...new Set(event.target.value.split(',').map((field) => field.trim()).filter(Boolean))],
        } : item))} /></label>
      <button type="button" aria-label={`Remove command ${index + 1}`} onClick={() => onChange(commands.filter((_, i) => i !== index))}><X size={14} /> Remove</button>
    </fieldset>)}
    <button type="button" disabled={busy} onClick={() => onChange([...commands, { id: '', title: '', description: '' }])}><Plus size={14} /> Add command</button>
  </section>;
}

export function ResourceWorkshop({ models, system, catalog, runs, kind, existing, onClose, onInstall, onRefresh }: {
  models:GatewayModel[]; system:System; catalog:Catalog; runs:BuildRun[]; kind: WorkshopKind; existing?: { target:Node; name: string; draft: ResourceDraft }; onClose: () => void; onInstall: (name: string, draft: ResourceDraft) => Promise<string>; onRefresh?: () => Promise<void>;
}) {
  const { icon: Icon, label } = resourceKinds[kind];
  const [name, setName] = useState(existing?.name ?? '');
  const [section, setSection] = useState('review');
  const [brief, setBrief] = useState('');
  const [draft, setDraft] = useState<ResourceDraft>(existing?.draft ?? {
    description: '', content: '', commands: kind === 'extension' ? [{ id: 'transform', title: 'Transform input' }] : undefined,
  });
  const [busy, setBusy] = useState<'draft' | 'install' | 'test'>();
  const [error, setError] = useState('');
  const [diskStale, setDiskStale] = useState(false);
  const [workspace, setWorkspace] = useState('');
  const [activity, setActivity] = useState('');
  const [input, setInput] = useState('');
  const [command, setCommand] = useState(existing?.target.command ?? '');
  const [expected, setExpected] = useState('');
  const [testResult, setTestResult] = useState('');
  const [includeLogs, setIncludeLogs] = useState(kind !== 'extension');
  const controller = useRef<AbortController | undefined>(undefined);
  const ref = existing?.target.ref;
  const available = useMemo(() => options(catalog,ref), [catalog,ref]);
  const logs = relevantLogs(runs, kind, ref);
  const extensionReport = kind === 'extension' ? JSON.stringify({
    name, command:existing?.target.command, logs:logs.slice(0,4), test:testResult,
  }, null, 2) : '';
  const [messages, setMessages] = useState<Entry[]>(() => ref ? readThread(historyKey(kind,ref)) : []);
  const thread = useRef<HTMLDivElement>(null);
  const [previous, setPrevious] = useState<ResourceDraft>();
  // Installation adds a runtime wrapper or skill front matter. Continue from disk.
  useEffect(() => {
    if (existing) { setDraft(existing.draft); setName(existing.name); }
  }, [existing]);
  const [initial] = useState(draft);
  const base = existing?.draft ?? initial;
  const diff = useMemo(() => changes(base,draft), [base,draft]);
  const dirty = Boolean(diff.added.length || diff.removed.length || diff.fields.length);
  const action = draft.commands?.find(c => c.id === command) ?? draft.commands?.[0];
  const saved = existing && !dirty && !diskStale;
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
    if (ref && messages.length) {
      try { localStorage.setItem(historyKey(kind,ref), JSON.stringify(messages.slice(-60))); }
      catch { setError('Local history is full. This conversation could not be saved.'); }
    }
  }, [messages, ref, kind]);
  useEffect(() => () => controller.current?.abort(), []);
  function record(text:string, role:Entry['role']='event') {
    setMessages(items => [...items, {role,text}]);
  }

  async function generate(prompt = brief, execution?:string) {
    if ((busy && !execution) || !prompt.trim()) return;
    const request = prompt.trim();
    const abort = new AbortController();
    controller.current = abort;
    record(request,'user');
    if (!execution && prompt === brief) setBrief('');
    setBusy('draft'); setError('');
    try {
      setActivity('Preparing source and run history');
      const { runWorkshopAgent } = await import('./workshop-agent');
      const installed = kind === 'extension' ? catalog.extensions.find(item => item.manifest.id === ref) : undefined;
      if (installed && dirty) throw new Error('Save your manual changes before using the installed extension assistant.');
      let diskChanged = false;
      try {
        const answer = await runWorkshopAgent({
          kind, name, draft, prompt:request, messages, installed, projectPath:workspace || system.projectPath, signal:abort.signal,
          sharedReport:kind === 'extension' && includeLogs
            ? execution ? JSON.stringify({name, logs:logs.slice(0,4), test:execution}) : extensionReport
            : undefined,
          context:kind === 'extension' ? undefined : {name, target:existing?.target, capabilities:kind === 'agent' ? available : undefined,
            connections:system.edges.filter(edge => edge.from === existing?.target.id || edge.to === existing?.target.id),
            logs:includeLogs ? logs.slice(0,4) : [], test:includeLogs ? execution ?? testResult : undefined},
          onActivity:setActivity,
          updateDraft:(update, proposedName) => {
            if (!existing && proposedName) setName(proposedName);
            setPrevious(draft);
            setDraft(current => {
              const next = {...current, ...update};
              if (kind === 'agent') Object.assign(next, selectCapabilities(update, catalog, ref, current));
              return next;
            });
            setSection('review');
          },
          prepareTest:value => {
            setInput(value.input); setExpected(value.expected);
            if (value.command) setCommand(value.command);
            setSection('test');
          },
          onDiskChange:() => { diskChanged = true; },
        });
        record(answer || 'The assistant returned no message.', 'assistant');
      } finally {
        if (diskChanged) {
          setPrevious(undefined);
          setTestResult('');
          setDiskStale(true);
          await onRefresh?.();
          setDiskStale(false);
        }
      }
    } catch (cause) {
      if (!abort.signal.aborted) setError(String(cause));
      record(abort.signal.aborted ? 'Request stopped' : 'Request failed · ' + String(cause).slice(0,500));
      if (!execution) setBrief(request);
    } finally { setBusy(undefined); }
  }

  async function test(review = false) {
    if (!saved || !existing || busy || kind === 'skill') return;
    const abort = new AbortController();
    controller.current = abort;
    let report = '';
    setBusy('test'); setError(''); setTestResult('');
    try {
      let value:unknown = input;
      if (kind === 'extension') value = input.trim() ? JSON.parse(input) : {};
      const graph = testGraph(system,existing.target,action?.id);
      setActivity('Running saved ' + kind);
      record('Started test · ' + (action?.id ?? name));
      const output = await executeSystem(graph,await loadCatalog(),value,abort.signal,() => {});
      report = diagnosticText(output) ?? 'No output';
      setTestResult(report);
      record('Execution completed · check output against expected behavior');
    } catch (cause) {
      report = 'Error: ' + String(cause);
      setTestResult(report); record(abort.signal.aborted ? 'Test stopped' : 'Test failed · see logs');
    } finally { setBusy(undefined); }
    if (review && !abort.signal.aborted) {
      await generate('Review the attached test result. Compare it to the expected behavior and flag uncertainty. Propose a draft fix only for confirmed problems.',
        JSON.stringify({command:action?.id,input:input.slice(0,1800),expected,result:report}));
    }
  }

  async function install() {
    if (diskStale) return;
    setBusy('install'); setError('');
    try {
      if (kind === 'extension') {
        const commands = z.array(commandSchema).min(1).parse(draft.commands);
        if (new Set(commands.map(({ id }) => id)).size !== commands.length) throw new Error('Command IDs must be unique.');
      }
      await onInstall(name.trim(), draft);
      setTestResult('');
      record('Saved · ' + new Date().toLocaleString()); setPrevious(undefined); setSection(kind === 'skill' ? 'review' : 'test');
    } catch (cause) { setError(String(cause)); }
    finally { setBusy(undefined); }
  }

  return <section className="build-workshop">
    <div className="build-workshop-heading"><span><Icon size={17} /> {existing ? `Edit ${existing.name}` : `New ${label.toLowerCase()}`}</span>
        <button className="build-primary" disabled={Boolean(busy) || diskStale || !!saved || !name.trim() || !draft.content.trim()} onClick={() => void install()}>{busy === 'install' ? 'Saving…' : existing ? 'Save changes' : 'Install and add to canvas'}</button>
      <button onClick={async () => { if (!dirty || await confirm('Discard unsaved edits?')) onClose(); }} disabled={Boolean(busy)} aria-label="Close workshop"><X size={17} /></button></div>
    {error && <div role="alert" className="build-error">{error}</div>}
    <div className="build-workshop-body">
      <aside className="studio-chat"><h2><Sparkles size={18} /> {label} assistant</h2>
        <div ref={thread} className="build-thread" role="log">
          <p className="studio-intro">{existing ? `What would you like to change in ${name}?` : `Describe the ${label.toLowerCase()} you want to build.`}</p>
          {!existing && !messages.length && !brief && <button className="build-example" onClick={() => setBrief({
            agent: 'Summarize incoming articles into five bullet points and flag claims that need verification.',
            extension: 'Create a command that accepts a list of articles and removes duplicates by URL. Return the unique articles and a count.',
            skill: 'Write a checklist for reviewing a news summary for accuracy, missing sources and clarity.',
          }[kind])}>Try an example prompt</button>}
          {messages.map((item, index) => <p key={index} className={item.role} dir="auto">{item.text}</p>)}
          {busy && <p role="status">{busy === 'install' ? 'Saving…' : activity}</p>}
        </div>
        <div className="studio-actions">
          {isTauri() && !(kind === 'extension' && existing) && <button disabled={!!busy} title={workspace || system.projectPath}
            onClick={async () => {
              try {
                const folder = await chooseFolder({directory:true});
                if (typeof folder === 'string') setWorkspace(folder);
              } catch (cause) { setError(String(cause)); }
            }}>{workspace ? 'Change terminal folder' : 'Choose terminal folder'}</button>}
          {kind === 'agent' && <button disabled={!!busy || !draft.content} onClick={() => void generate('Choose the minimum tools and installed capabilities needed for the current agent instructions. Update the draft selections and explain each choice.')}>Choose tools</button>}
          <button disabled={!!busy} onClick={() => void generate('Explain the current resource, its inputs, outputs and connected capabilities.')}>Explain</button>
          {kind !== 'skill' && <button disabled={!!busy} onClick={() => void generate('Prepare a minimal safe test for the current resource. Include test input and expected output without editing.')}>Prepare test</button>}
          <button disabled={!!busy || !includeLogs || (!logs.length && !testResult)} onClick={() => void generate('Analyze the latest execution against the expected behavior. Propose a targeted draft fix only for confirmed problems. Expected: ' + expected)}>Diagnose</button>
        </div>
        <label><span><input type="checkbox" disabled={!!busy} checked={includeLogs} onChange={event => setIncludeLogs(event.target.checked)}/>
          {kind === 'extension' ? 'Share the latest four run logs and test result with the configured AI model while this editor is open' : 'Include recent logs in chat'}</span></label>
        {kind === 'extension' && <details><summary>Preview diagnostics for the model</summary><pre>{extensionReport}</pre></details>}
        <form className="build-composer" onSubmit={(event) => { event.preventDefault(); void generate(); }}>
          <textarea autoFocus aria-label="Message assistant" dir="auto" rows={3} disabled={Boolean(busy)} value={brief}
            onChange={(event) => setBrief(event.target.value)} placeholder="Describe a change, ask a question or plan a test…"
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault(); void generate();
              }
            }} />
          {busy && busy !== "install" && <button type="button" onClick={() => controller.current?.abort()}>Stop</button>}
          <button type="submit" className="build-primary" disabled={Boolean(busy) || !brief.trim()}>Send</button>
        </form>
      </aside>
      <main className="studio-preview">
        <nav className="build-categories" aria-label="Editor sections">
          <button aria-pressed={section === 'review'} onClick={() => setSection('review')}>Overview</button>
          <button aria-pressed={section === 'test'} onClick={() => setSection('test')}>Tests & logs</button>
          {kind === 'agent' && <button aria-pressed={section === 'tools'} onClick={() => setSection('tools')}>Capabilities</button>}
          <button aria-pressed={section === 'details'} onClick={() => setSection('details')}>Details</button>
          {kind === 'extension' && <button aria-pressed={section === 'commands'} onClick={() => setSection('commands')}>Commands</button>}
          <button aria-pressed={section === 'content'} onClick={() => setSection('content')}>{kind === 'extension' ? 'Code' : 'Instructions'}</button>
        </nav>
        <small>{existing ? 'Saving updates this resource across all systems.' : 'Use the assistant or fill in the details and ' + (kind === 'extension' ? 'code.' : 'instructions.')}</small>
        {previous && <button disabled={Boolean(busy)} onClick={() => { setDraft(previous); setPrevious(undefined); }}>Undo last edit</button>}
        {!existing && section === 'review' && <label>Resource name<input value={name} disabled={!!busy} placeholder="Give your tool a name" onChange={e => setName(e.target.value)}/></label>}
        {kind === 'agent' && section === 'tools' && <>
          {existing?.target.canvasCapabilities && <p>This step uses only capabilities connected on the canvas. Turn off “Only use capabilities attached here” to use saved selections.</p>}
          {groups.map(key => {
            const selected = draft[key] ?? [];
            return <details key={key} open={key === 'tools' || selected.length > 0}>
              <summary>{key} · {selected.length} selected</summary>
              {available[key].map(item => <label className="studio-option" key={item.id}>
                <span><input type="checkbox" disabled={!!busy} checked={selected.includes(item.id)}
                  onChange={event => setDraft({...draft,[key]:event.target.checked ? [...selected,item.id] : selected.filter(id => id !== item.id)})}/>{item.id}</span>
                <small>{item.description}</small>
              </label>)}
              {!available[key].length && <small>None installed</small>}
            </details>;
          })}
        </>}
        {section === 'review' && <>
          <div className="studio-summary"><Icon size={22}/><div><h2 dir="auto">{name || 'Untitled ' + kind}</h2>
            <small>{dirty ? 'Unsaved changes' : existing ? 'Saved version' : 'New draft'} · {draft.content.split('\n').length} lines</small></div></div>
          {kind === 'agent' && <button onClick={() => setSection('tools')}>Capabilities · {groups.flatMap(key => draft[key] ?? []).join(', ') || 'None selected'}</button>}
          <p dir="auto">{draft.description || 'Describe what you need in chat. Your draft will appear here.'}</p>
          {kind === 'extension' && <div className="studio-commands">{draft.commands?.map((c,i) => <button key={i} onClick={() => {setCommand(c.id);setSection('test');}}>
            <span>{c.title || c.id}<small>{c.workflowInputs?.join(' · ') || c.id}</small></span><Play size={14}/></button>)}</div>}
          {dirty && <>
            <h2>Changes since last save</h2>
            {diff.fields.map(field => <details key={field}><summary>{field}</summary>
              <pre className="removed">{JSON.stringify(base[field],null,2)}</pre><pre>{JSON.stringify(draft[field],null,2)}</pre>
            </details>)}
            {!!(diff.removed.length || diff.added.length) && <details open><summary>Changed region from line {diff.line}</summary>
              {!!diff.removed.length && <pre className="removed">{diff.removed.join('\n')}</pre>}
              {!!diff.added.length && <pre>{diff.added.join('\n')}</pre>}
            </details>}
          </>}
          {!dirty && draft.content && <details><summary>Current {kind === 'extension' ? 'source' : 'instructions'}</summary><pre>{draft.content}</pre></details>}
        </>}
        {section === 'test' && <>
          {kind !== 'skill' && <>
            <h2>Test saved version</h2>
            {kind === 'extension' && <label>Command<select disabled={!!busy} value={action?.id ?? ''} onChange={e => setCommand(e.target.value)}>
              {draft.commands?.map((c,i) => <option key={i} value={c.id}>{c.title}</option>)}</select></label>}
            <label>{kind === 'extension' ? 'JSON input' : 'Message'}<textarea rows={4} dir="auto" disabled={!!busy} value={input} onChange={e => setInput(e.target.value)} placeholder={kind === 'extension' ? '{}' : 'Enter a test task'}/></label>
            {expected && <p dir="auto">{expected}</p>}
            <small>{!saved ? 'Save the draft first. ' : ''}Runs this step directly with real permissions and connected capabilities. It may change files, contact services or use credits.</small>
            <div className="studio-actions"><button className="build-primary" disabled={!saved || !!busy || (kind === 'agent' ? !input.trim() : !action)} onClick={() => void test()}><Play size={14}/>Run saved {kind}</button>
              <button disabled={!includeLogs || !saved || !!busy || (kind === 'agent' ? !input.trim() : !action)} onClick={() => void test(true)}><Sparkles size={14}/>Run & review with AI</button>
            </div>
            {testResult && <><h2>Last test result</h2><OutputView text={testResult}/></>}
          </>}
          <h2>Run logs · {logs.length}</h2>
          {!logs.length && <small>{kind === 'skill' ? 'Skills are instructions. Test them through an attached agent.' : 'No recorded executions for this resource.'}</small>}
          {logs.map((log,i) => <details key={log.date+i}><summary>{log.status} · {log.system} · {log.command} {new Date(log.date).toLocaleString()}</summary>
            {log.input !== undefined && <><h3>Input</h3><OutputView text={log.input}/></>}
            {log.error && <p role="alert">{log.error}</p>}
            {log.output !== undefined && <><h3>Output</h3><OutputView text={log.output}/></>}
            {log.tools?.map(tool => <details key={tool.id}><summary>{tool.name} · {tool.status}</summary><OutputView text={tool.output ?? ''}/></details>)}
          </details>)}
        </>}
        {section === 'details' && <>
        <label>Name<input value={name} disabled={Boolean(busy) || Boolean(existing)} onChange={(event) => setName(event.target.value)} /></label>
        <label>Description<input value={draft.description} disabled={Boolean(busy)} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
        {kind === 'agent' && <>
          <label>Model<input list="studio-models" value={draft.model ?? ''} disabled={!!busy} placeholder="Use default model" onChange={event => setDraft({...draft,model:event.target.value,reasoningEffort:null})}/></label>
          <datalist id="studio-models">{models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</datalist>
          <AgentThinking models={models} model={draft.model} value={draft.reasoningEffort} disabled={!!busy} onChange={reasoningEffort => setDraft({...draft,reasoningEffort})}/>
        </>}
        </>}
        {section === 'commands' && <CommandEditor busy={Boolean(busy)} commands={draft.commands ?? []} onChange={(commands) => setDraft({ ...draft, commands })} />}
        {section === 'content' && <>
        <label>{kind === 'agent' ? 'System instructions' : kind === 'skill' ? 'Skill instructions' : existing ? 'Entry code' : 'JavaScript handlers'}
          <textarea className={kind === 'extension' ? 'build-code' : ''} value={draft.content} rows={19} disabled={Boolean(busy)}
            placeholder={kind === 'extension' ? 'const handlers = { transform: async (input) => input };' : undefined}
            onChange={(event) => setDraft({ ...draft, content: event.target.value })} /></label>

        </>}
      </main>
    </div>
  </section>;
}
