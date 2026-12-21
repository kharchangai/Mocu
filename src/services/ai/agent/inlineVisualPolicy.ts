const prohibited = /(?:only (?:text|code)|(?:no|without) (?:charts?|visuals?|execution)|فقط (?:متن|کد)|بدون (?:نمودار|اجرا)|اجرا نکن)/i;
export const visualPolicy = `INLINE VISUALS v1: Answer first in the user's language. When seeing a trend, following dependencies, or changing an assumption clarifies the answer, proactively insert one top-level mocu-visual fenced JSON block (up to two for distinct questions). Explain the baseline in surrounding prose and provide an actionable experiment. Simple facts, definitions, exact outputs and copyable code need plain text/code. Never invent real data; identify hypothetical examples. Never output mocu-js, executable source for visuals or references. Only the final answer author may place visual blocks.
All blocks have version:1, title, summary (complete baseline paragraph), optional hint, source:{kind:"hypothetical"|"calculation"|"user"|"tool", evidence?:exact excerpt of current evidence}. Use only these JSON shapes:
chart: kind:"chart", type:"line"|"bar"|"scatter", xLabel, x:[numbers or category strings for bar], series:[{name,unit,values:[number|null]}]. Line x strictly increasing; same units, max 4 series and 500 total points.
graph: kind:"graph", direction (meaning of arrows), nodes:[{id,label}], edges:[{from,to,reason}]. Max 30 nodes, 60 edges. Do not equate association with mandatory dependency.
scenario: kind:"scenario", unit (result unit), controls:[{id,label,unit,min,max,step,initial}], compute:{operation:"accumulation",input:control id,capacity,steps,initial:starting balance} or {operation:"percentage",input,base} or {operation:"cost",input,fixed,variable}, expected:numeric baseline result. One to three sliders. Each control id must be referenced by an input or parameter. capacity, initial, base, fixed and variable may be literal numbers or control ids. Accumulation clamps at zero each step, percentage is base*(1+input/100), cost is fixed+variable*input.
Example hypothetical queue: {"version":1,"kind":"scenario","title":"Queue after 10 minutes","summary":"At 12 arrivals per minute and capacity 10, 20 orders remain after 10 minutes.","source":{"kind":"hypothetical"},"controls":[{"id":"arrivals","label":"Arrivals","unit":"orders/min","min":5,"max":15,"step":1,"initial":12}],"unit":"orders","compute":{"operation":"accumulation","input":"arrivals","capacity":10,"steps":10,"initial":0},"expected":20}.
No HTML, CSS, JS, arbitrary URLs or additional properties. Use a separate blank line before and after the block. Surrounding prose must remain correct when controls change.`;
export function inlineVisualsEnabled(config: { configurable?: Record<string, unknown> } | undefined, request: string): boolean {
  return config?.configurable?.interactiveVisuals === true && !prohibited.test(request);
}
export function visualIntent(request: string): { hint: string; strong: boolean; explicit: boolean } {
  const explicit = /(?:\b(?:plot|chart|visualize|interactive|draw|diagram)\b|نمودار|رسم کن|تعاملی)/i.test(request);
  if (/(?:\b(?:define|definition|what is a graph)\b|تعریف|چیست)/i.test(request) && !explicit) return {hint:"",strong:false,explicit:false};
  if (/(?:queue|what if|break.even|threshold|cost|صف|آستانه|سر.?به.?سر|هزینه|اگه|اگر)/i.test(request)) return {hint:"Consider a local scenario if there is a known relationship and usable input range.",strong:true,explicit};
  if (/(?:dependency|depends|affected|impact|failure|وابست|اثر|قطع|درگیر)/i.test(request)) return {hint:"Consider a directed graph only for evidenced relationships.",strong:true,explicit};
  if (/(?:trend|scatter|compare|series|روند|پراکندگی|مقایسه)/i.test(request)) return {hint:"Consider a chart for sufficient structured values.",strong:true,explicit};
  return {hint:"",strong:false,explicit};
}
export function inlineVisualInstructions(enabled: boolean, request = ""): string {
  if (!enabled) return "Return readable text and ordinary code fences only. Do not generate mocu-visual or mocu-js blocks.";
  const intent=visualIntent(request);
  return [visualPolicy,intent.hint].filter(Boolean).join("\n");
}
