import { ServerRuns } from '../runtime/desktop/ServerRuns';
import {TriggerEditor} from '../triggers/Triggers';
import {fresh,type Rule as TriggerRule} from '../triggers/types';
import {rules} from '../triggers/store';
import { initialDecision } from './decision';
import { SystemsHome } from './SystemsHome';
import { createSchedule } from '../schedule/storage';
import type { ScheduleRecurrence } from '../schedule/types';
import { useEffect, useRef, useState } from 'react';
import { OutputView, RunSteps } from './OutputView';
import { History, PanelLeft, ArrowLeft, X, Maximize2, Minimize2, GripVertical } from 'lucide-react';
import { GitBranch, Play, Plus, Search, Sparkles, Square, Trash2 } from 'lucide-react';
import { confirm } from '@tauri-apps/plugin-dialog';
import { BaseDirectory, readDir, readTextFile, writeTextFile, remove } from '@tauri-apps/plugin-fs';
import { dirname } from '@tauri-apps/api/path';
import { dataCommands } from '../runtime/core/data-tools';
import { AGENT_TOOL_CATALOG } from '../chat/agent/agent-tool-catalog';
import { listGatewayModels, type GatewayModel } from '../services/ai/model-catalog';
import { createResource, loadCatalog, readExtensionCode, saveExtensionEdits, type ResourceDraft } from './resources';
import { uninstallExtension } from "../extensions/services/extension-installer";
import { saveEditedAgent, deleteAgentDefinition } from '../chat/agent/agent-storage';
import { acceptsEdge, executeSystem, nodeFor, type Catalog, type Edge, type Kind, type Node, type System } from './system';
import { BUILD_SYSTEMS_CHANGED, loadSystems, storeSystems, validateGraph } from './storage';
import { BuildAssistant } from './BuildAssistant';
import { ArchitectureMenu } from './ArchitectureMenu';
import { BUILD_RUNS_CHANGED, readBuildRuns } from './run-history';
import { BuildCanvas, resourceKinds } from './BuildCanvas';
import { ResourceEditor } from './ResourceEditor';
import { ResourceWorkshop, type WorkshopKind } from './ResourceWorkshop';
import './build.css';

const emptyCatalog: Catalog = { agents: [], extensions: [], skills: [], servers: [] };
const categories: Kind[] = ['condition', 'decision', 'system', 'agent', 'extension', 'skill', 'tool', 'mcp', 'input'];
const categoryLabels = { condition: 'Condition', decision: 'Decision', system: 'Systems', agent: 'Agents', extension: 'Extensions', skill: 'Skills', tool: 'Tools', mcp: 'MCP', input: 'Inputs' };
type Resource = { kind: Kind; ref: string; title: string; description?: string; command?: string; commandTitle?: string };
type RunStatus = Record<string, { state: string; value?: unknown }>;
const resourceKey = ({ kind, ref, command }: Resource) => JSON.stringify([kind, ref, command]);

