import { z } from "zod";

const label = z.string().trim().min(1).max(240).refine(value => !/[<>\r\n]/.test(value) && !/(?:https?:\/\/|file:\/\/|javascript:|mocu-interactive-js:)/i.test(value));
const number = z.number().finite().min(-1e12).max(1e12);
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/);
const base = {
  version: z.literal(1),
  title: label,
  summary: label,
  hint: label.optional(),
  source: z.strictObject({
    kind: z.enum(["hypothetical", "calculation", "user", "tool"]),
    evidence: z.string().trim().min(1).max(8192).optional(),
  }),
};
const series = z.strictObject({ name: label, unit: label, values: z.array(number.nullable()).min(1).max(500) });
const chart = z.strictObject({
  ...base, kind: z.literal("chart"),
  type: z.enum(["line", "bar", "scatter"]),
  xLabel: label,
  x: z.array(z.union([number, label])).min(1).max(500),
  series: z.array(series).min(1).max(4),
});
const graph = z.strictObject({
  ...base, kind: z.literal("graph"),
  direction: label,
  nodes: z.array(z.strictObject({ id, label })).min(1).max(30),
  edges: z.array(z.strictObject({ from: id, to: id, reason: label })).max(60),
});
const control = z.strictObject({ id, label, unit: label, min: number, max: number, step: number.positive(), initial: number });
const parameter = z.union([number, id]);
const scenario = z.strictObject({
  ...base, kind: z.literal("scenario"),
  controls: z.array(control).min(1).max(3),
  unit: label,
  compute: z.discriminatedUnion("operation", [
    z.strictObject({ operation: z.literal("accumulation"), input: id, capacity: parameter, steps: z.number().int().min(1).max(499), initial: parameter }),
    z.strictObject({ operation: z.literal("percentage"), input: id, base: parameter }),
    z.strictObject({ operation: z.literal("cost"), input: id, fixed: parameter, variable: parameter }),
  ]),
  expected: number,
});
export const visualSchema = z.discriminatedUnion("kind", [chart, graph, scenario]).superRefine((spec, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  if (spec.kind === "chart") {
    if (spec.x.length * spec.series.length > 500 || spec.series.some(s => s.values.length !== spec.x.length || s.unit !== spec.series[0].unit)) fail("Series lengths, units or point limit");
    if (new Set(spec.series.map(s => s.name)).size !== spec.series.length) fail("Duplicate series");
    if (spec.type !== "bar" && (spec.x.some(x => typeof x !== "number") || (spec.type === "line" && spec.x.some((x, i) => i > 0 && Number(x) <= Number(spec.x[i - 1]))))) fail("Invalid numeric axis");
  }
  if (spec.kind === "graph") {
    const ids = new Set(spec.nodes.map(n => n.id));
    if (ids.size !== spec.nodes.length || spec.edges.some(e => !ids.has(e.from) || !ids.has(e.to))) fail("Invalid graph endpoints");
  }
  if (spec.kind === "scenario") {
    const operation = spec.compute;
    const refs = Object.entries(operation).filter(([key, value]) => key !== "operation" && typeof value === "string").map(([,value]) => value);
    const ids = new Set(spec.controls.map(c => c.id));
    if (ids.size !== spec.controls.length || refs.some(ref => !ids.has(String(ref))) || spec.controls.some(c =>
      !refs.includes(c.id) || c.min >= c.max || c.initial < c.min || c.initial > c.max ||
      Math.abs((c.initial - c.min) / c.step - Math.round((c.initial - c.min) / c.step)) > 1e-7 ||
      Math.abs((c.max - c.min) / c.step - Math.round((c.max - c.min) / c.step)) > 1e-7)) {
      fail("Invalid or unused control"); return;
    }
    const minimum = (param: number | string) => typeof param === "number" ? param : spec.controls.find(c => c.id === param)!.min;
    if (operation.operation === "accumulation" && [operation.input, operation.capacity, operation.initial].some(param => minimum(param) < 0)) {
      fail("Negative accumulation input"); return;
    }
    const baseline = Object.fromEntries(spec.controls.map(c => [c.id,c.initial]));
    let cases: Record<string,number>[] = [{}];
    for (const c of spec.controls) cases = cases.flatMap(current => [c.initial,c.min,c.max,(c.min+c.max)/2].map(value => ({...current,[c.id]:value})));
    for (const values of cases) {
      const result = calculateScenario(spec, values);
      if (!Number.isFinite(result.value) || Math.abs(result.value) > 1e15) fail("Invalid calculation range");
    }
    if (Math.abs(calculateScenario(spec, baseline).value - spec.expected) > 1e-7 * Math.max(1, Math.abs(spec.expected))) fail("Inconsistent baseline");
  }
});
export type VisualSpec = z.infer<typeof visualSchema>;
export type ScenarioSpec = Extract<VisualSpec, { kind: "scenario" }>;

