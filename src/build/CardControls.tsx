import { initialDecision, outputs, type Decision } from './decision';
import { useEffect, useState } from 'react';
import { dataCommands } from '../runtime/core/data-tools';
import { operators } from './conditions';
import type { Catalog, Edge, Node } from './system';

const labels = { truthy: 'Is true / truthy', exists: 'Exists', equals: 'Equals', contains: 'Contains',
  greater: 'Greater than', less: 'Less than' };

function PlacementFields({node,change}:{node:Node;change:(patch:Partial<Node>)=>void}){
  return <div className="build-inline-rule">
    <select aria-label="Step execution location" value={node.placement?.mode??''} onChange={event=>change({placement:event.target.value?{...node.placement,mode:event.target.value as NonNullable<Node['placement']>['mode']}:undefined})}>
      <option value="">Inherit execution policy</option><option value="auto">Any approved host</option><option value="server_only">Server</option><option value="desktop_only">Desktop</option>
    </select>
    {node.placement&&<input aria-label="Step device ID" placeholder="Specific device ID" value={node.placement.deviceId??''} onChange={event=>change({placement:{...node.placement,deviceId:event.target.value||undefined}})}/>}
  </div>;
}
export function CardControls({ edges, node, catalog, change, busy }: {
  edges: Edge[]; node: Node; catalog: Catalog; change: (patch: Partial<Node>) => void; busy: boolean;
}) {
  const [commands, setCommands] = useState<string[]>([]);
  useEffect(() => {
    let current = true;
    if (node.kind === 'tool' && node.ref === 'data') setCommands([...dataCommands]);
    else if (node.kind === 'tool' && node.ref === 'model') setCommands([]);
    else if (node.kind === 'tool') void import('../chat/agent/agent-runner').then(({ buildBuiltinTools }) => {
      if (current) setCommands(buildBuiltinTools('')[node.ref]?.map(t => t.name) ?? []);
    });
    if (node.kind === 'mcp') void import('../mcp/manager').then(async api => {
      const tools = await api.getMcpServerTools(node.ref);
      if (current) setCommands(tools.map(t => t.name));
    }).catch(() => { /* Manual tool names are also accepted. */ });
    return () => { current = false; };
  }, [node.ref, node.kind]);
  const rule = node.rule ?? { op: 'truthy' as const };
  if (node.kind === 'decision') {
    const config = node.decision ?? initialDecision();
    const options = outputs(config);
    const patch = (update: Partial<Decision>) => change({ decision: { ...config, ...update } });
    const linked = (id: string) => edges.some(e => e.from === node.id && e.branch === id);
    const wired = options.some(o => linked(o.id));
    return <fieldset disabled={busy} className="build-inline-rule build-decision">
      <select aria-label="Decision type" value={config.type} onChange={event => {
        const type = event.target.value as Decision['type'];
        patch({type,options:config.options ?? initialDecision().options});
      }}>
        <option value="choice" disabled={wired && config.type === 'noul'}>Choice · one option</option>
        <option value="score" disabled={wired && config.type === 'noul'}>Score · ordered levels</option>
        <option value="noul" disabled={wired && config.type !== 'noul'}>Noul · yes / no</option>
      </select>
      <PlacementFields node={node} change={change}/>
      <input aria-label="Server decision model" placeholder="Exact server model (optional for local runs)" value={node.command??''} onChange={event=>change({command:event.target.value})}/>
      <input aria-label="Decision input field" value={config.path ?? ''} placeholder="Field path · entire input"
        onChange={e => patch({path:e.target.value})}/>
      <textarea aria-label="Decision question" dir="auto" placeholder="What should the model decide?" value={config.question}
        onChange={e => patch({question:e.target.value})}/>
      {config.type === 'noul' ? <label>Yes threshold · {Math.round((config.threshold ?? 0.5)*100)}%
        <input aria-label="Yes threshold" type="range" min="0" max="1" step="0.01" value={config.threshold ?? 0.5}
          onChange={e => patch({threshold:Number(e.target.value)})}/></label> : <>
        {options.map((option,i) => <div key={option.id}>
          <span>{config.type === 'score' ? i : i + 1}</span>
          <input dir="auto" value={option.label} placeholder={config.type === 'score' ? 'Level description' : 'Option description'}
            aria-label={'Decision option ' + (i+1)} onChange={e => patch({options:options.map((o,j) => i === j ? {...o,label:e.target.value} : o)})}/>
          <button type="button" disabled={options.length <= 2 || linked(option.id)}
            title={linked(option.id) ? 'Unlink this output first' : 'Remove option'}
            aria-label={'Remove option ' + (i+1)} onClick={() => patch({options:options.filter(o => o.id !== option.id)})}>×</button>
        </div>)}
        <button type="button" onClick={() => patch({ options:[...options,{id:'opt_' + crypto.randomUUID().replace(/-/g,''),label:''}] })}>
          {config.type === 'score' ? '+ Add level' : '+ Add option'}
        </button>
      </>}
      <label><input type="checkbox" checked={!!config.includeResult} onChange={e => patch({includeResult:e.target.checked})}/>Include model result</label>
      {wired && <small>Unlink outputs to switch binary mode</small>}
    </fieldset>;
  }

  if (node.kind === 'condition') return <fieldset disabled={busy} className="build-inline-rule">
    <select aria-label="Condition operator" value={rule.op}
      onChange={e => change({ rule: { ...rule, op: e.target.value as typeof rule.op } })}>
      {operators.map(op => <option key={op} value={op}>{labels[op]}</option>)}
    </select>
    <input aria-label="Check field" value={rule.path ?? ''} placeholder="Field path · entire input"
      onChange={e => change({ rule: { ...rule, path: e.target.value } })}/>
    {['truthy','exists'].includes(rule.op) ? <small>Pass original data to Yes or No</small> :
      <input aria-label="Compare with" value={rule.expected ?? ''}
        placeholder="Compare with…"
        onChange={e => change({ rule: { ...rule, expected: e.target.value } })}/>}
  </fieldset>;
  if (node.kind === 'input' || node.kind === 'skill') return null;
  const options = node.kind === 'extension' ? catalog.extensions.find(e => e.manifest.id === node.ref)?.manifest.commands?.map(c => c.id) ?? [] : commands;
  return <fieldset disabled={busy} className="build-inline-rule">
    <PlacementFields node={node} change={change}/>
    {node.kind==='tool'&&node.ref==='model'?<>
      <input aria-label="Model name" placeholder="Exact model name" value={node.command??''} onChange={event=>change({command:event.target.value})}/>
      <input aria-label="Input template" placeholder='JSON with prompt and optional system' value={node.input??''} onChange={event=>change({input:event.target.value})}/>
    </>:node.kind === 'mcp' ? <>
      <input aria-label="MCP command" placeholder="Tool name" list={'tools-' + node.id} value={node.command ?? ''} onChange={e => change({command:e.target.value})}/>
      <datalist id={'tools-' + node.id}>{commands.map(c => <option key={c}>{c}</option>)}</datalist>
    </> : node.kind === 'extension' || (node.kind === 'tool' && options.length > 1) ?
      <select aria-label="Command" value={node.command ?? ''} onChange={e => change({command:e.target.value})}>
        <option value="">Choose command</option>{options.map(c => <option key={c}>{c}</option>)}
      </select> :
      <input aria-label="Input template" placeholder={node.kind === 'agent' ? 'Instruction · {{input}}' : 'Input · {{input}}'} value={node.input ?? ''} onChange={e => change({input:e.target.value})}/>}
  </fieldset>;
}