export function BuildPage({onOpenServer}: {onOpenServer:()=>void}) {
  const [trigger,setTrigger]=useState<TriggerRule>();
  async function configureInput(target:Node){
    if(!system)return;
    const existing=(await rules()).find(r=>r.node===target.id&&r.target===system.id);
    setTrigger(existing??{...fresh(),name:system.name+' trigger',mode:'shadow',action:'system',target:system.id,node:target.id});
  }
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [systems, setSystems] = useState<System[]>([]);
  const [scheduleTarget, setScheduleTarget] = useState<System>();
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [scheduleNotice, setScheduleNotice] = useState('');
  const [selected, setSelected] = useState('');
  const [catalog, setCatalog] = useState(emptyCatalog);
  const [models, setModels] = useState<GatewayModel[]>([]);
  const [category, setCategory] = useState<Kind | 'all'>('all');
  const [library, setLibrary] = useState(true);
  const [showServer, setShowServer] = useState(false);
  const [showRuns, setShowRuns] = useState(false);
  const [wide, setWide] = useState(false);
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState('');
  const [nodeId, setNodeId] = useState('');
  const [error, setError] = useState('');
  const [runInput, setRunInput] = useState('');
  const [running, setRunning] = useState(false);
  const [history, setHistory] = useState<RunStatus>({});
  const [result, setResult] = useState<{ value: unknown }>();
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number; title: string }>();
  const [workshop, setWorkshop] = useState<WorkshopKind>();
  const [revision, setRevision] = useState<{ target: Node; name: string; draft: ResourceDraft; save: (draft: ResourceDraft) => Promise<void> }>();
  const [openingEditor, setOpeningEditor] = useState(false);
  const [tab, setTab] = useState<'wiring' | 'resource' | 'output'>('wiring');
  const controller = useRef<AbortController | undefined>(undefined);
  const system = systems.find(({ id }) => id === selected);
  const node = system?.nodes.find(({ id }) => id === nodeId);
  const [runs, setRuns] = useState(() => readBuildRuns());
  const [runId, setRunId] = useState('');
  useEffect(() => {
    const refresh = () => setRuns(readBuildRuns());
    window.addEventListener(BUILD_RUNS_CHANGED, refresh);
    window.addEventListener('storage', refresh);
    refresh();
    return () => {
      window.removeEventListener(BUILD_RUNS_CHANGED, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);
  const systemRuns = runs.filter(({ graph }) => graph.id === selected);
  const recordedRun = systemRuns.find(({ id }) => id === runId) ?? systemRuns[0];
  const recordedStep = node ? recordedRun?.steps[node.id] : undefined;
  const resources: Resource[] = [
    ...systems.filter(({ id }) => id !== selected).map(({ id, name }) => ({ kind: 'system' as const, ref: id, title: name })),
    { kind: 'condition', ref: 'rule', title: 'Condition', description: 'If / else · split data across paths' },
    { kind: 'decision', ref: 'decision', title: 'Decision', description: 'AI · Choice, Score or Noul' },
    { kind: 'input', ref: 'trigger', title: 'Trigger', description: 'Start on a chat, file or extension event' },
    { kind: 'input', ref: '', title: 'Workflow input', description: 'Starting value for a run' },
    ...catalog.agents.map((agent) => ({ kind: 'agent' as const, ref: agent.agentName, title: agent.agentName, description: agent.description })),
    ...catalog.skills.map((skill) => ({ kind: 'skill' as const, ref: skill.name, title: skill.name, description: skill.description })),
    ...catalog.extensions.flatMap(({ manifest }) => (manifest.commands?.length ? manifest.commands : [null]).map((command) =>
      ({ kind: 'extension' as const, ref: manifest.id, title: manifest.name, description: command?.description ?? manifest.description, command: command?.id, commandTitle: command?.title }))),
    {kind:'tool',ref:'model',title:'Text model',description:'Generate text with a specifically configured model'},
    ...dataCommands.map(command => ({ kind: 'tool' as const, ref: 'data', title: 'Data · '+command, command, description: 'Portable data operation' })),
    ...AGENT_TOOL_CATALOG.map((tool) => ({ kind: 'tool' as const, ref: tool.name, title: tool.name, description: tool.description })),
    ...catalog.servers.filter(({ config }) => config.enabled).map(({ config }) => ({ kind: 'mcp' as const, ref: config.id, title: config.name, description: config.description })),
  ];
  const filtered = resources.filter((entry) => (category === 'all' || entry.kind === category) &&
    [entry.title, entry.commandTitle, entry.command, categoryLabels[entry.kind], entry.description].some((value) => value?.toLowerCase().includes(filter.trim().toLowerCase())));

  useEffect(() => {
    const refresh = () => {
      try {
        const next = loadSystems();
        setSystems(next);
        setSelected((id) => next.some((item) => item.id === id) ? id : '');
      } catch (cause) { setError(String(cause)); }
      void loadCatalog().then(setCatalog).catch((cause) => setError(String(cause)));
    };
    refresh();
    void listGatewayModels().then(setModels).catch(() => undefined);
    window.addEventListener(BUILD_SYSTEMS_CHANGED, refresh);
    return () => { window.removeEventListener(BUILD_SYSTEMS_CHANGED, refresh); controller.current?.abort(); };
  }, []);

  function commit(change: (items: System[]) => System[]): System[] | undefined {
    try {
      const next = change(loadSystems());
      storeSystems(next);
      setSystems(next);
      return next;
    } catch (cause) { setError(`Could not save systems. ${String(cause)}`); }
  }
  function update(change: (item: System) => System) {
    return commit((current) => current.map((item) => item.id === selected ? change(item) : item));
  }
  function updateNode(id: string, patch: Partial<Node>) {
    update((item) => ({ ...item, nodes: item.nodes.map((entry) => entry.id === id ? { ...entry, ...patch } : entry) }));
  }
  function add(entry: Resource, position?: { x: number; y: number }) {
    if (!system) return;
    const created = { ...nodeFor(entry.kind, entry.ref, entry.title, system.nodes.length, entry.command), ...position };
    if (created.kind === 'condition') created.rule = { op: 'truthy' };
    if (created.kind === 'decision') created.decision = initialDecision();
    if (!position) {
      const anchor = node ?? system.nodes[system.nodes.length - 1];
      if (anchor) { created.x = anchor.x + 290; created.y = anchor.y; }
      while (system.nodes.some(other => Math.abs(other.x - created.x) < 250 && Math.abs(other.y - created.y) < 300)) created.y += 316;
    }
    if (update((item) => ({ ...item, nodes: [...item.nodes, created] }))) {
      if (!position) { setNodeId(created.id); setShowRuns(false); }
      setTab('wiring');
      if(created.kind==='input'&&created.ref==='trigger')void configureInput(created);
      return created;
    }
  }
  function select(id: string) {
    setShowRuns(false); setWide(false);
    setRunId('');
    setSelected(id); setNodeId(''); setHistory({}); setResult(undefined); setError(''); setRunInput('');
  }
  function create(name: string) {
    if (!name) return;
    const graph: System = { id: crypto.randomUUID(), name, projectPath: '', nodes: [], edges: [] };
    if (commit((current) => [...current, graph])) { select(graph.id); }
  }
  function changeLink(edge: Edge, replacement?: Edge) {
    const index = system?.edges.indexOf(edge);
    if (index == null || index < 0 || running) return;
    update(item => {
      if (!item.edges[index] || !sameEdge(item.edges[index], edge)) throw new Error('Connection changed. Select it again.');
      const edges = [...item.edges];
      edges.splice(index, 1, ...(replacement ? [replacement] : []));
      const graph = { ...item, edges };
      validateGraph(graph);
      return graph;
    });
  }
  function connect(edge: Edge) {
    if (running) return;
    const next = update((item) => {
      if (item.edges.some((existing) => sameEdge(existing, edge))) return item;
      const from = item.nodes.find(({ id }) => id === edge.from);
      const to = item.nodes.find(({ id }) => id === edge.to);
      if (!from || !to || !acceptsEdge(from, to, edge.kind)) return item;
      const graph = { ...item, edges: [...item.edges, edge] };
      validateGraph(graph);
      return graph;
    });
    if (next) setError('');
  }
  async function run(target = system, input = runInput) {
    if (!target || controller.current) return;
    const current = new AbortController();
    controller.current = current;
    setRunId('');
    setNodeId(''); setShowRuns(true);
    setRunning(true); setHistory({}); setResult(undefined); setError('');
    try {
      const independent = { ...target, projectPath: '' };
      validateGraph(independent);
      const value = await executeSystem(independent, await loadCatalog(), input, current.signal, (id, state, output) =>
        setHistory((previous) => ({ ...previous, [id]: { state, value: output } })));
      setResult({ value });
    } catch (cause) { setError(current.signal.aborted ? 'Run stopped. External actions already started may still be running.' : String(cause)); }
    finally { controller.current = undefined; setRunning(false); }
  }

  async function deleteSystem(target: System) {
    if (!await confirm(`Delete “${target.name}”? Any schedules for this system will no longer be able to run it.`, { kind: 'warning' })) return;
    const next = commit((current) => current.filter(({ id }) => id !== target.id));
    if (next && selected === target.id) select('');
  }

  function removeNode(target: Node) {
    if (update((item) => ({
      ...item,
      nodes: item.nodes.filter(({ id }) => id !== target.id),
      edges: item.edges.filter(({ from, to }) => from !== target.id && to !== target.id),
    })) && nodeId === target.id) setNodeId('');
  }

  async function deleteResource(entry: Resource) {
    const affected = loadSystems().filter(({ nodes }) => nodes.some(({ kind, ref }) => kind === entry.kind && ref === entry.ref));
    const details = affected.length ? '\n\nRemove its cards from these systems first: ' + affected.map(({ name }) => name).join(', ') : '';
    if (details) { setError(details.trim()); return; }
    if (!await confirm(`Delete “${entry.title}” from Mocu?`, { kind: 'warning' })) return;
    try {
      if (entry.kind === 'agent') {
        const agent = catalog.agents.find(({ agentName }) => agentName === entry.ref);
        if (agent) await deleteAgentDefinition(agent);
      } else if (entry.kind === 'extension') {
        await uninstallExtension(entry.ref);
      } else if (entry.kind === 'skill') {
        const skill = catalog.skills.find(({ name }) => name === entry.ref);
        if (skill) {
          const options = { baseDir: BaseDirectory.AppData };
          const folder = await dirname(skill.path);
          await remove(skill.path, options);
          if (!(await readDir(folder, options)).length) await remove(folder, options);
        }
      }
      window.dispatchEvent(new Event(BUILD_SYSTEMS_CHANGED));
      setError('');
    } catch (cause) { setError(String(cause)); }
  }

  async function revise(target: Node, source = catalog, refresh = false) {
    if(target.kind==='input'&&target.ref==='trigger')return configureInput(target);
    if (target.kind !== 'agent' && target.kind !== 'extension' && target.kind !== 'skill') return;
    setOpeningEditor(true); setError('');
    try {
      if (target.kind === 'agent') {
        const agent = source.agents.find(({ agentName }) => agentName === target.ref);
        if (!agent) throw new Error('Agent unavailable.');
        setRevision({ target, name: agent.agentName, draft: { tools: agent.toolSelectionConfigured ? agent.tools : AGENT_TOOL_CATALOG.map(t => t.name), extensions:agent.extensions, agents:agent.agents, skills:agent.skills, description: agent.description, content: agent.mainInstruction, reasoningEffort:agent.reasoningEffort, model: agent.llm ?? undefined },
          save: (next) => saveEditedAgent(agent, { ...agent, tools:next.tools ?? agent.tools, extensions:next.extensions ?? agent.extensions, agents:next.agents ?? agent.agents, skills:next.skills ?? agent.skills, toolSelectionConfigured:true, description: next.description, mainInstruction: next.content, reasoningEffort:next.reasoningEffort, llm: next.model || null }) });
      } else if (target.kind === 'extension') {
        const extension = source.extensions.find(({ manifest }) => manifest.id === target.ref);
        if (!extension) throw new Error('Extension unavailable.');
        setRevision({ target, name: extension.manifest.name,
          draft: { description: extension.manifest.description, content: await readExtensionCode(extension), commands: extension.manifest.commands },
          save: (next) => saveExtensionEdits(extension, JSON.stringify({
            ...extension.manifest, description: next.description, commands: next.commands,
          }), next.content) });
      } else {
        const skill = source.skills.find(({ name }) => name === target.ref);
        if (!skill) throw new Error('Skill unavailable.');
        const options = { baseDir: BaseDirectory.AppData };
        setRevision({ target, name: skill.name, draft: { description: skill.description, content: await readTextFile(skill.path, options) },
          save: (next) => writeTextFile(skill.path, next.content, options) });
      }
      setWorkshop(target.kind);
    } catch (cause) {
      if (refresh) throw cause;
      setError(String(cause));
    } finally { setOpeningEditor(false); }
  }

  return <section className={ghost ? 'build-page is-dragging' : 'build-page'}>
    {trigger&&<TriggerEditor initial={trigger} close={saved=>{setTrigger(undefined);if(saved?.node)updateNode(saved.node,{title:saved.name})}}/>}
    {ghost && <div className="build-ghost" style={{ left: ghost.x + 12, top: ghost.y + 12 }}>{ghost.title}</div>}
    <header className="build-heading"><GitBranch size={25} /><div><h1>Build</h1></div>
      {system && !workshop && <div className="build-breadcrumb">
        <button disabled={running} onClick={() => select('')}><ArrowLeft size={15}/>My systems</button>
        <span>/</span>
            <input aria-label="System name" disabled={running} value={system.name} onChange={(event) => update((item) => ({ ...item, name: event.target.value }))} />
        <small>{system.nodes.length} steps · {system.edges.length} links</small>
      </div>}
      {!workshop && <div className="build-authoring-actions">
        <ArchitectureMenu system={system} onError={setError}/>
        <button className="build-assistant-launch" aria-expanded={assistantOpen} onClick={() => setAssistantOpen((value) => !value)}><Sparkles size={16} /> Build with AI</button>
      </div>}
    </header>
    <BuildAssistant open={!workshop && assistantOpen} selected={system} onClose={() => setAssistantOpen(false)} onOpenSystem={(id, options) => {
      if (!loadSystems().some((item) => item.id === id)) { setError('This workflow is no longer available.'); setAssistantOpen(false); return; }
      select(id);
      if (options?.runId) { setRunId(options.runId); setShowRuns(true); }
      if (!options?.keepAssistant) setAssistantOpen(false);
    }} />
    {error && <div role="alert" className="build-error">{error}<button onClick={() => setError('')} aria-label="Dismiss error">×</button></div>}
    {scheduleNotice && <p role="status">{scheduleNotice}</p>}
    {scheduleTarget && <form className="build-schedule" onSubmit={async (event) => {
      event.preventDefault();
      if (scheduleSaving) return;
      const fields = new FormData(event.currentTarget);
      const time = String(fields.get('time'));
      if (new Date(time).getTime() <= Date.now()) { setError('Choose a future time.'); return; }
      setScheduleSaving(true); setError('');
      try {
        await createSchedule({ kind: 'system', systemId: scheduleTarget.id, title: scheduleTarget.name, time,
          recurrence: String(fields.get('recurrence')) as ScheduleRecurrence, agentInput: String(fields.get('input')) });
        setScheduleNotice(`Scheduled ${scheduleTarget.name}. View or edit it in Schedule.`);
        setScheduleTarget(undefined);
      } catch (cause) { setError(String(cause)); }
      finally { setScheduleSaving(false); }
    }}>
      <strong>Schedule {scheduleTarget.name}</strong>
      <label>First run<input name="time" type="datetime-local" required /></label>
      <label>Repeat<select name="recurrence"><option value="none">Once</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>
      <label>Workflow input<input name="input" placeholder="Optional" /></label>
      <button className="build-primary" disabled={scheduleSaving}>Save schedule</button>
      <button type="button" disabled={scheduleSaving} onClick={() => setScheduleTarget(undefined)}>Cancel</button>
    </form>}
    {!system && <SystemsHome systems={systems} runs={runs} create={create} open={select} remove={deleteSystem}
      schedule={item => { setScheduleNotice(''); setScheduleTarget(item); }}
      run={item => { select(item.id); void run(item, ''); }}/>}
    {system && (workshop ? <ResourceWorkshop models={models} system={system} catalog={catalog} runs={runs} kind={workshop} existing={revision} onClose={() => { setWorkshop(undefined); setRevision(undefined); }} onRefresh={async () => {
      if (!revision) return;
      const source = await loadCatalog();
      await revise(revision.target, source, true);
      setCatalog(source);
    }} onInstall={async (name, draft) => {
      if (revision) {
        await revision.save(draft);
        setCatalog(await loadCatalog());
        setRevision({ ...revision, draft });
        return revision.target.ref;
      }
      const ref = await createResource(workshop, name, draft);
      const source = await loadCatalog();
      setCatalog(source);
      const target = add({ kind: workshop, ref, title: name, command: draft.commands?.[0]?.id });
      if (target) await revise(target, source);
      setCategory(workshop); setFilter('');
      return ref;
    }} /> : <div className={['build-columns', !node && !showRuns && 'no-inspector', !library && 'no-library', wide && 'wide-panel'].filter(Boolean).join(' ')}>
      <aside className="build-panel build-library">
        <div className="build-row">
          <select aria-label="Switch system" value={selected} disabled={running} onChange={event => select(event.target.value)}>
            {systems.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </div>
        <div className="build-row"><h2>Library</h2>
          <button className="build-create-resource" aria-expanded={creating} disabled={running} onClick={() => setCreating(!creating)}><Plus size={14}/>Create</button>
        </div>
        {creating && <div className="build-create-menu">{(['agent','extension','skill'] as const).map(kind => {
          const {icon: Icon, label} = resourceKinds[kind];
          return <button key={kind} disabled={running} onClick={() => {setCreating(false); setWorkshop(kind);}}><Icon size={16}/>New {label.toLowerCase()}<Sparkles size={13}/></button>;
        })}</div>}
        <label className="build-search"><Search size={16}/><input type="search" aria-label="Search library" placeholder="Search by name or action" value={filter} onChange={event => setFilter(event.target.value)}/></label>
        <div className="build-categories" aria-label="Resource categories">
          <button aria-pressed={category === 'all'} onClick={() => setCategory('all')}>All</button>
          {categories.map(kind => <button key={kind} aria-pressed={category === kind} onClick={() => setCategory(kind)}>{categoryLabels[kind]}</button>)}
        </div>
        <small>{filtered.length} available · Click to add or drag</small>
          <div className="build-resources" key={category}>{filtered.map((entry) => {
            const Icon = resourceKinds[entry.kind].icon;
            return <div className="build-resource-row" data-kind={entry.kind} key={resourceKey(entry)}><button disabled={running} draggable={false}
              onPointerDown={(event) => {
                if (event.button !== 0 || !event.isPrimary) return;
                drag.current = { x: event.clientX, y: event.clientY, moved: false };
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                const start = drag.current;
                if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
                if (!start.moved && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) return;
                start.moved = true;
                setGhost({ x: event.clientX, y: event.clientY, title: entry.title });
              }}
              onPointerUp={(event) => {
                setGhost(undefined);
                if (!drag.current?.moved) return;
                const canvas = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.build-scroll')?.querySelector<HTMLElement>('.build-canvas');
                if (!canvas) return;
                const bounds = canvas.getBoundingClientRect();
                const zoom = Number(canvas.dataset.zoom) || 1;
                add(entry, { x: (event.clientX - bounds.left) / zoom - 112, y: (event.clientY - bounds.top) / zoom - 47 });
              }}
              onLostPointerCapture={() => setGhost(undefined)}
              onClick={(event) => { if (!event.detail || !drag.current?.moved) add(entry); }} title={[entry.title, entry.commandTitle, entry.description].filter(Boolean).join(' — ')}>
              <GripVertical size={13}/><Icon size={17} /><span><strong dir="auto">{entry.commandTitle || entry.title}</strong><small>{entry.commandTitle ? entry.title : resourceKinds[entry.kind].label}</small>{entry.description && <small dir="auto">{entry.description}</small>}</span><Plus size={14} />
            </button>
              {['agent', 'extension', 'skill'].includes(entry.kind) && <button className="build-delete" disabled={running} title="Delete from Mocu" aria-label={`Delete ${entry.title} from Mocu`} onClick={() => void deleteResource(entry)}><Trash2 size={14} /></button>}
            </div>;
          })}{!filtered.length && <small>No matching resources.</small>}</div>

      </aside>

      {system ? <>
        <div className="build-center">
          <div className="build-toolbar">
            <button className="build-toggle-library" title="Toggle library" aria-label="Toggle library" aria-expanded={library} onClick={event => {
              const workspace = event.currentTarget.closest('.build-columns');
              if ((workspace?.clientWidth ?? Infinity) <= 1000 && (node || showRuns)) {
                setNodeId(''); setShowRuns(false); setWide(false); setLibrary(true);
              } else setLibrary(!library);
            }}><PanelLeft size={16}/>Library</button>
            <button aria-pressed={showRuns && !node} onClick={() => {setNodeId(''); setShowRuns(Boolean(node) || !showRuns);}}><History size={15}/>Runs</button>
            <button aria-expanded={showServer} onClick={() => setShowServer(value => !value)}>Server</button>
            <button disabled={running} onClick={() => { setScheduleNotice(''); setScheduleTarget(system); }}>Schedule</button>

            <button disabled={running} className="build-delete" aria-label="Delete system" onClick={() => void deleteSystem(system)}><Trash2 size={16} /></button>
            {running ? <button onClick={() => controller.current?.abort()}><Square size={15} /> Stop</button>
              : <button className="build-primary" onClick={() => void run()}><Play size={15} /> Run</button>}
          </div>
          {system.nodes.some(({ kind }) => kind === 'input') && <input className="build-run-input" aria-label="Workflow input" value={runInput} onChange={(event) => setRunInput(event.target.value)} placeholder="Optional run input" />}
          {showServer && <ServerRuns system={system} input={runInput} onOpenServer={onOpenServer}/>}
          <div className="build-wire-legend"><span>Data</span><span>As tool</span><span title="Runs the caller twice, using the returned result on the second run">Call ↩ Return</span>
            <button disabled={running} onClick={() => add(resources.find(r => r.kind === 'condition')!)}><GitBranch size={13}/> If / else</button>
            <button disabled={running} onClick={() => add(resources.find(r => r.kind === 'decision')!)}><Sparkles size={13}/> Decision</button>
            <small>Click a connected label to map data or unlink</small></div>
          <BuildCanvas onArrange={nodes => update(item => ({ ...item, nodes }))} catalog={catalog} onChange={updateNode} onLink={changeLink} key={system.id} system={system} selected={nodeId} status={history} recordedOutputs={recordedRun?.steps} busy={running} onSelect={(id) => { setShowRuns(false); setNodeId(id); setTab('wiring'); }} onMove={updateNode} onConnect={connect} onEdit={revise} onRemove={removeNode} />
        </div>
        <aside className="build-panel build-inspector">
          <div className="build-row build-panel-title">
            <h2 dir="auto">{node?.title ?? 'Run history'}</h2>
            <button aria-label="Expand or restore panel" onClick={() => setWide(!wide)}>{wide ? <Minimize2 size={15}/> : <Maximize2 size={15}/>}</button>
            <button onClick={() => { setNodeId(''); setShowRuns(false); setWide(false); }} aria-label="Close inspector"><X size={16}/></button>
          </div>
          {!node && !recordedRun && !result && <p>{running ? 'Starting…' : 'Run this system to see results here.'}</p>}
          {recordedRun && (!node || tab === 'output') && <>
            <label>Execution<select value={recordedRun.id} onChange={(event) => {
              setRunId(event.target.value);
              if (node) setTab('output');
            }}>
              {systemRuns.map(({ id, startedAt, status }) => <option key={id} value={id}>{new Date(startedAt).toLocaleString()} · {status}</option>)}
            </select></label>
            {recordedRun.error && <p role="status">{recordedRun.error}</p>}
          </>}
          {!node && <>
            {recordedRun && <RunSteps run={recordedRun}/>}
            {(recordedRun?.output !== undefined || (!recordedRun && result)) && <>
              <h2>System output</h2>
              <OutputView text={recordedRun?.output ?? (typeof result?.value === 'string' ? result.value : JSON.stringify(result?.value) ?? '')}/>
            </>}
          </>}
          {node ? <>
            <h2>{resourceKinds[node.kind].label}</h2>
            {node.kind === 'system' && <button disabled={running || !systems.some(({ id }) => id === node.ref)} onClick={() => select(node.ref)}>Open referenced system</button>}
            {['agent', 'extension', 'skill'].includes(node.kind) && <button disabled={running || openingEditor} onClick={() => void revise(node)}>Edit in chat</button>}
            <div className="build-categories">
              <button aria-pressed={tab === 'wiring'} onClick={() => setTab('wiring')}>Inputs & links</button>
              {!['condition','decision','tool','input','system'].includes(node.kind) && <button aria-pressed={tab === 'resource'} onClick={() => setTab('resource')}>Settings</button>}
              <button aria-pressed={tab === 'output'} onClick={() => setTab('output')}>Output</button>
            </div>
            {tab === 'wiring' && <NodeInputs key={node.id} node={node} system={system} busy={running} suggested={
              node.kind === 'extension' ? catalog.extensions.find(({ manifest }) => manifest.id === node.ref)?.manifest.commands?.find(({ id }) => id === node.command)?.workflowInputs : undefined
            } onChange={(patch) => updateNode(node.id, patch)} onEdge={changeLink} />}
            {!['condition','decision','tool','input','system'].includes(node.kind) && <div hidden={tab !== 'resource'}><ResourceEditor key={node.id} node={node} catalog={catalog} models={models} busy={running} onChange={(patch) => updateNode(node.id, patch)} onUpdated={async () => setCatalog(await loadCatalog())} onError={setError} /></div>}
            {tab === 'output' && (recordedStep ? <>
              <p>{recordedStep.status}{recordedStep.branch && ' · ' + (recordedStep.branchLabel ?? recordedStep.branch)}</p>
              {recordedStep.decision && <details><summary>Decision result</summary><OutputView text={recordedStep.decision}/></details>}
              {recordedStep.beforeCall && <details><summary>Sent to calls</summary><OutputView text={recordedStep.beforeCall}/></details>}
              {recordedStep.returned && <details><summary>Returned to caller</summary><OutputView text={recordedStep.returned}/></details>}
              {recordedStep.input !== undefined && <details><summary>Resolved input</summary><OutputView text={recordedStep.input}/></details>}
              {recordedStep.error && <pre role="alert">{recordedStep.error}</pre>}
              {recordedStep.output !== undefined && <OutputView text={recordedStep.output}/>}
              {recordedStep.tools?.map((tool) => <details key={tool.id}>
                <summary>{tool.name} · {tool.status}</summary><OutputView text={tool.output ?? 'No output recorded.'}/>
              </details>)}
            </> : history[node.id]?.value !== undefined
              ? <pre>{typeof history[node.id].value === 'string' ? String(history[node.id].value) : JSON.stringify(history[node.id].value, null, 2)}</pre>
              : <p>Run the system to see this step’s output.</p>)}
            <button className="build-delete" disabled={running} onClick={() => removeNode(node)}><Trash2 size={14} /> Remove from canvas</button>
          </> : null}
        </aside>
      </> : <div className="build-empty"><GitBranch size={32} /><h2>Create a system</h2><p>Add your steps and connect them on the canvas.</p></div>}
    </div>)}
  </section>;
}

function sameEdge(a: Edge, b: Edge) {
  return a.from === b.from && a.to === b.to && a.kind === b.kind && a.branch === b.branch && a.field === b.field && a.outputPath === b.outputPath && a.route === b.route && a.returnPath === b.returnPath && a.returnField === b.returnField;
}

function NodeInputs({ node, system, busy, suggested, onChange, onEdge }: {
  node: Node; system: System; busy: boolean; suggested?: string[]; onChange: (patch: Partial<Node>) => void;
  onEdge: (edge: Edge, replacement?: Edge) => void;
}) {
  const [field, setField] = useState('');
  const fields = Object.entries(node.inputFields ?? {});
  const data = ['agent', 'extension', 'mcp', 'system', 'tool', 'condition', 'decision'].includes(node.kind);
  return <>
    <label>Canvas label<input disabled={busy} value={node.title} onChange={(event) => onChange({ title: event.target.value })} /></label>
    {node.kind === 'agent' && <label><span><input type="checkbox" disabled={busy} checked={Boolean(node.canvasCapabilities)} onChange={(event) => onChange({ canvasCapabilities: event.target.checked })} /> Only use capabilities attached here</span></label>}
    <h3>Connections</h3>
    <datalist id="build-input-fields">{Array.isArray(suggested) && suggested.map((name) => <option key={name} value={name} />)}</datalist>
    {system.edges.filter((edge) => edge.from === node.id || edge.to === node.id).map((edge) =>
      <div className="build-link" key={JSON.stringify(edge)}>
        <div><small>{edge.kind === 'call' ? 'Call & return' : edge.kind === 'flow' ? edge.branch || 'Data' : 'Capability'}</small><strong>{system.nodes.find(({ id }) => id === edge.from)?.title} → {system.nodes.find(({ id }) => id === edge.to)?.title}</strong></div>
        {edge.to === node.id && edge.kind === 'flow' && <>
          <label><span><input type="checkbox" disabled={busy} checked={Boolean(edge.orderOnly)} onChange={(event) => onEdge(edge, { ...edge, orderOnly: event.target.checked })} /> Wait for this step only</span></label>
          {!edge.orderOnly && <>
          <label>Input field<input list="build-input-fields" disabled={busy} defaultValue={edge.field ?? ''} maxLength={100} placeholder="Unnamed input" onBlur={(event) => onEdge(edge, { ...edge, field: event.target.value.trim() || undefined })} /></label>
          <label>From output field<input disabled={busy} defaultValue={edge.outputPath ?? ''} maxLength={160} placeholder="Entire output" onBlur={(event) => onEdge(edge, { ...edge, outputPath: event.target.value.trim() || undefined })} /></label>
          </>}
        </>}
        <button disabled={busy} onClick={() => onEdge(edge)}>Disconnect</button>
      </div>)}
    {data && <>
      <h3>Fixed input values</h3>
      {fields.map(([name, value]) => <div className="build-link" key={name}>
        <label>{name}<input value={value} disabled={busy} onChange={(event) => onChange({ inputFields: { ...node.inputFields, [name]: event.target.value } })} /></label>
        <button disabled={busy} onClick={() => onChange({ inputFields: Object.fromEntries(fields.filter(([key]) => key !== name)) })}>Remove</button>
      </div>)}
      <form className="build-row" onSubmit={(event) => {
        event.preventDefault();
        const key = field.trim();
        if (key && !Object.prototype.hasOwnProperty.call(node.inputFields ?? {}, key)) onChange({ inputFields: { ...node.inputFields, [key]: '' } });
        setField('');
      }}>
        <input list="build-input-fields" aria-label="Input field name" disabled={busy} placeholder="Field name" value={field} onChange={(event) => setField(event.target.value)} />
        <button disabled={busy || !field.trim()} aria-label="Add input field"><Plus size={14} /></button>
      </form>
    </>}
    {(['input', 'agent', 'extension', 'mcp', 'system', 'tool'] as Kind[]).includes(node.kind) && <details><summary>Input template</summary>
      <textarea aria-label="Input template" rows={4} disabled={busy} value={node.input ?? ''} placeholder="Use {{input}} for the mapped value" onChange={(event) => onChange({ input: event.target.value })} />
    </details>}
  </>;
}
