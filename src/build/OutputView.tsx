import { useState } from 'react';
import { Copy } from 'lucide-react';
import type { BuildRun } from './run-history';

function Fields({ value, depth = 0 }: { value: unknown; depth?: number }) {
  if (value === null || typeof value !== 'object' || depth >= 5)
    return <span dir="auto">{typeof value === 'string' ? value : JSON.stringify(value)}</span>;
  const entries = Object.entries(value);
  if (!entries.length) return <span>{Array.isArray(value) ? '[]' : '{}'}</span>;
  return <dl>{entries.map(([key, child]) => <div key={key}>
    <dt>{Array.isArray(value) ? Number(key) + 1 : key}</dt>
    <dd><Fields value={child} depth={depth + 1} /></dd>
  </div>)}</dl>;
}

export function OutputView({ text }: { text: string }) {
  const [raw, setRaw] = useState(false);
  const [copy, setCopy] = useState('Copy');
  let value: unknown = text;
  try {
    const data = JSON.parse(text);
    value = data?.jsonrpc && data.result?.output !== undefined ? data.result.output : data;
  } catch { /* Plain text and truncated logs stay readable. */ }
  return <section className="build-output">
    <div className="build-row">
      {value !== text && <button aria-pressed={raw} onClick={() => setRaw(!raw)}>{raw ? 'Preview' : 'Raw'}</button>}
      <button onClick={async () => {
        try {
          await navigator.clipboard.writeText(raw ? text : typeof value === 'string' ? value : JSON.stringify(value, null, 2));
          setCopy('Copied');
        } catch { setCopy('Copy failed'); }
        setTimeout(() => setCopy('Copy'), 1600);
      }}><Copy size={13}/>{copy}</button>
    </div>
    {raw ? <pre>{text}</pre> : <Fields value={text ? value : 'No output'} />}
  </section>;
}

export function RunSteps({ run }: { run: BuildRun }) {
  return <div className="build-steps">{run.graph.nodes.map(step => {
    const trace = run.steps[step.id];
    if (!trace) return null;
    return <details key={run.id + step.id} open={trace.status === 'error'}>
      <summary><b data-state={trace.status}>{trace.status}</b> {step.title}</summary>
      {trace.error && <p role="alert">{trace.error}</p>}
      {trace.input !== undefined && <details><summary>Input</summary><OutputView text={trace.input}/></details>}
      {trace.output !== undefined && <OutputView text={trace.output}/>}
      {trace.branch && <p>Active output · {trace.branchLabel ?? trace.branch}</p>}
      {trace.decision && <details><summary>Decision result</summary><OutputView text={trace.decision}/></details>}
      {trace.beforeCall && <details><summary>Sent to calls</summary><OutputView text={trace.beforeCall}/></details>}
      {trace.returned && <details><summary>Returned to caller</summary><OutputView text={trace.returned}/></details>}
      {trace.tools?.map(tool => <details key={tool.id}><summary>{tool.name} · {tool.status}</summary><OutputView text={tool.output ?? 'No output recorded.'}/></details>)}
    </details>;
  })}</div>;
}
