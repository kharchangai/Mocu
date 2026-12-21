import { useEffect, useState } from "react";
import { calculateScenario, layoutGraph, reachableNodes, type InlineVisual, type VisualSpec } from "../types/inlineVisual";
import "./InlineVisual.css";

type ChartData = Pick<Extract<VisualSpec, { kind: "chart" }>, "type" | "x" | "xLabel" | "series">;
type VisualState = { values?: Record<string,number>; selected?: string; upstream?: boolean; point?: number; hidden?: string[] };
// Weak keys retain transient state across virtualized row unmounts without retaining deleted messages.
const states = new WeakMap<object, VisualState>();
const colors = ["var(--accent, #4d645d)", "#95633c", "#557ca5", "#a05b87"];
const rtl = (text: string) => /[\u0600-\u06ff]/.test(text);

function Chart({ data, state, update, fa }: { data: ChartData; state: VisualState; update: (next: VisualState) => void; fa: boolean }) {
  const format = (n: number | string | null) => n === null ? "—" : typeof n === "number" ? new Intl.NumberFormat(fa ? "fa" : "en", { maximumFractionDigits: 3 }).format(n) : n;
  const visible = data.series.filter(s => !state.hidden?.includes(s.name));
  const values = visible.flatMap(s => s.values.filter((v): v is number => v !== null));
  const low = Math.min(data.type === "bar" ? 0 : Infinity, ...values);
  const high = Math.max(data.type === "bar" ? 0 : -Infinity, ...values);
  const min = Number.isFinite(low) ? low : 0;
  const max = Number.isFinite(high) && high !== min ? high : min + 1;
  const numeric = data.type !== "bar";
  const xMin = numeric ? Math.min(...data.x.map(Number)) : 0;
  const xMax = numeric ? Math.max(...data.x.map(Number)) : data.x.length - 1;
  const x = (i: number) => data.type === "bar" ? 48 + (i + 0.5) * 500 / data.x.length : 48 + (Number(data.x[i]) - xMin) / (xMax - xMin || 1) * 500;
  const y = (v: number) => 184 - (v - min) / (max - min) * 160;
  const point = Math.min(state.point ?? data.x.length - 1, data.x.length - 1);
  const select = (i: number) => update({ point: Math.max(0, Math.min(data.x.length - 1, i)) });
  return <>
    <svg className="inline-visual-chart" viewBox="0 0 570 220" role="img" aria-label={data.xLabel} direction="ltr">
      {[0, 0.5, 1].map(t => <g key={t}><line x1="48" x2="548" y1={y(min + (max-min)*t)} y2={y(min + (max-min)*t)} className="inline-visual-grid" /><text x="42" y={y(min + (max-min)*t) + 4} textAnchor="end">{format(min + (max-min)*t)}</text></g>)}
      <line x1={x(point)} x2={x(point)} y1="24" y2="184" className="inline-visual-selection" />
      {data.series.map((s, j) => !state.hidden?.includes(s.name) && <g key={s.name} fill={colors[j]} stroke={colors[j]}>
        {data.type === "line" && s.values.map((v, i) => v !== null && i > 0 && s.values[i-1] !== null && <line key={i} x1={x(i-1)} x2={x(i)} y1={y(s.values[i-1]!)} y2={y(v)} strokeWidth="2.5" strokeDasharray={j ? `${j*3} 3` : undefined} />)}
        {s.values.map((v,i) => v !== null && (data.type === "bar" ? <rect key={i} x={x(i)-190/data.x.length+j*380/data.x.length/data.series.length} y={Math.min(y(v),y(0))} width={350/data.x.length/data.series.length} height={Math.max(1,Math.abs(y(v)-y(0)))} onClick={() => select(i)}><title>{s.name}: {format(v)}</title></rect> : <circle key={i} cx={x(i)} cy={y(v)} r={point===i ? 5 : 3} onClick={() => select(i)}><title>{s.name}: {format(v)}</title></circle>))}
      </g>)}
      {data.x.map((value,i) => (i === 0 || i === data.x.length-1 || i % Math.ceil(data.x.length/4) === 0) && <text key={i} x={x(i)} y="205" textAnchor="middle">{String(format(value)).slice(0, 15)}</text>)}
    </svg>
    <div className="inline-visual-controls">
      <label>{data.xLabel} <select value={point} onChange={e => select(Number(e.target.value))}>{data.x.map((v,i) => <option key={i} value={i}>{format(v)}</option>)}</select></label>
      {data.series.length > 1 && data.series.map(s => <label key={s.name}><input type="checkbox" checked={!state.hidden?.includes(s.name)} onChange={e => update({ hidden: e.target.checked ? (state.hidden ?? []).filter(n => n !== s.name) : [...(state.hidden ?? []), s.name] })}/>{s.name}</label>)}
    </div>
    <p aria-live="polite">{visible.map(s => `${s.name}: ${format(s.values[point])} ${s.unit}${point > 0 && s.values[point] !== null && s.values[point-1] !== null ? ` (Δ ${format(s.values[point]! - s.values[point-1]!)})` : ""}`).join(" · ")}</p>
    <details><summary>{fa ? "داده‌ها" : "Data"}</summary><div className="inline-visual-table"><table><thead><tr><th>{data.xLabel}</th>{data.series.map(s => <th key={s.name}>{s.name} ({s.unit})</th>)}</tr></thead><tbody>{data.x.map((v,i) => <tr key={i}><td>{format(v)}</td>{data.series.map(s => <td key={s.name}>{format(s.values[i])}</td>)}</tr>)}</tbody></table></div></details>
  </>;
}

