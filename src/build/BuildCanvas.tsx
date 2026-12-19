import { cardPorts, type Socket } from './ports';
import { outputPaths, upstreamNodes } from './input-template';
import { CardControls, LinkEditor } from './CardControls';
import { GitBranch, Sparkles } from 'lucide-react';
import { dragged, snapTarget } from './canvas-pointer';
import { Trash2, SlidersHorizontal } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Blocks, Bot, Braces, Cable, FileText, Terminal } from 'lucide-react';
import { acceptsEdge, type Catalog, type Edge, type Kind, type Node, type System } from './system';

export const resourceKinds = {
  decision: { label: 'Decision', icon: Sparkles },
  condition: { label: 'Condition', icon: GitBranch },
  system: { label: 'Build system', icon: Blocks },
  input: { label: 'Input', icon: Braces },
  agent: { label: 'Agent', icon: Bot },
  extension: { label: 'Extension', icon: Blocks },
  skill: { label: 'Skill', icon: FileText },
  tool: { label: 'Built-in tool', icon: Terminal },
  mcp: { label: 'MCP tool', icon: Cable },
};

type Point = { x: number; y: number };
type CanvasView = Point & { zoom: number };
const initialView: CanvasView = { x: 0, y: 0, zoom: 1 };

function readCanvasView(key: string): CanvasView | undefined {
  try {
    const view = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (view && Number.isFinite(view.x) && Number.isFinite(view.y) && view.zoom >= .25 && view.zoom <= 2.5) return view;
  } catch { /* The canvas can open without stored preferences. */ }
}
type Wire = { socket: Socket; y: number; other?: Socket; from: string; output:boolean; target?:string; kind: Edge['kind']; end?: Point };
const cardWidth = 224;

const curve = (x: number, y: number, tx: number, ty: number) => {
  const offset = Math.max(50, Math.abs(tx - x) / 2);
  return `M${x},${y} C${x + offset},${y} ${tx - offset},${ty} ${tx},${ty}`;
};

