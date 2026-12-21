import { describe, expect, it, vi } from "vitest";
import { calculateScenario, reachableNodes, visualSchema, validatedVisuals, type ScenarioSpec } from "../../chat/types/inlineVisual";
import { createInlineVisualStream, finalizeInlineAnswer, hideInlineVisuals, processInlineAnswer, stripInlineVisuals } from "./inlineVisualAnswer";
import { inlineVisualsEnabled } from "./agent/inlineVisualPolicy";

const queue: ScenarioSpec = {
  version: 1, kind: "scenario", title: "صف سفارش", summary: "در ده دقیقه ۲۰ سفارش باقی می‌ماند.",
  source: { kind: "hypothetical" }, controls: [{ id: "arrivals", label: "ورودی", unit: "سفارش در دقیقه", min: 5, max: 15, step: 1, initial: 12 }],
  unit: "سفارش", compute: { operation: "accumulation", input: "arrivals", capacity: 10, steps: 10, initial: 0 }, expected: 20,
};
const block = (value: unknown) => "```mocu-visual\n" + JSON.stringify(value) + "\n```";
describe("inline visual answer", () => {
  it.each([[8,0],[10,0],[12,20],[15,50]])("computes queue %s → %s", (input, expected) => {
    expect(calculateScenario(queue,input).value).toBe(expected);
  });
  it("preserves UTF-16 offsets, ordinary code and two ordered displays", () => {
    const text = "  😀 فارسی\r\n\r\n" + block(queue) + "\r\n\r\nNext\r\n\r\n" + block(queue) + "\r\n\r\n```js\n42\n```";
    const result = processInlineAnswer(text,true);
    expect(result.visuals).toHaveLength(2);
    expect(result.content).not.toContain("mocu-visual");
    expect(result.content).toContain("```js\n42\n```");
    expect(validatedVisuals(result.content,result.visuals)).toHaveLength(2);
    expect(validatedVisuals("!" + result.content,result.visuals)).toHaveLength(0);
  });
  it("redacts every partial boundary, malformed, oversized and unfinished bodies", () => {
    const text = "Before\n\n"+block(queue)+"\n\nAfter";
    const stream = createInlineVisualStream();
    for (let i=0;i<text.length;i++) {
      const shown = stream(text.slice(0,i));
      expect(shown).toBe(hideInlineVisuals(text.slice(0,i)));
      expect(shown).not.toContain("mocu-visual");
      expect(shown).not.toContain('"version"');
      expect(shown).not.toContain('"source"');
    }
    expect(stream("Corrected answer")).toBe("Corrected answer");
    expect(processInlineAnswer("Before\n\n```mocu-visual\n{bad",true).content).toBe("Before");
    expect(processInlineAnswer(block({ ...queue, summary:"a".repeat(70000) }),true).visuals).toEqual([]);
    expect(processInlineAnswer(block({ ...queue, version:2 }),true).visuals).toEqual([]);
    expect(stripInlineVisuals("Before\n\n```mocu-js\nsecret\n```")).toBe("Before");
  });
  it("treats a nested example as ordinary code", () => {
    const nested = "````markdown\n"+block(queue)+"\n````";
    expect(processInlineAnswer(nested,true).content).toBe(nested);
    expect(processInlineAnswer(nested,true).visuals).toEqual([]);
  });
  it("rejects inconsistent baseline, invalid step, and source without evidence", () => {
    expect(visualSchema.safeParse({...queue,expected:21}).success).toBe(false);
    expect(visualSchema.safeParse({...queue,controls:[{...queue.controls[0],step:0}]}).success).toBe(false);
    expect(processInlineAnswer(block({...queue,source:{kind:"user",evidence:"missing"}}),true,"other").visuals).toHaveLength(0);
  });
  it("handles cyclic and reversed graph paths", () => {
    const graph = visualSchema.parse({ version:1,kind:"graph",title:"Service",summary:"Dependencies",source:{kind:"hypothetical"},direction:"Prerequisite to consumer",
      nodes:["a","b","c","d"].map(id=>({id,label:id})), edges:[{from:"a",to:"b",reason:"uses"},{from:"b",to:"a",reason:"uses"},{from:"b",to:"c",reason:"uses"}] });
    if(graph.kind!=="graph") throw Error("wrong kind");
    expect([...reachableNodes(graph,"a",false)].sort()).toEqual(["a","b","c"]);
    expect([...reachableNodes(graph,"a",true)].sort()).toEqual(["a","b"]);
    expect(visualSchema.safeParse({...graph,edges:[{from:"a",to:"missing",reason:"uses"}]}).success).toBe(false);
  });
  it("rejects mismatched chart units and unsorted line axes; permits gaps", () => {
    const chart = {version:1,kind:"chart",title:"Trend",summary:"Trend",source:{kind:"hypothetical"},type:"line",xLabel:"time",x:[0,1,2],series:[{name:"A",unit:"orders",values:[0,null,1]}]};
    expect(visualSchema.safeParse(chart).success).toBe(true);
    expect(visualSchema.safeParse({...chart,x:[0,2,1]}).success).toBe(false);
    expect(visualSchema.safeParse({...chart,series:[...chart.series,{name:"B",unit:"money",values:[0,1,2]}]}).success).toBe(false);
  });
  it("permits one repair attempt without rewriting prose", async () => {
    const repair=vi.fn(async()=>JSON.stringify({after:"Answer",spec:queue}));
    const result=await finalizeInlineAnswer("Answer",true,"plot 12","12",repair);
    expect(repair).toHaveBeenCalledTimes(1);
    expect(result.content.startsWith("Answer\n\n")).toBe(true);
    expect(result.visuals).toHaveLength(1);
    await finalizeInlineAnswer("Answer",false,"plot 12","12",repair);
    expect(repair).toHaveBeenCalledTimes(1);
  });
  it("requires interactive destination and respects code-only requests", () => {
    expect(inlineVisualsEnabled(undefined,"show chart")).toBe(false);
    expect(inlineVisualsEnabled({configurable:{interactiveVisuals:true}},"فقط کد")).toBe(false);
    expect(inlineVisualsEnabled({configurable:{interactiveVisuals:true}},"why does the queue grow?")).toBe(true);
  });
});