function NumericControl({ label, value, min, max, step, commit }: {
  label: string; value: number; min: number; max: number; step: number; commit: (value: number) => void;
}) {
  const [draft,setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)),[value]);
  const apply = () => {
    if (draft.trim() && Number.isFinite(Number(draft))) commit(Number(draft));
    setDraft(String(value));
  };
  return <input aria-label={label} type="number" min={min} max={max} step={step} value={draft}
    onChange={event=>setDraft(event.target.value)} onBlur={apply}
    onKeyDown={event=>{ if(event.key==="Enter") { event.preventDefault(); event.currentTarget.blur(); } }} />;
}

export function InlineVisualView({ visual, stateKey, onContinue }: { visual: InlineVisual; stateKey: object; onContinue?: (draft: string) => void }) {
  const { spec } = visual;
  const [state, setState] = useState<VisualState>(() => states.get(stateKey) ?? {});
  const fa = rtl(spec.title + spec.summary);
  const format = (value: number) => new Intl.NumberFormat(fa ? "fa" : "en", { maximumFractionDigits: 4 }).format(value);
  const update = (patch: VisualState) => setState(previous => {
    const next = { ...previous, ...patch }; states.set(stateKey, next); return next;
  });
  const reset = () => { states.delete(stateKey); setState({}); };
  const [expanded, setExpanded] = useState(false);
  let current = spec.summary;
  let content;
  if (spec.kind === "scenario") {
    const values = { ...Object.fromEntries(spec.controls.map(c => [c.id,c.initial])), ...state.values };
    const result = calculateScenario(spec, values);
    current = `${spec.title}: ${spec.controls.map(c => `${c.label} = ${format(values[c.id])} ${c.unit}`).join(" · ")}; ${format(result.value)} ${spec.unit}`;
    const setValue = (c: typeof spec.controls[number], n: number) => {
      if (Number.isFinite(n)) update({ values: { ...values, [c.id]: Math.max(c.min, Math.min(c.max, c.min + Math.round((n-c.min)/c.step)*c.step)) } });
    };
    content = <>
      {spec.controls.map(c => <div key={c.id} className="inline-visual-controls">
        <label>{c.label} <input type="range" min={c.min} max={c.max} step={c.step} value={values[c.id]} onChange={e => setValue(c,e.target.valueAsNumber)} /></label>
        <label><NumericControl label={c.label} min={c.min} max={c.max} step={c.step} value={values[c.id]} commit={n=>setValue(c,n)} /> {c.unit}</label>
      </div>)}
      <p className="inline-visual-result" aria-live="polite"><strong>{format(result.value)}</strong> {spec.unit}</p>
      {result.points.length > 0 && <Chart data={{ type:"line", xLabel:fa ? "گام" : "Step", x:result.points.map((_,i)=>i), series:[{ name:spec.title,unit:spec.unit,values:result.points }] }} state={state} update={update} fa={fa}/>}
    </>;
  } else if (spec.kind === "chart") {
    const point = state.point ?? spec.x.length-1;
    current = `${spec.title}: ${spec.xLabel} = ${spec.x[point]}; ${spec.series.map(s => `${s.name}: ${s.values[point] ?? "—"} ${s.unit}`).join(", ")}`;
    content = <Chart data={spec} state={state} update={update} fa={fa}/>;
  } else {
    const selected = state.selected;
    const related = selected ? reachableNodes(spec, selected, !!state.upstream) : new Set(spec.nodes.map(n => n.id));
    const { nodes, width, height } = layoutGraph(spec);
    current = selected ? `${spec.title}: ${spec.nodes.find(n=>n.id===selected)?.label} · ${[...related].map(id=>spec.nodes.find(n=>n.id===id)?.label).join(", ")}` : spec.summary;
    content = <>
      <div className="inline-visual-controls"><label>{fa ? "گره" : "Node"} <select value={selected ?? ""} onChange={e=>update({selected:e.target.value || undefined})}><option value="">{fa ? "همه" : "All"}</option>{spec.nodes.map(n=><option key={n.id} value={n.id}>{n.label}</option>)}</select></label>
      <label><input type="checkbox" checked={!!state.upstream} onChange={e=>update({upstream:e.target.checked})}/>{fa ? "پیش‌نیازها" : "Upstream"}</label></div>
      <svg className="inline-visual-graph" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={spec.direction}>
        <defs><marker id={`arrow-${visual.id}`} markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto-start-reverse"><path d="M0,0 L6,3 L0,6" fill="currentColor"/></marker></defs>
        {spec.edges.map((e,i)=>{const a=nodes.find(n=>n.id===e.from)!; const b=nodes.find(n=>n.id===e.to)!; return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y-15} stroke="currentColor" opacity={related.has(e.from)&&related.has(e.to)?1:0.18} markerEnd={`url(#arrow-${visual.id})`}><title>{e.reason}</title></line>;})}
        {nodes.map(n=><g key={n.id} opacity={related.has(n.id)?1:0.25} onClick={()=>update({selected:n.id})}><rect x={n.x-62} y={n.y-15} width="124" height="30" rx="8" fill={n.id===selected?"var(--tint,#dce7df)":"var(--md-bg,#fff)"} stroke="currentColor"/><text x={n.x} y={n.y+4} textAnchor="middle">{n.label.slice(0,19)}</text><title>{n.label}</title></g>)}
      </svg>
      <ul className="inline-visual-relations">{spec.edges.filter(e=>related.has(e.from)&&related.has(e.to)).map((e,i)=><li key={i}>{nodes.find(n=>n.id===e.from)?.label} → {nodes.find(n=>n.id===e.to)?.label} · {e.reason}</li>)}</ul>
      <p>{spec.direction}</p>
    </>;
  }
  return <section className={`inline-visual ${expanded?"inline-visual-expanded":""}`} aria-label={spec.title}>
    <header><strong>{spec.title}</strong>{Object.keys(state).length > 0 && <button type="button" onClick={reset}>{fa?"بازنشانی":"Reset"}</button>}</header>
    {content}
    <p className="inline-visual-source">{spec.kind === "scenario" ? (fa ? "وضعیت پایه: " : "Baseline: ") : ""}{spec.summary}</p>
    <p className="inline-visual-source">{spec.source.kind === "hypothetical" ? (fa?"مثال فرضی":"Hypothetical example") : spec.source.kind === "calculation" ? (fa?"محاسبه":"Calculation") : spec.source.evidence}{spec.hint ? ` · ${spec.hint}` : ""}</p>
    <details><summary>{fa?"گزینه‌ها":"Options"}</summary><div className="inline-visual-controls">
      <button onClick={()=>void navigator.clipboard.writeText(current)}>{fa?"کپی وضعیت فعلی":"Copy current state"}</button>
      {onContinue && <button onClick={()=>onContinue(current)}>{fa?"ادامه با این مقادیر":"Continue with these values"}</button>}
      <button onClick={()=>setExpanded(!expanded)}>{expanded?(fa?"بستن":"Close"):(fa?"بزرگ‌نمایی":"Expand")}</button>
    </div></details>
  </section>;
}