export function LinkEditor({ edge, save, close }: { edge: Edge; save: (next?: Edge) => void; close: () => void }) {
  const [draft, set] = useState(edge);
  return <section className="build-link-pop" onKeyDown={e => { if (e.key === 'Escape') close(); }}>
    <strong>{edge.kind === 'call' ? 'Call & return' : edge.kind === 'flow' ? 'Data mapping' : 'Agent capability'}</strong>
    {edge.kind === 'call' && <small>The caller runs twice. The return value becomes its second input.</small>}
    {edge.kind !== 'capability' && <>
      <label>From output<input value={draft.outputPath ?? ''} placeholder="Entire output · e.g. data.id" onChange={e => set({...draft,outputPath:e.target.value || undefined})}/></label>
      <label>To input<input value={draft.field ?? ''} placeholder="Entire input · e.g. query" onChange={e => set({...draft,field:e.target.value || undefined})}/></label>
      {edge.kind === 'call' && <>
        <label>Return output field<input value={draft.returnPath ?? ''} placeholder="Entire reply" onChange={e => set({...draft,returnPath:e.target.value || undefined})}/></label>
        <label>Return to caller input<input value={draft.returnField ?? ''} placeholder="Entire input" onChange={e => set({...draft,returnField:e.target.value || undefined})}/></label>
      </>}
      <label>Only on route<input value={draft.route ?? ''} placeholder="Always · e.g. report" onChange={e => set({...draft,route:e.target.value || undefined})}/></label>
      <small>Match one name in the output’s “routes” list.</small>
      {edge.kind === 'flow' && <label><input type="checkbox" checked={!!draft.orderOnly} onChange={e => set({...draft,orderOnly:e.target.checked})}/> Wait only</label>}
    </>}
    <div><button onClick={() => save()}>Unlink</button><button onClick={close}>Cancel</button><button onClick={() => save(draft)}>Save</button></div>
  </section>;
}
