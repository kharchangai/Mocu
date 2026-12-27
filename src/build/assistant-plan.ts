import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import type { BuildRun } from './run-history';
import { loadSystems } from './storage';
import { graphSnapshot } from './assistant-graph';

const stepStatus = z.enum(['pending','working','done','blocked']);
type PlanStep = { id:string; title:string; status:z.infer<typeof stepStatus>; note?:string };
export type BuildPlan = { title:string; steps:PlanStep[] };
export type BuildRunLink = { systemId:string; id:string; status:BuildRun['status'] };

export function buildPlanSession(options: {
  selectedId?:string;
  runRequested?:boolean;
  onPlan?: (plan:BuildPlan) => void;
  onTarget:(id:string) => void;
  onRun?: (run:BuildRunLink) => void;
}) {
  let plan: BuildPlan | undefined;
  let targetId: string | undefined;
  let blocked: string | undefined;
  let executionRequired = options.runRequested ?? false;
  const saved = new Set<string>();
  const verified = new Map<string, string>();
  const runs = new Map<string, BuildRunLink & { snapshot:string; error?:string }>();

  function currentWorkflow() {
    const systems = loadSystems();
    const graph = systems.find(system => system.id === (targetId ?? options.selectedId));
    return graph ? {graph,snapshot:graphSnapshot(graph,systems),run:runs.get(graph.id)} : undefined;
  }

  function pending() {
    if (blocked || (!plan && !executionRequired && !saved.size)) return undefined;
    const current = currentWorkflow();
    if (!current) {
      if (plan || executionRequired) return 'Create or select the main saved workflow.';
      return undefined;
    }
    const {graph,snapshot,run} = current;
    if ((plan || saved.has(graph.id)) && verified.get(graph.id) !== snapshot) {
      return 'Validate the current revision of the main workflow and resolve validation errors before finishing.';
    }
    if (executionRequired && (run?.status !== 'completed' || run.snapshot !== snapshot)) {
      if (run && run.snapshot === snapshot && run.status !== 'completed') {
        return `Run ${run.id} ended as ${run.status}${run.error ? ': ' + run.error.slice(0,500) : ''}. Inspect this run. Retry only after correcting a cause or confirming a transient failure, and only when safe. Otherwise report the concrete blocker.`;
      }
      return 'Execution was requested but the current main workflow has no successful run. Run with appropriate input or report a concrete blocker.';
    }
    return undefined;
  }

  function outstanding() {
    return plan?.steps.filter(step => step.status !== 'done').map(step =>
      step.title + (step.note ? ': ' + step.note : '')).join('; ') || undefined;
  }

  function target(id:string) {
    if (targetId === id) return;
    targetId = id;
    options.onTarget(id);
    const run = runs.get(id);
    if (run) options.onRun?.(run);
  }

  return {
    tool:tool(({action,title,steps,stepId,status,note,systemId,runRequested}) => {
      if (action === 'start') {
        if (plan) throw new Error('A plan already exists. Use update to report progress.');
        if (!title || !steps?.length) throw new Error('Provide a title and concrete milestones.');
        if (new Set(steps.map(step => step.id)).size !== steps.length) throw new Error('Milestone IDs must be unique.');
        plan = {title, steps:steps.map(step => ({...step,status:'pending'}))};
        executionRequired ||= runRequested ?? false;
      } else if (action === 'update') {
        if (!plan || !status || !plan.steps.some(step => step.id === stepId)) throw new Error('Provide a known step ID and status.');
        if (status === 'blocked' && !note) throw new Error('State the prerequisite or failure blocking this milestone.');
        plan = {...plan,steps:plan.steps.map(step => step.id === stepId ? {...step,status,note} : step)};
      } else if (action === 'target') {
        if (!systemId || !loadSystems().some(system => system.id === systemId)) throw new Error('Provide the exact saved ID of the main workflow.');
        target(systemId);
      } else {
        if (!note) throw new Error('State the remaining blocker and what is needed to proceed.');
        blocked = note;
      }
      if (plan) options.onPlan?.(plan);
      return JSON.stringify({plan,targetId,blocked,executionRequired});
    }, {
      name:'track_build_plan',
      description:'For a complex build, start a short plan before editing and update real milestones as work progresses. Mark runRequested only if the user asks for execution. Use target to identify the main workflow when using subworkflows. Use blocked only when a concrete missing prerequisite or execution failure prevents completion after reasonable attempts.',
      schema:z.object({action:z.enum(['start','update','target','blocked']), title:z.string().trim().min(1).max(200).optional(),
        steps:z.array(z.object({id:z.string().trim().min(1).max(80),title:z.string().trim().min(1).max(200)})).min(1).max(12).optional(),
        stepId:z.string().optional(),status:stepStatus.optional(),note:z.string().trim().min(1).max(500).optional(),
        systemId:z.string().optional(),runRequested:z.boolean().optional() }),
    }),
    target,
    currentTarget: () => targetId ?? options.selectedId,
    saved(id:string) {
      saved.add(id);
      if (!targetId) target(options.selectedId && loadSystems().some(system => system.id === options.selectedId)
        ? options.selectedId : id);
    },
    verified(id:string,snapshot:string) {
      verified.set(id,snapshot);
    },
    ran(record:BuildRun,snapshot:string) {
      const run = {id:record.id,systemId:record.graph.id,status:record.status,snapshot,error:record.error};
      runs.set(run.systemId,run);
      if (!targetId) target(run.systemId);
      else if (targetId === run.systemId) options.onRun?.(run);
    },
    pending,
    outstanding,
    reconcile() {
      const remaining = outstanding();
      if (!blocked && remaining) return `Reconcile these open milestones from confirmed results: ${remaining}. Update completed items, do only genuinely unfinished work, or report what could not be verified. Do not repeat completed edits or runs to clear the checklist.`;
      return undefined;
    },
    stopped(reason:string) {
      const current = currentWorkflow();
      const remaining = pending();
      return [
        reason,
        saved.size ? `Graph changes saved in ${saved.size} workflow(s).` : '',
        current && verified.get(current.graph.id) === current.snapshot ? 'The current main graph passed static validation.' : '',
        current?.run ? `Run ${current.run.id}: ${current.run.status}.${current.run.snapshot !== current.snapshot ? ' This run used an earlier revision.' : ''}` : '',
        remaining ? 'Remaining verification: ' + remaining : '',
      ].filter(Boolean).join('\n\n');
    },
    blocker: () => blocked,
  };
}
