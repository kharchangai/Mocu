import { Trash2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Blocks, Bot, Braces, Cable, FileText, Terminal } from 'lucide-react';
import { acceptsEdge, type Edge, type Kind, type Node, type System } from './system';

export const resourceKinds = {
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
type Wire = { from: string; kind: Edge['kind']; end?: Point };
const cardWidth = 224;

const portY = (kind: Edge['kind']) => kind === 'flow' ? 45 : 75;
const curve = (x: number, y: number, tx: number, ty: number) => {
  const offset = Math.max(50, Math.abs(tx - x) / 2);
  return `M${x},${y} C${x + offset},${y} ${tx - offset},${ty} ${tx},${ty}`;
};

export function BuildCanvas({ system, selected, status, busy, onSelect, onMove, onConnect, onEdit, onRemove }: {
  system: System; selected: string; status: Record<string, { state: string }>; busy: boolean;
  onSelect: (id: string) => void; onMove: (id: string, position: Point) => void; onConnect: (edge: Edge) => void;
  onRemove: (node: Node) => void;
  onEdit: (node: Node) => void;
}) {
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
    const height = Math.max(...nodes.map(({ y }) => y + 100)) - top + 16;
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
          card.y * zoom + y >= 10 && (card.y + 94) * zoom + y <= height - 10) return current;
      const scale = Math.max(.25, Math.min(zoom, (width - 32) / cardWidth, (height - 32) / 94));
      return { zoom: scale, x: width / 2 - (card.x + 112) * scale, y: height / 2 - (card.y + 47) * scale };
    });
  }, [selected]);
  const dragView = useRef<Point | null>(null);
  const [panning, setPanning] = useState(false);
  useEffect(() => {
    const element = viewport.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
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
  const origin = useRef<Point | null>(null);
  function point(event: PointerEvent): Point {
    const rect = surface.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / view.zoom, y: (event.clientY - rect.top) / view.zoom };
  }
  const position = (node: Node) => moving?.id === node.id ? moving.position : node;
  const source = system.nodes.find(({ id }) => id === wire?.from);
  function complete(to: string, kind: Edge['kind'], current = wire) {
    if (!current || current.kind !== kind) return;
    const from = system.nodes.find(({ id }) => id === current.from);
    const target = system.nodes.find(({ id }) => id === to);
    if (from && target && acceptsEdge(from, target, kind)) onConnect({ from: from.id, to, kind });
    setWire(undefined);
  }
  function port(node: Node, kind: Edge['kind'], output: boolean) {
    const label = `${node.title} ${kind === 'flow' ? 'data' : 'capability'} ${output ? 'output' : 'input'}`;
    const available = !output && wire?.kind === kind && source && acceptsEdge(source, node, kind);
    return <button type="button" className={`build-port build-port-${kind} ${output ? 'is-output' : 'is-input'} ${available ? 'is-target' : ''}`}
      style={{ top: portY(kind) }} aria-label={label} title={label} disabled={busy}
      data-node={!output ? node.id : undefined} data-kind={!output ? kind : undefined}
      onClick={(event) => {
        if (!output) complete(node.id, kind);
        else if (event.detail === 0) setWire({ from: node.id, kind });
      }}
      onPointerDown={(event) => {
        if (!output || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setWire({ from: node.id, kind, end: point(event) });
      }}
      onPointerMove={(event) => {
        if (output && event.currentTarget.hasPointerCapture(event.pointerId)) setWire({ from: node.id, kind, end: point(event) });
      }}
      onPointerUp={(event) => {
        if (!output || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLButtonElement>('.build-port.is-input');
        if (target?.dataset.node && target.dataset.kind === kind) complete(target.dataset.node, kind, { from: node.id, kind });
        else {
          const rect = event.currentTarget.getBoundingClientRect();
          setWire(document.elementFromPoint(event.clientX, event.clientY) === event.currentTarget && rect.width ? { from: node.id, kind } : undefined);
        }
      }}
      onPointerCancel={() => setWire(undefined)} />;
  }
  return <div ref={viewport} className={`build-scroll ${panning ? 'is-panning' : ''}`}
    style={{ backgroundSize: `${19 * view.zoom}px ${19 * view.zoom}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
    onPointerDown={(event) => {
      if (event.button !== 0 || (event.target as Element).closest('button, .build-card')) return;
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
      height: Math.max(520, ...system.nodes.map((node) => position(node).y + 140)),
    }}>

      <svg className="build-wires" aria-hidden="true">
        {system.edges.map((edge) => {
          const from = system.nodes.find(({ id }) => id === edge.from);
          const to = system.nodes.find(({ id }) => id === edge.to);
          if (!from || !to) return null;
          const a = position(from), b = position(to), y = portY(edge.kind);
          return <path key={`${edge.from}:${edge.to}:${edge.kind}`} className={`build-wire build-wire-${edge.kind}`} d={curve(a.x + cardWidth, a.y + y, b.x, b.y + y)} />;
        })}
        {source && wire?.end && <path className={`build-wire build-wire-${wire.kind}`} d={curve(position(source).x + cardWidth, position(source).y + portY(wire.kind), wire.end.x, wire.end.y)} />}
      </svg>
      {system.nodes.map((node) => {
        const { icon: Icon, label } = resourceKinds[node.kind];
        const current = position(node);
        const flowIn = (['agent', 'extension', 'mcp', 'system'] as Kind[]).includes(node.kind);
        const capabilityOut = (['agent', 'extension', 'tool', 'skill', 'mcp', 'system'] as Kind[]).includes(node.kind);
        const count = system.edges.filter((edge) => edge.to === node.id && edge.kind === 'flow').length;
        return <article data-state={status[node.id]?.state} key={node.id} className={`build-card build-card-${node.kind} ${selected === node.id ? 'is-selected' : ''}`} style={{ left: current.x, top: current.y }}>
          <button className="build-card-body" aria-pressed={selected === node.id} onClick={() => onSelect(node.id)}
            onPointerDown={(event) => {
              if (busy || event.button !== 0) return;
              const p = point(event);
              origin.current = { x: p.x - node.x, y: p.y - node.y };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (!origin.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
              const p = point(event);
              const next = { x: p.x - origin.current.x, y: p.y - origin.current.y };
              if (moving || Math.hypot(next.x - node.x, next.y - node.y) > 4) setMoving({ id: node.id, position: next });
            }}
            onPointerUp={(event) => {
              const start = origin.current;
              if (start) {
                const end = point(event);
                const next = { x: end.x - start.x, y: end.y - start.y };
                if (Math.hypot(next.x - node.x, next.y - node.y) > 4) onMove(node.id, next);
              }
              origin.current = null; setMoving(undefined);
            }}
            onLostPointerCapture={() => { origin.current = null; setMoving(undefined); }}>
            <Icon size={19} /><span><small>{label}{status[node.id] ? ` · ${status[node.id].state}` : ''}</small>
              <strong>{node.title}</strong><small>{node.command || (flowIn ? `${count} data inputs` : capabilityOut ? 'Agent capability' : 'Run value')}</small></span>
          </button>
          {['agent', 'skill', 'extension'].includes(node.kind) && <button className="build-edit-card" disabled={busy} onClick={() => onEdit(node)}>Edit in chat</button>}
          <button className="build-remove-card" disabled={busy} title="Remove from canvas" aria-label={`Remove ${node.title} from canvas`} onClick={() => onRemove(node)}><Trash2 size={13} /></button>
          {flowIn && port(node, 'flow', false)}
          {(flowIn || node.kind === 'input') && port(node, 'flow', true)}
          {node.kind === 'agent' && port(node, 'capability', false)}
          {capabilityOut && port(node, 'capability', true)}
        </article>;
      })}
    </div>
    <button className="build-zoom-reset" title="Fit cards in view" aria-label="Fit cards in view" onClick={() => setView(fitCards(system.nodes))}>{Math.round(view.zoom * 100)}%</button>
  </div>;
}