export function BuildCanvas({ catalog, onChange, onLink, onArrange, system, selected, status, recordedOutputs, busy, onSelect, onMove, onConnect, onEdit, onRemove }: {
  catalog: Catalog; onChange: (id: string, patch: Partial<Node>) => void;
  onArrange: (nodes: Node[]) => void;
  onLink: (edge: Edge, replacement?: Edge) => void;
  system: System; selected: string; status: Record<string, { state: string; value?: unknown }>; busy: boolean;
  recordedOutputs?: Record<string, { output?: string }>;
  onSelect: (id: string) => void; onMove: (id: string, position: Point) => void; onConnect: (edge: Edge) => void;
  onRemove: (node: Node) => void;
  onEdit: (node: Node) => void;
}) {
  const [inputId, setInputId] = useState('');
  const [editing, setEditing] = useState<{edge: Edge; node: string; y: number}>();
  const layouts = useMemo(() => new Map(system.nodes.map(node => [node.id, cardPorts(node, system,
    node.kind === 'extension' ? catalog.extensions.find(e => e.manifest.id === node.ref)?.manifest.commands?.find(c => c.id === node.command)?.workflowInputs : undefined)])), [system, catalog]);
  const layout = (node: Node) => layouts.get(node.id)!;
  const viewport = useRef<HTMLDivElement>(null);
  const viewKey = `mocu-build-canvas-view:${system.id}`;
  const [savedView] = useState(() => readCanvasView(viewKey));
  const [view, setView] = useState(savedView ?? initialView);
  const initialNodes = useRef(system.nodes);
  function fitCards(nodes: Node[]) {
    const element = viewport.current;
    if (!element || !nodes.length || !element.clientWidth || !element.clientHeight) return initialView;
    const left = Math.min(...nodes.map(({ x }) => x)) - 16;
    const top = Math.min(...nodes.map(({ y }) => y)) - 16;
    const width = Math.max(...nodes.map(({ x }) => x + cardWidth)) - left + 16;
    const height = Math.max(...nodes.map(n => n.y + layout(n).height)) - top + 16;
    const zoom = Math.max(.25, Math.min(1, (element.clientWidth - 32) / width, (element.clientHeight - 32) / height));
    return {
      zoom,
      x: Math.max(16, (element.clientWidth - width * zoom) / 2) - left * zoom,
      y: Math.max(16, (element.clientHeight - height * zoom) / 2) - top * zoom,
    };
  }
  useLayoutEffect(() => {
    if (!savedView) setView(fitCards(initialNodes.current));
  }, [savedView]);
  useLayoutEffect(() => {
    try { localStorage.setItem(viewKey, JSON.stringify(view)); }
    catch { /* Keep the current view usable when storage is unavailable. */ }
  }, [view, viewKey]);
  // Reveal a newly selected step after the inspector has taken its space.
  useLayoutEffect(() => {
    const element = viewport.current;
    const card = system.nodes.find(item => item.id === selected);
    if (!element || !card) return;
    const { clientWidth: width, clientHeight: height } = element;
    setView(current => {
      const { zoom, x, y } = current;
      if (card.x * zoom + x >= 10 && (card.x + cardWidth) * zoom + x <= width - 10 &&
          card.y * zoom + y >= 10 && (card.y + layout(card).height) * zoom + y <= height - 10) return current;
      const scale = Math.max(.25, Math.min(zoom, (width - 32) / cardWidth, (height - 32) / layout(card).height));
      return { zoom: scale, x: width / 2 - (card.x + 112) * scale, y: height / 2 - (card.y + layout(card).height / 2) * scale };
    });
  }, [selected]);
  const dragView = useRef<Point | null>(null);
  const [panning, setPanning] = useState(false);
  useEffect(() => {
    const element = viewport.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (origin.current || connection.current || dragView.current) return;
      const bounds = element.getBoundingClientRect();
      const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1);
      setView((current) => {
        const zoom = Math.min(2.5, Math.max(.25, current.zoom * Math.exp(-delta * .0015)));
        const ratio = zoom / current.zoom;
        return { zoom, x: x - (x - current.x) * ratio, y: y - (y - current.y) * ratio };
      });
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, []);
  const surface = useRef<HTMLDivElement>(null);
  const [wire, setWire] = useState<Wire>();
  const [moving, setMoving] = useState<{ id: string; position: Point }>();
  const origin = useRef<{start:Point; moved:boolean} | null>(null);
  const suppressClick = useRef(false);
  const connection = useRef<{start:Point; pointer:number} | null>(null);
  useEffect(() => {
    function reset() {
      origin.current = null;
      connection.current = null;
      dragView.current = null;
      setMoving(undefined);
      setPanning(false);
      setWire(undefined);
    }
    function escape(event:KeyboardEvent) { if (event.key === 'Escape') { reset(); setInputId(''); setEditing(undefined); } }
    window.addEventListener('blur',reset);
    window.addEventListener('keydown',escape);
    if (busy) reset();
    return () => {
      window.removeEventListener('blur',reset);
      window.removeEventListener('keydown',escape);
    };
  },[busy]);
  const screen = (event:PointerEvent) => ({x:event.clientX,y:event.clientY});
  function point(event: PointerEvent): Point {
    const rect = surface.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / view.zoom, y: (event.clientY - rect.top) / view.zoom };
  }
  const position = (node: Node) => moving?.id === node.id ? moving.position : node;
  const source = system.nodes.find(({ id }) => id === wire?.from);
  function compatible(start:Node, end:Node, kind:Edge['kind'], output:boolean) {
    return output ? acceptsEdge(start,end,kind) : acceptsEdge(end,start,kind);
  }
  function finish(start: Node, end: Node, socket: Socket, other: Socket) {
    setWire(undefined);
    const { output, kind } = socket;
    if (busy || !compatible(start,end,kind,output)) return;
    const out = output ? socket : other, into = output ? other : socket;
    onConnect({ from: output ? start.id : end.id, to: output ? end.id : start.id, kind,
      branch: out.branch, field: into.field });
  }
  function port(node: Node, socket: Socket, index: number) {
    const { kind, output, label, edge } = socket;
    const available = wire && wire.output !== output && wire.kind === kind && source && compatible(node,source,kind,output);
    const active = wire?.kind === kind && (wire.output === output ? source === node && wire.y === socket.y :
      wire.target === node.id && wire.other?.y === socket.y);
    function locate(event: PointerEvent) {
      const cursor = point(event);
      const targets = system.nodes.filter(other => compatible(node,other,kind,output)).flatMap(other =>
        layout(other).slots.filter(slot => slot.kind === kind && slot.output !== output).map(slot => ({
          id: JSON.stringify([other.id, slot.y]), node: other.id, slot,
          x: other.x + (output ? 0 : cardWidth), y: other.y + slot.y,
        })));
      const hit = snapTarget(cursor,targets,view.zoom);
      const card = document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>('.build-card');
      const fallback = targets.filter(t => t.node === card?.dataset.card && !t.slot.edge);
      const target = targets.find(t => t.id === hit) ?? (fallback.length === 1 ? fallback[0] : undefined);
      return {from:node.id,kind,output,target:target?.node,other:target?.slot,socket,y:socket.y,end:target ?? cursor};
    }
    function choose() {
      if (available && source) finish(node,source,socket,wire.socket);
      else setWire(active ? undefined : {from:node.id,kind,output,y:socket.y,socket});
    }
    const title = node.title + ' · ' + label + (output ? ' output' : ' input');
    return <div key={index} data-branch={socket.branch} className={'build-socket ' + kind + (edge ? ' linked' : '')}>
      <button disabled={busy} title={edge ? title + ' · Edit connection' : title} className={'build-socket-label ' + (output ? 'right' : 'left')}
        style={{top:socket.y}} onClick={() => edge ? (setInputId(''), setEditing({edge,node:node.id,y:socket.y})) : choose()}>{label}</button>
      <button type="button" className={['build-port','build-port-'+kind,output?'is-output':'is-input',available?'is-target':'',active?'is-active':''].join(' ')}
      style={{top:socket.y}} aria-label={title} title={title} disabled={busy}
      onClick={event => { if (!event.detail) choose(); }}
      onPointerDown={event => {
        if (busy || event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        connection.current = {start:screen(event),pointer:event.pointerId};
      }}
      onPointerMove={event => {
        const drag = connection.current;
        if (drag?.pointer === event.pointerId && dragged(drag.start,screen(event))) setWire(locate(event));
      }}
      onPointerUp={event => {
        const drag = connection.current;
        if (!drag || drag.pointer !== event.pointerId) return;
        connection.current = null;
        if (!dragged(drag.start,screen(event))) { choose(); return; }
        const { target: id, other } = locate(event);
        const target = system.nodes.find(other => other.id === id);
        if (target && other) finish(node,target,socket,other);
        else setWire(undefined);
      }}
      onLostPointerCapture={event => {
        if (connection.current?.pointer === event.pointerId) {
          connection.current = null;
          setWire(undefined);
        }
      }}/></div>;
  }
  return <div ref={viewport} className={`build-scroll ${panning ? 'is-panning' : ''}`}
    onDragStart={event => event.preventDefault()}
    style={{ backgroundSize: `${19 * view.zoom}px ${19 * view.zoom}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
    onPointerDown={(event) => {
      if (event.button !== 0 || (event.target as Element).closest('button, .build-card')) return;
      event.preventDefault(); setEditing(undefined); setInputId(''); setWire(undefined);
      dragView.current = { x: event.clientX - view.x, y: event.clientY - view.y };
      event.currentTarget.setPointerCapture(event.pointerId);
      setPanning(true);
    }}
    onPointerMove={(event) => {
      const start = dragView.current;
      if (start && event.currentTarget.hasPointerCapture(event.pointerId)) {
        const x = event.clientX - start.x, y = event.clientY - start.y;
        setView((current) => ({ ...current, x, y }));
      }
    }}
    onLostPointerCapture={() => { dragView.current = null; setPanning(false); }}
    onKeyDown={(event) => { if (event.key === 'Escape') setWire(undefined); }}>
      {!system.nodes.length && <div className="build-canvas-empty"><Blocks size={24} /><strong>Add your first step</strong><small>Click a library item or drag it here. Connect the circles to pass data between steps.</small></div>}
    <div ref={surface} className="build-canvas" data-zoom={view.zoom}
      style={{
      transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
      width: Math.max(740, ...system.nodes.map((node) => position(node).x + cardWidth + 44)),
      height: Math.max(520, ...system.nodes.map((node) => position(node).y + layout(node).height + 40)),
    }}>

      <svg className="build-wires" aria-hidden="true">
        {system.edges.map((edge, index) => {
          const from = system.nodes.find(({ id }) => id === edge.from);
          const to = system.nodes.find(({ id }) => id === edge.to);
          if (!from || !to) return null;
          const a = position(from), b = position(to);
          const start = layout(from).slots.find(s => s.edge === edge && s.output)!;
          const end = layout(to).slots.find(s => s.edge === edge && !s.output)!;
          return <path key={index} data-branch={edge.branch} className={'build-wire build-wire-' + edge.kind}
            d={curve(a.x + cardWidth, a.y + start.y, b.x, b.y + end.y)} />;
        })}
        {source && wire?.end && <path className={`build-wire build-wire-${wire.kind}`} d={curve(position(source).x + (wire.output ? cardWidth : 0), position(source).y + wire.y, wire.end.x, wire.end.y)} />}
      </svg>
      {system.nodes.map((node) => {
        const { icon: Icon, label } = resourceKinds[node.kind];
        const current = position(node);
        const flowIn = (['agent', 'extension', 'mcp', 'system', 'condition', 'decision', 'tool'] as Kind[]).includes(node.kind);
        const capabilityOut = (['agent', 'extension', 'tool', 'skill', 'mcp', 'system'] as Kind[]).includes(node.kind);
        const count = system.edges.filter((edge) => edge.to === node.id && edge.kind === 'flow').length;
        return <article data-card={node.id} data-moving={moving?.id === node.id} data-state={status[node.id]?.state} key={node.id} className={`build-card build-card-${node.kind} ${selected === node.id ? 'is-selected' : ''}`} style={{ left: current.x, top: current.y, height: layout(node).height, zIndex: editing?.node === node.id || inputId === node.id ? 8 : undefined }}>
          <button className="build-card-body" aria-pressed={selected === node.id} onClick={event => {
              if (!event.detail || !suppressClick.current) onSelect(node.id);
            }}
            onPointerDown={event => {
              if (event.button !== 0 || !event.isPrimary) return;
              suppressClick.current = false;
              if (busy) return;
              event.preventDefault();
              setWire(undefined);
              event.currentTarget.setPointerCapture(event.pointerId);
              origin.current = {start:screen(event),moved:false};
            }}
            onPointerMove={event => {
              const drag = origin.current;
              if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
              if (!drag.moved && !dragged(drag.start,screen(event))) return;
              drag.moved = true;
              suppressClick.current = true;
              setMoving({id:node.id,position:{
                x:node.x+(event.clientX-drag.start.x)/view.zoom,
                y:node.y+(event.clientY-drag.start.y)/view.zoom,
              }});
            }}
            onPointerUp={event => {
              const drag = origin.current;
              if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
              if (!busy && (drag.moved || dragged(drag.start,screen(event)))) {
                suppressClick.current = true;
                onMove(node.id, {
                  x:node.x+(event.clientX-drag.start.x)/view.zoom,
                  y:node.y+(event.clientY-drag.start.y)/view.zoom,
                });
              }
              origin.current = null; setMoving(undefined);
            }}
            onLostPointerCapture={() => { origin.current = null; setMoving(undefined); }}>
            <Icon size={19} /><span><small>{node.kind==='input'&&node.ref==='trigger'?'Trigger':label}{status[node.id] ? ` · ${status[node.id].state}` : ''}</small>
              <strong>{node.title}</strong><small>{node.command || (flowIn ? `${count} data inputs` : capabilityOut ? 'Agent capability' : 'Run value')}</small></span>
          </button>
          {node.kind==='input'&&node.ref==='trigger'&&<button className="build-edit-card" disabled={busy} onClick={()=>onEdit(node)}>Configure</button>}
          {['agent', 'skill', 'extension'].includes(node.kind) && <button className="build-edit-card" disabled={busy} onClick={() => onEdit(node)}>Edit in chat</button>}
          <button className="build-remove-card" disabled={busy} title="Remove from canvas" aria-label={`Remove ${node.title} from canvas`} onClick={() => onRemove(node)}><Trash2 size={13} /></button>
          {node.kind !== 'skill' && <button className="build-args" title="Edit name and input on canvas" aria-label={'Edit input for ' + node.title}
            disabled={busy} onClick={() => {setEditing(undefined); setInputId(inputId === node.id ? '' : node.id);}}><SlidersHorizontal size={13}/></button>}
          {inputId === node.id && !busy && <section className="build-link-pop">
            <label>Card name<input value={node.title} onChange={event => onChange(node.id, {title:event.target.value})}/></label>
            <label>Input template<textarea rows={5} value={node.input ?? ''} placeholder="Use {{input}} for incoming data" onChange={event => onChange(node.id, {input:event.target.value})}/></label>
            <label>Insert data reference
              <select value="" onChange={event => {
                if (event.target.value) onChange(node.id, {input: (node.input ?? '') + event.target.value});
              }}>
                <option value="">Choose a source…</option>
                <option value="{{input}}">Incoming data</option>
                <option value="{{request}}">Original workflow input</option>
                {upstreamNodes(system, node.id).map(source =>
                  <optgroup key={source.id} label={source.title}>
                    <option value={'{{steps.' + source.id + '}}'}>Entire output</option>
                    {outputPaths(status[source.id]?.value ?? recordedOutputs?.[source.id]?.output).map(path =>
                      <option key={path} value={'{{steps.' + source.id + '.' + path + '}}'}>{path}</option>)}
                  </optgroup>)}
              </select>
            </label>
            <small>Use a field path after the step ID to select part of its output. Leave blank to pass incoming data through.</small>
            <div><button onClick={() => setInputId('')}>Done</button></div>
          </section>}
          <CardControls edges={system.edges} node={node} catalog={catalog} busy={busy} change={patch => onChange(node.id, patch)}/>
          {layout(node).slots.map((slot, i) => port(node, slot, i))}
          {!busy && editing?.node === node.id && system.edges.includes(editing.edge) &&
            <LinkEditor key={editing.y} edge={editing.edge} close={() => setEditing(undefined)}
              save={next => { onLink(editing.edge, next); setEditing(undefined); }}/>}

        </article>;
      })}
    </div>
    {system.nodes.length > 1 && <button className="build-arrange" disabled={busy} title="Space cards apart and fit in view" onClick={() => {
      const arranged: Node[] = [];
      for (const card of [...system.nodes].sort((a,b) => a.y - b.y)) {
        const y = Math.max(card.y, ...arranged.filter(n => Math.abs(n.x - card.x) < cardWidth + 18)
          .map(n => n.y + layout(n).height + 38));
        arranged.push({ ...card, y });
      }
      const nodes = system.nodes.map(n => arranged.find(a => a.id === n.id)!);
      onArrange(nodes);
      setView(fitCards(nodes));
    }}>Space cards</button>}
    <button className="build-zoom-reset" title="Fit cards in view" aria-label="Fit cards in view" onClick={() => setView(fitCards(system.nodes))}>{Math.round(view.zoom * 100)}%</button>
  </div>;
}
