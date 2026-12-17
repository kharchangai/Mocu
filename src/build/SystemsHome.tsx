import { useState } from 'react';
import { CalendarClock, Pencil, Play, Plus, Search, Trash2 } from 'lucide-react';
import type { System } from './system';
import type { BuildRun } from './run-history';
import { resourceKinds } from './BuildCanvas';

function Preview({ system }: { system: System }) {
  const { nodes, edges } = system;
  if (!nodes.length) return <span><Plus size={16}/> Add first step</span>;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const xs = nodes.map(node => node.x), ys = nodes.map(node => node.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  const w = Math.max(...xs) - x, h = Math.max(...ys) - y;
  const size = Math.max(86, Math.min(140, w / 6));
  return <svg aria-hidden="true" viewBox={[x-size,y-size, w+2*size,h+2*size].join(' ')}>
    {edges.map(({ from, to, kind }, index) => {
      const a = byId.get(from), b = byId.get(to);
      if (!a || !b) return null;
      const mid = (a.x + b.x)/2;
      return <path key={index} d={`M${a.x} ${a.y} C${mid} ${a.y} ${mid} ${b.y} ${b.x} ${b.y}`}
        fill="none" stroke={kind === 'flow' ? '#609a86' : '#927bbf'} strokeWidth={5} strokeDasharray={kind === 'flow' ? undefined : '10 7'}/>;
    })}
    {nodes.map(node => {
      const Icon = resourceKinds[node.kind].icon;
      return <g key={node.id} transform={`translate(${node.x} ${node.y})`}>
        <rect x={-size*.55} y={-size*.45} width={size*1.1} height={size*.9} rx={size*.2} fill="white" stroke="#c3d6cd" strokeWidth={3}/>
        <Icon x={-size*.25} y={-size*.25} size={size*.5} color={node.kind === 'agent' ? '#6169ac' : '#276b55'}/>
      </g>;
    })}
  </svg>;
}

export function SystemsHome({ systems, runs, create, open, run, schedule, remove }: {
  systems: System[]; runs: BuildRun[]; create: (name:string) => void; open: (id:string) => void;
  run: (item:System) => void; schedule: (item:System) => void; remove: (item:System) => void;
}) {
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [sort, setSort] = useState('new');
  const latest = new Map([...runs].reverse().map(run => [run.graph.id, run]));
  const visible = systems.filter(item => [item.name, ...item.nodes.map(node => node.title)]
    .some(text => text.toLowerCase().includes(query.trim().toLowerCase()))).reverse();
  if (sort === 'name') visible.sort((a,b) => a.name.localeCompare(b.name));
  if (sort === 'run') visible.sort((a,b) => (latest.get(b.id)?.startedAt ?? '').localeCompare(latest.get(a.id)?.startedAt ?? ''));
  return <main className="systems-home">
    <div className="systems-bar">
      <h2>My systems <small>{systems.length}</small></h2>
      <label className="build-search"><Search size={16}/><input type="search" aria-label="Search systems and steps" placeholder="Search systems and steps" value={query} onChange={e => setQuery(e.target.value)}/></label>
      <select aria-label="Sort systems" value={sort} onChange={e => setSort(e.target.value)}>
        <option value="new">Newest first</option><option value="run">Last run</option><option value="name">Name</option>
      </select>
      <button className="build-primary" onClick={() => setAdding(true)}><Plus size={16}/>New system</button>
    </div>
    {adding && <form className="build-row" onSubmit={e => {e.preventDefault(); create(name.trim());}}>
      <input autoFocus dir="auto" aria-label="System name" placeholder="Name your system" value={name} onChange={e => setName(e.target.value)}/>
      <button className="build-primary" disabled={!name.trim()}>Create</button>
      <button type="button" onClick={() => setAdding(false)}>Cancel</button>
    </form>}
    {!visible.length && <div className="systems-empty">{systems.length ? 'No systems match your search.' : 'Create your first system or describe it with Build with AI.'}</div>}
    <div className="systems-grid">{visible.map(item => {
      const last = latest.get(item.id);
      return <article key={item.id}>
        <button className="system-preview" aria-label={`Edit ${item.name}`} onClick={() => open(item.id)}><Preview system={item}/></button>
        <div className="build-row"><h3 dir="auto">{item.name}</h3>
          <button className="build-delete" aria-label={`Delete ${item.name}`} onClick={() => remove(item)}><Trash2 size={15}/></button>
        </div>
        <small>{item.nodes.length} steps · {item.edges.length} links</small>
        <p data-run={last?.status}>{last ? `${last.status} · ${new Date(last.startedAt).toLocaleString()}` : 'No recent runs'}</p>
        <footer><button onClick={() => open(item.id)}><Pencil size={14}/>Edit</button>
          <button onClick={() => schedule(item)}><CalendarClock size={14}/>Schedule</button>
          <button className="build-primary" onClick={() => run(item)}><Play size={14}/>Run</button></footer>
      </article>;
    })}</div>
  </main>;
}
