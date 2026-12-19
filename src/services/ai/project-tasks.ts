import type { AgentToolActivity } from '../../chat/services/toolActivity';

type State = 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';
export type Job = {
  automation?: {rule:import('../../triggers/types').Rule;event:import('../../triggers/types').Signal};
  tool: string; args: Record<string, unknown>; required: boolean;
  runId?: string; status: State; output?: string; log: AgentToolActivity[]; label?: string;
};
export type Task = {
  trigger?:boolean; consumedEvent?:string;
  id: string; chat: string; path: string; title: string; request: string; snapshot: string;
  model: string; agents: string[]; extensions: string[]; servers: string[];
  policy: 'none' | 'all' | 'any' | 'required' | 'each';
  followUp: string; jobs: Job[]; started: number; paused?: boolean;
  notified?: boolean; cancelled?: boolean; reporting?: boolean; error?: string; consumed: number[];
  reports: { text: string; delivered?: boolean }[];
};
let loading: Promise<typeof import('./project-agent')> | undefined;
function runtime() {
  return loading ??= import('./project-agent').catch(e => { loading = undefined; throw e; });
}
const key = 'mocu.project.tasks.v1';
function restore(): Task[] {
  try {
    const saved: Task[] = JSON.parse(localStorage.getItem(key) || '[]');
    for (const task of saved) {
      if (task.reporting) task.error = 'Report interrupted. Resume to continue.';
      task.reporting = false;
      for (const job of task.jobs) if (job.status === 'running') job.status = 'interrupted';
    }
    return saved;
  } catch { return []; }
}
let tasks = restore();
const listeners = new Set<() => void>();
const live = new Map<string, string>();
const controllers = new Map<string, AbortController>();
export let storageWarning = false;
export const readTasks = () => tasks;
export function subscribeTasks(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export function publish(save = true) {
  tasks = [...tasks];
  if (save) {
    try { localStorage.setItem(key, JSON.stringify(tasks)); storageWarning = false; }
    catch { storageWarning = true; }
  }
  listeners.forEach(fn => fn());
}
const scope = (path: string, chat: string) => JSON.stringify([path.trim(), chat]);
const busyChats = new Set<string>();
export function syncDiscussion(t: Task, messages: {role:string;content:string}[], busy:boolean) {
  const id = scope(t.path,t.chat);
  live.set(id, messages.slice(-30).map(m => m.role+' '+m.content).join('\n').slice(-32000));
  if (busy) busyChats.add(id);
  else {
    busyChats.delete(id);
    if (ready(t).length) setTimeout(() => void check(t), 50);
  }
}
export function ready(t: Task) {
  if (t.paused || t.cancelled || t.reporting || t.error || t.policy === 'none') return [];
  const completed = t.jobs.flatMap((j,i) => j.status === 'done' ? [i] : []);
  if (t.policy === 'each') return completed.filter(i => !t.consumed.includes(i)).slice(0,1);
  if (t.consumed.length || !completed.length) return [];
  if (t.policy === 'all' && completed.length !== t.jobs.length) return [];
  if (t.policy === 'required' && t.jobs.some(j => j.required && j.status !== 'done')) return [];
  return completed;
}
export function working(t: Task) {
  return t.reporting || t.jobs.some(j => j.status === 'running');
}
async function check(t: Task) {
  if (busyChats.has(scope(t.path,t.chat))) return;
  const indexes = ready(t);
  if (!indexes.length) return;
  const controller = new AbortController();
  controllers.set(t.id, controller);
  t.reporting = true;
  publish();
  try {
    const { reportTask } = await runtime();
    const discussion = live.get(scope(t.path,t.chat)) || '';
    const text = await reportTask(t, indexes, discussion, controller.signal);
    if (!controller.signal.aborted && !busyChats.has(scope(t.path,t.chat)) && discussion === (live.get(scope(t.path,t.chat)) || '')) {
      t.reports.push({ text });
      t.consumed.push(...indexes);
    }
  } catch (e) {
    if (!controller.signal.aborted) t.error = String(e);
  } finally {
    controllers.delete(t.id);
    t.reporting = false;
    publish();
    void check(t);
  }
}
async function run(t: Task, j: Job) {
  const id = t.id + '/' + crypto.randomUUID();
  const controller = new AbortController();
  controllers.set(id, controller);
  j.runId = id;
  j.status = 'running';
  j.output = undefined;
  j.label = undefined;
  const activity = (event: Event) => {
    const a = (event as CustomEvent<AgentToolActivity>).detail;
    if (controller.signal.aborted || a.chatId !== id || (a.kind && a.kind !== 'tool')) return;
    const prev = j.log.find(item => item.id === a.id);
    const item = {id:a.id, tool:a.tool, status:a.status, result:a.result?.slice(0,1500)};
    if (prev) Object.assign(prev,item);
    else j.log = [...j.log.slice(-29),item];
    publish(false);
  };
  window.addEventListener('mocu_tool_activity',activity);
  try {
    const result = j.automation
      ? {failed:false,text:await (await import('../../triggers/engine')).executeAction(j.automation.rule,j.automation.event,id,controller.signal)}
      : await (await runtime()).executeTaskJob(t,j,id,controller.signal,label => { if (!controller.signal.aborted) { j.label = label; publish(false); } });
    if (!controller.signal.aborted) {
      j.output = result.text;
      j.status = result.failed ? 'failed' : 'done';
    }
  } catch (e) {
    if (!controller.signal.aborted) { j.status = 'failed'; j.output = String(e); }
  } finally {
    window.removeEventListener('mocu_tool_activity',activity);
    controllers.delete(id);
    publish();
    void check(t);
  }
}
export function startTask(input: Omit<Task,'id'|'started'|'consumed'|'reports'>) {
  const t: Task = {...input,id:crypto.randomUUID(),started:Date.now(),consumed:[],reports:[]};
  tasks.unshift(t);
  publish();
  t.jobs.forEach(j => void run(t,j));
  return t;
}
export function controlTask(t: Task, action: string, instruction?: string) {
  if (action === 'dismiss' && !working(t)) {
    tasks = tasks.filter(x => x !== t);
    publish();
    return;
  }
  if (action === 'cancel') {
    t.cancelled = true;
    for (const [id,c] of controllers) if (id === t.id || id.startsWith(t.id+'/')) c.abort();
    for (const job of t.jobs) if (job.status === 'running') job.status = 'cancelled';
  }
  if (action === 'pause' || action === 'update') {
    controllers.get(t.id)?.abort();
    if (action === 'pause') t.paused = true;
    if (instruction?.trim()) t.followUp = instruction;
  }
  if (action === 'resume' || action === 'retry') {
    t.paused = false;
    t.error = undefined;
    if (action === 'retry' && !working(t)) {
      t.notified = false;
      t.cancelled = false;
      for (const j of t.jobs) if (j.status !== 'done') void run(t,j);
    }
  }
  publish();
  void check(t);
}
