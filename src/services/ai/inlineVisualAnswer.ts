import { calculateScenario, visualSchema, type InlineVisual, type VisualSpec } from "../../chat/types/inlineVisual";
import { visualIntent, visualPolicy } from "./agent/inlineVisualPolicy";

const MAX_BYTES = 64 * 1024;
type Part = { text: string } | { block: string; closed: boolean; legacy?: boolean };

type Fence = { marker: string; length: number; special: boolean; legacy?: boolean };
const openingFence = /^( {0,3})(`{3,}|~{3,})([^\n]*)$/;
const closingFence = /^ {0,3}(`{3,}|~{3,})\s*$/;
const startsSpecial = (tag: string) => /^(mocu-visual|mocu-js)(?:\s|$)/.test(tag);
const holdsPartial = (tag: string) => ["mocu-visual","mocu-js"].some(name => name.startsWith(tag));

class FenceScanner {
  parts: Part[] = [];
  plain = "";
  fence?: Fence;
  body = "";
  oversized = false;

  consume(line: string, streaming = false) {
    const value = line.replace(/\n$/, "");
    if (this.fence) {
      const match = closingFence.exec(value);
      if (match && match[1][0] === this.fence.marker && match[1].length >= this.fence.length) {
        if (this.fence.special) this.parts.push({ block: this.oversized ? "" : this.body, closed: true, legacy: this.fence.legacy });
        else this.plain += line;
        this.fence = undefined;
        this.body = "";
        this.oversized = false;
      } else if (this.fence.special) {
        if (!this.oversized && this.body.length + line.length <= MAX_BYTES) this.body += line;
        else { this.oversized = true; this.body = ""; }
      } else this.plain += line;
      return;
    }
    const opening = openingFence.exec(value);
    if (opening) {
      const tag = opening[3].trim().toLowerCase();
      const special = opening[1] === "" && startsSpecial(tag);
      if (streaming && !line.endsWith("\n") && opening[1] === "" && holdsPartial(tag)) return;
      this.fence = { marker:opening[2][0], length:opening[2].length, special, legacy:tag.startsWith("mocu-js") };
      if (special) {
        if (this.plain) this.parts.push({text:this.plain});
        this.plain = "";
      } else this.plain += line;
    } else if (!(streaming && !line.endsWith("\n") && /^[`~]{1,2}$/.test(value))) this.plain += line;
  }

  result(): Part[] {
    return [...this.parts, ...(this.fence?.special ? [{block:"",closed:false,legacy:this.fence.legacy}] : []),
      ...(this.plain ? [{text:this.plain}] : [])];
  }
}

function splitVisuals(text: string): Part[] {
  const scanner = new FenceScanner();
  for (const line of text.replace(/\r\n?/g,"\n").match(/[^\n]*\n|[^\n]+$/g) ?? []) scanner.consume(line);
  return scanner.result();
}

/** Model-stream supplies cumulative text; parse only new complete lines and preview a partial tail. */
export function createInlineVisualStream() {
  let previous = "";
  let scanner = new FenceScanner();
  let completeLength = 0;
  return (accumulated: string): string => {
    const text=accumulated.replace(/\r\n?/g,"\n");
    if (!text.startsWith(previous)) { scanner = new FenceScanner(); completeLength = 0; }
    previous=text;
    const tail=text.slice(completeLength);
    const lastNewline=tail.lastIndexOf("\n");
    if (lastNewline >= 0) {
      for (const line of tail.slice(0,lastNewline+1).match(/[^\n]*\n/g) ?? []) scanner.consume(line);
      completeLength += lastNewline + 1;
    }
    const preview=Object.assign(new FenceScanner(),scanner,{parts:[...scanner.parts]});
    preview.consume(text.slice(completeLength),true);
    const pending = /[\u0600-\u06ff]/.test(text.split("\n")[0]) ? "در حال آماده‌سازی نمایش…" : "Preparing visualization…";
    return preview.result().map(part => "text" in part ? part.text : `\n\n${pending}\n\n`).join("");
  };
}
export function hideInlineVisuals(text: string): string {
  return createInlineVisualStream()(text);
}

export function stripInlineVisuals(text: string): string {
  return splitVisuals(text).map(part => "text" in part ? part.text : "\n\n").join("").trim();
}

function fallback(spec: VisualSpec): string {
  const escape = (text: string) => text.replace(/[\\`*_{}\[\]<>#!|.$+\-=]/g, "\\$&");
  const baseline = spec.kind === "scenario"
    ? ` (${spec.controls.map(c=>`${c.label}: ${c.initial} ${c.unit}`).join(", ")}; ${calculateScenario(spec, spec.controls[0].initial).value} ${spec.unit})`
    : "";
  return escape(spec.summary + baseline);
}

export function processInlineAnswer(text: string, enabled: boolean, evidence = ""): { content: string; visuals: InlineVisual[]; invalid: boolean } {
  let content = "";
  let invalid = false;
  const visuals: InlineVisual[] = [];
  for (const part of splitVisuals(text)) {
    if ("text" in part) { content += part.text; continue; }
    if (part.legacy) continue;
    let raw: unknown;
    try { if (part.closed && new TextEncoder().encode(part.block).length <= MAX_BYTES) raw = JSON.parse(part.block); } catch { /* malformed model data */ }
    const parsed = visualSchema.safeParse(raw);
    if (!parsed.success) { invalid = true; continue; }
    const spec = parsed.data;
    if (!enabled) continue;
    const source = spec.source;
    if (source.kind === "user" || source.kind === "tool") {
      const excerpt = source.evidence;
      if (!excerpt || !evidence.includes(excerpt)) { invalid = true; continue; }
      const values = spec.kind === "chart" ? [...spec.x, ...spec.series.flatMap(s => s.values.filter(v => v !== null))] :
        spec.kind === "graph" ? spec.nodes.map(n => n.label) : [];
      if (values.some(value => !excerpt.includes(String(value)))) { invalid = true; continue; }
    }
    const readable = fallback(spec);
    content = content.trimEnd() + (content.trim() ? "\n\n" : "");
    const start = content.length;
    content += readable;
    if (enabled && visuals.length < 2) visuals.push({ id: crypto.randomUUID(), version: 1, spec, start, end: content.length, text: readable });
    content += "\n\n";
  }
  const leading = content.length - content.trimStart().length;
  return { content: content.trim(), visuals: visuals.map(v => ({ ...v, start: v.start - leading, end: v.end - leading })), invalid };
}

/** One repair attempt, with no tool access and no rewrite of existing prose. */
export async function finalizeInlineAnswer(text: string, enabled: boolean, request: string, evidence: string, repair: (prompt: string, signal: AbortSignal) => Promise<string>, signal?: AbortSignal) {
  const result = processInlineAnswer(text, enabled, evidence);
  if (!enabled || result.visuals.length || !result.content || signal?.aborted) return result;
  const intent = visualIntent(request);
  const knownValues = /\d|[۰-۹]/.test(evidence + result.content);
  const relationEvidence = /(?:depends|requires|prerequisite|پیش.?نیاز|وابسته|→|←)/i.test(evidence);
  if (!result.invalid && (!(intent.explicit || intent.strong) || !knownValues && !relationEvidence)) return result;
  try {
    const prompt = `${visualPolicy}\nRepair only if the existing answer and evidence support a visualization. Return JSON {"after": exact complete paragraph from ANSWER, "spec": one visual object} or null if insufficient. Do not rewrite any prose or invent real data.\nREQUEST:\n${request}\nEVIDENCE:\n${evidence.slice(0, 24000)}\nANSWER:\n${result.content}`;
    const deadline = AbortSignal.timeout(10000);
    const raw = await repair(prompt, signal ? AbortSignal.any([signal, deadline]) : deadline);
    if (signal?.aborted || raw.length > MAX_BYTES) return result;
    const parsed = JSON.parse(raw.trim().replace(/^```json\s*|\s*```$/g, ""));
    if (!parsed || typeof parsed.after !== "string" || !parsed.after || !parsed.spec) return result;
    const paragraphs = result.content.split("\n\n");
    if (paragraphs.filter(p => p === parsed.after).length !== 1) return result;
    const index = paragraphs.indexOf(parsed.after);
    paragraphs.splice(index + 1, 0, "```mocu-visual\n" + JSON.stringify(parsed.spec) + "\n```");
    const repaired = processInlineAnswer(paragraphs.join("\n\n"), enabled, evidence);
    return repaired.visuals.length ? repaired : result;
  } catch { return result; }
}