export interface InlineVisual {
  id: string;
  version: 1;
  spec: VisualSpec;
  start: number;
  end: number;
  text: string;
}

export function calculateScenario(spec: ScenarioSpec, input: number | Record<string, number>): { value: number; points: number[] } {
  const values = { ...Object.fromEntries(spec.controls.map(c => [c.id,c.initial])), ...(typeof input === "number" ? {[spec.controls[0].id]:input} : input) };
  const param = (value: number | string) => typeof value === "number" ? value : values[value];
  const compute = spec.compute;
  const amount = param(compute.input);
  if (compute.operation === "percentage") return { value: param(compute.base) * (1 + amount / 100), points: [] };
  if (compute.operation === "cost") return { value: param(compute.fixed) + param(compute.variable) * amount, points: [] };
  const points = [param(compute.initial)];
  for (let i = 0; i < compute.steps; i++) points.push(Math.max(0, points[i] + amount - param(compute.capacity)));
  return { value: points[points.length - 1], points };
}

export function reachableNodes(spec: Extract<VisualSpec, { kind: "graph" }>, start: string, upstream: boolean): Set<string> {
  const seen = new Set([start]);
  const pending = [start];
  while (pending.length) {
    const node = pending.pop()!;
    for (const edge of spec.edges) {
      const from = upstream ? edge.to : edge.from;
      const to = upstream ? edge.from : edge.to;
      if (from === node && !seen.has(to)) { seen.add(to); pending.push(to); }
    }
  }
  return seen;
}

export function validatedVisuals(content: string, raw: unknown): InlineVisual[] {
  if (!Array.isArray(raw)) return [];
  const output: InlineVisual[] = [];
  for (const item of raw.slice(0, 2)) {
    if (!item || item.version !== 1 || typeof item.id !== "string" || !/^[a-zA-Z0-9-]{1,64}$/.test(item.id) || !Number.isInteger(item.start) || !Number.isInteger(item.end) ||
      item.start < 0 || item.end <= item.start || typeof item.text !== "string" || content.slice(item.start, item.end) !== item.text ||
      raw.slice(0,2).some(other => other && other !== item && (other.id === item.id || other.start < item.end && item.start < other.end))) continue;
    const parsed = visualSchema.safeParse(item.spec);
    if (parsed.success && new TextEncoder().encode(JSON.stringify(parsed.data)).length <= 64 * 1024) output.push({ id: item.id, version: 1, start: item.start, end: item.end, text: item.text, spec: parsed.data });
  }
  return output;
}

/** Collapse cycles into the same layer and preserve node order within each layer. */
export function layoutGraph(spec: Extract<VisualSpec, { kind: "graph" }>) {
  const component = new Map<string,string>();
  for (const node of spec.nodes) {
    if (component.has(node.id)) continue;
    const downstream = reachableNodes(spec,node.id,false);
    const upstream = reachableNodes(spec,node.id,true);
    for (const member of downstream) if (upstream.has(member)) component.set(member,node.id);
  }
  const layers = new Map([...new Set(component.values())].map(id => [id,0]));
  for (let pass=0; pass<layers.size; pass++) {
    for (const edge of spec.edges) {
      const from=component.get(edge.from)!;
      const to=component.get(edge.to)!;
      if (from !== to) layers.set(to,Math.max(layers.get(to)!, layers.get(from)!+1));
    }
  }
  const rows = new Map<number,number>();
  const nodes=spec.nodes.map(node => {
    const layer=layers.get(component.get(node.id)!)!;
    const row=rows.get(layer) ?? 0;
    rows.set(layer,row+1);
    return {...node,x:72+layer*170,y:32+row*58};
  });
  return {nodes, width:144+Math.max(...layers.values())*170,height:64+(Math.max(...rows.values())-1)*58};
}
