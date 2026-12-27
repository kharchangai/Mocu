import { resolveNodeInput, type Node, type Edge, type System } from './graph';
import { diagnosticText, type BuildRun, type BuildRunStep } from './graph-trace';
import { evaluate, routeMatches } from '../../build/conditions';
import { renderInputTemplate, upstreamNodes } from '../../build/input-template';
import { throwIfAborted } from '../../services/ai/agent/abort';
import type { Decision } from './decision-contract';

export interface GraphAdapter {
  validate(system: System): Node[];
  sequential?:boolean;
  invoke(node: Node, input: unknown): Promise<unknown>;
  decide(config: Decision | undefined, input: unknown, node:Node): Promise<{ branch: string; label: string; answer: unknown }>;
  save(trace: BuildRun): void;
  diagnostic?: typeof diagnosticText;
  restore?: (nodeId: string) => {step: BuildRunStep; value: unknown} | undefined;
  checkpoint?: (nodeId: string, step: BuildRunStep, value: unknown) => Promise<void>;
}
export async function runGraph(
  system: System, input: unknown, signal: AbortSignal, trace: BuildRun,
  onNode: (id: string, state: 'running' | 'done' | 'error' | 'skipped', value?: unknown) => void,
  adapter: GraphAdapter, triggerNode?: string,
  { overrideInput = false }: { overrideInput?: boolean } = {},
): Promise<unknown> {
  const order = adapter.validate(system);
  const describe = adapter.diagnostic ?? diagnosticText;
  const results = new Map<string, unknown>();
  const pending = new Map<string, Promise<void>>();
  for (const node of order) {
    const incoming = system.edges.filter((edge) => edge.kind === 'flow' && edge.to === node.id);
    const step=runStep(node,incoming);
    pending.set(node.id,step);
    if(adapter.sequential)await step;
  }
  const settled = await Promise.allSettled(pending.values());
  throwIfAborted(signal);
  const failed = settled.find((result) => result.status === 'rejected');
  if (failed?.status === 'rejected') throw failed.reason;
  const sinks = order.filter(({ id }) => results.has(id) && !system.edges.some(({ from, kind }) => kind === 'flow' && from === id));
  if (!sinks.length) return null;
  return sinks.length === 1 ? results.get(sinks[0].id) : sinks.map(({ id, title }) => ({ id, title, output: results.get(id) }));

  async function runStep(node: Node, incoming: Edge[]) {
    trace.steps[node.id] = { status: 'running' };
    const step = trace.steps[node.id];
    try {
      await Promise.all(incoming.map(({ from }) => pending.get(from)));
      throwIfAborted(signal);
    } catch (error) {
      trace.steps[node.id] = { status: signal.aborted ? 'cancelled' : 'blocked',
        error: error instanceof Error ? error.message : String(error) };
      throw error;
    }
    const active = incoming.filter(edge => results.has(edge.from) &&
      routeMatches(edge, results.get(edge.from), trace.steps[edge.from]?.branch));
    const calls = system.edges.filter(edge => edge.kind === 'call' && edge.from === node.id);
    if ((triggerNode && node.kind==='input' && node.ref==='trigger' && node.id!==triggerNode) || (incoming.length && !active.length)) {
      skip(node.id);
      for (const edge of calls) skip(edge.to);
      return;
    }
    const restored = adapter.restore?.(node.id);
    if (restored) {
      trace.steps[node.id] = restored.step;
      for (const edge of calls) {
        const child=adapter.restore?.(edge.to);
        if(child) trace.steps[edge.to]=child.step;
      }
      results.set(node.id, restored.value);
      onNode(node.id, 'done', restored.value);
      return;
    }
    onNode(node.id, 'running');
    try {
      const runInput = (node.kind === 'input' || incoming.length === 0) && (typeof input !== 'string' || input.trim()) ? input : undefined;
      const useRequest = overrideInput && node.kind === 'input';
      let value = useRequest ? input : resolveNodeInput(node, active, results, runInput);
      if (!useRequest && node.input?.trim()) {
        value = renderInputTemplate(node.input, value, input, results, new Set(upstreamNodes(system, node.id).map(n => n.id)));
      }
      step.input = describe(value);
      const original = value;
      value = await invoke(node, value);
      const first = value;
      const chosen = calls.filter(edge => routeMatches(edge, first));
      for (const edge of calls) if (!chosen.includes(edge)) skip(edge.to);
      if (chosen.length) {
        step.beforeCall = describe(first);
        const replies = new Map<string, unknown>();
        const executeCall=async(edge:Edge)=>{
          const child = system.nodes.find(n => n.id === edge.to)!;
          const checkpoint=adapter.restore?.(child.id);
          if(checkpoint){
            trace.steps[child.id]=checkpoint.step;
            replies.set(child.id,checkpoint.value);
            onNode(child.id,'done',checkpoint.value);
            return;
          }
          const childStep = trace.steps[child.id] = { status: 'running' as const };
          onNode(child.id, 'running');
          try {
            let args = resolveNodeInput(child, [edge], new Map([[node.id, first]]), undefined);
            if (child.input?.trim()) {
              args = renderInputTemplate(child.input, args, input, new Map([...results, [node.id, first]]),
                new Set(upstreamNodes(system, child.id).map(n => n.id)));
            }
            trace.steps[child.id].input = describe(args);
            const reply = await invoke(child, args);
            replies.set(child.id, reply);
            Object.assign(childStep, { status: 'done', output: describe(reply) });
            if(adapter.checkpoint) await adapter.checkpoint(child.id,childStep,reply);
            onNode(child.id, 'done', reply);
          } catch (error) {
            Object.assign(childStep, { status: signal.aborted ? 'cancelled' : 'error', error: String(error) });
            onNode(child.id, 'error', String(error));
            throw error;
          }
        };
        if(adapter.sequential){
          for(const edge of chosen)await executeCall(edge);
        }else{
          const outcomes=await Promise.allSettled(chosen.map(executeCall));
          const failed=outcomes.find(result=>result.status==='rejected');
          if(failed?.status==='rejected')throw failed.reason;
        }
        const returned = resolveNodeInput({ ...node, inputFields: undefined }, chosen.map(edge => ({
          from: edge.to, to: node.id, kind: 'flow', field: edge.returnField, outputPath: edge.returnPath,
        })), replies, undefined);
        const resume = node.kind === 'agent'
          ? { instruction: 'Continue the original task using these returned results. Produce the final output.', original, first, returned }
          : returned;
        step.returned = describe(resume);
        value = await invoke(node, resume);
      }
      results.set(node.id, value);

      step.status = 'done';
      step.output = describe(value);
      if (adapter.checkpoint) await adapter.checkpoint(node.id, step, value);
      adapter.save(trace);
      onNode(node.id, 'done', value);
    } catch (error) {
      step.status = signal.aborted ? 'cancelled' : 'error';
      step.error = describe(error instanceof Error ? error.message : error);
      adapter.save(trace);
      onNode(node.id, 'error', error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  function skip(id: string) {
    trace.steps[id] = { status: 'skipped' };
    onNode(id, 'skipped');
  }

  async function invoke(node: Node, value: unknown): Promise<unknown> {
    throwIfAborted(signal);
    if (node.kind === 'decision') {
      const result = await adapter.decide(node.decision, value, node);
      const step = trace.steps[node.id];
      step.branch = result.branch;
      step.branchLabel = result.label;
      step.decision = describe(result.answer);
      if (node.decision?.includeResult) value = { input: value, decision: result.answer, branch: result.branch, label: result.label };
    } else if (node.kind === 'condition') {
      trace.steps[node.id].branch = evaluate(node, value) ? 'yes' : 'no';
    } else if (node.kind !== 'input') {
      value = await adapter.invoke(node, value);
    }
    throwIfAborted(signal);
    return value;
  }
}
