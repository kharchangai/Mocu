import { emitEvent } from '../triggers/events';
import { runScheduledCommand } from './extension';
import { emit } from '@tauri-apps/api/event';
import { loadSystems, validateGraph } from '../build/storage';
import { loadCatalog } from '../build/resources';
import { executeSystem } from '../build/system';
import { runAgentByName } from '../chat/agent/agent-runner';
import { CHAT_ID_CONFIG_KEY, type AgentToolActivity } from '../chat/services/toolActivity';
import {
  appendScheduleLogEntries,
  createScheduleLog,
  getSchedule,
  listScheduleLogs,
  listSchedules,
  updateSchedule,
  updateScheduleLog,
} from './storage';
import type { ScheduleItem, ScheduleLogEntry, ScheduleRecurrence, ScheduleRunLog } from './types';
import { nextScheduleOccurrence, nextFutureScheduleOccurrence } from './recurrence';
import { runScheduleSlots } from './execution-order';

export const SCHEDULE_REMINDER_EVENT = 'mocu-schedule-reminder';
export const SCHEDULE_AGENT_COMPLETE_EVENT = 'mocu-schedule-agent-complete';

export type ScheduleReminderPayload = {
  scheduleId: string;
  title: string;
  text: string;
  time: string;
};

export type ScheduleAgentCompletionPayload = {
  scheduleId: string;
  title: string;
  agentName: string;
  status: 'completed' | 'failed';
  message: string;
};

const CHECK_INTERVAL_MS = 5000;
const MAX_CATCH_UP_DELAY_MS = 1000 * 60 * 60 * 24 * 7;

/*
 * Time helpers. Schedules use naive local ISO strings
 * ("YYYY-MM-DDTHH:mm") so the planner shows exactly what was picked.
 */
export function toLocalNaiveIso(date: Date): string {
  const pad = (value: number): string =>
    String(value).padStart(2, '0');

  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

export function nextOccurrence(
  time: string,
  recurrence: ScheduleRecurrence,
  weekdays?: number[],
): string | null {
  return nextScheduleOccurrence(time, recurrence, weekdays);
}

function nextFutureOccurrence(
  time: string,
  recurrence: ScheduleRecurrence,
  now: Date,
  weekdays?: number[],
): string | null {
  return nextFutureScheduleOccurrence(time, recurrence, now, weekdays);
}

type ManualRun = {
  item: ScheduleItem;
  resolve: (log: ScheduleRunLog) => void;
  reject: (error: unknown) => void;
};

let schedulerInterval: ReturnType<typeof setInterval> | null = null;
let isProcessing = false;
let recovered = false;
const manualRuns = new Map<string, ManualRun>();
const activeRuns = new Set<string>();

export function startScheduler(): () => void {
  if (schedulerInterval !== null) {
    return () => stopScheduler();
  }

  schedulerInterval = setInterval(() => {
    void processDueSchedules();
  }, CHECK_INTERVAL_MS);

  void processDueSchedules();

  return () => stopScheduler();
}

export function stopScheduler(): void {
  if (schedulerInterval !== null) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
}

function isDue(item: ScheduleItem, now: Date): boolean {
  if (item.remote||item.status !== 'pending') return false;

  const time = new Date(item.time);
  if (Number.isNaN(time.getTime())) return false;

  if (item.recurrence === 'weekly' && item.recurrenceWeekdays?.length) {
    /* A recurring plan remains active indefinitely; catch up once after a long shutdown. */
    return now.getTime() >= time.getTime();
  }

  const age = now.getTime() - time.getTime();
  return age >= 0 && age < MAX_CATCH_UP_DELAY_MS;
}

export function queueScheduleRun(item: ScheduleItem): Promise<ScheduleRunLog> {
  if(item.remote)throw new Error('Schedule is owned by the personal server');
  if (activeRuns.has(item.id) || manualRuns.has(item.id)) {
    throw new Error('This task already has an active or queued run.');
  }
  const promise = new Promise<ScheduleRunLog>((resolve, reject) => {
    manualRuns.set(item.id, { item, resolve, reject });
  });
  void processDueSchedules();
  return promise;
}

export function rerunScheduleLog(log: ScheduleRunLog): Promise<ScheduleRunLog> {
  if (log.status === 'running') throw new Error('Wait for this run to finish.');
  return queueScheduleRun({
    id: log.scheduleId,
    title: log.scheduleTitle,
    kind: log.kind ?? 'agent',
    time: log.scheduledFor ?? toLocalNaiveIso(new Date(log.startedAt)),
    agentName: log.agentName,
    systemId: log.systemId,
    extensionId: log.extensionId,
    commandId: log.commandId,
    agentInput: log.triggerInput,
    reminderText: log.triggerInput,
    recurrence: 'none',
    status: 'pending',
    createdAt: log.startedAt,
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function finishOccurrence(item: ScheduleItem, startedAt: string | undefined, error?: string): Promise<void> {
  const current = await getSchedule(item.id);
  if (!current || current.status !== 'running' || current.lastRunAt !== startedAt) return;
  const next = current.time === item.time
    ? nextFutureOccurrence(current.time, current.recurrence, new Date(), current.recurrenceWeekdays)
    : current.time;
  await updateSchedule(item.id, {
    ...(next ? { time: next } : {}),
    status: next ? 'pending' : error ? 'failed' : 'completed',
    lastError: error,
  }, (latest) => latest.status === 'running' && latest.lastRunAt === startedAt && latest.time === current.time);
}

async function recoverInterruptedRuns(): Promise<void> {
  const logs = await listScheduleLogs();
  const error = 'Mocu stopped before this run finished. Review its activity before running it again.';
  for (const log of logs.filter((entry) => entry.status === 'running')) {
    const finishedAt = new Date().toISOString();
    await updateScheduleLog(log.id, {
      status: 'failed',
      error,
      finishedAt,
      entries: [...log.entries, { time: finishedAt, kind: 'error', message: error }],
    });
  }
  for (const item of (await listSchedules()).filter((entry) => entry.status === 'running')) {
    const log = logs.find((entry) => entry.scheduleId === item.id && entry.startedAt === item.lastRunAt && entry.trigger !== 'manual');
    if (!log) {
      const finishedAt = new Date().toISOString();
      await createScheduleLog({
        scheduleId: item.id,
        scheduleTitle: item.title,
        kind: item.kind,
        agentName: item.agentName,
        systemId: item.systemId,
        extensionId: item.extensionId,
        commandId: item.commandId,
        trigger: 'scheduled',
        scheduledFor: item.time,
        triggerInput: item.kind === 'system' || item.kind === 'extension' ? item.agentInput ?? '' : (item.kind === 'agent' ? item.agentInput : item.reminderText) || item.title,
        startedAt: item.lastRunAt ?? finishedAt,
        finishedAt,
        status: 'failed',
        error,
        entries: [{ time: finishedAt, kind: 'error', message: error }],
      });
    }
    await finishOccurrence(
      { ...item, time: log?.scheduledFor ?? item.time },
      item.lastRunAt,
      log?.status === 'completed' ? undefined : log?.error ?? error,
    );
  }
}

async function processDueSchedules(): Promise<void> {
  if (isProcessing) return;
  isProcessing = true;
  try {
    if (!recovered) {
      await recoverInterruptedRuns();
      recovered = true;
    }
    const now = new Date();
    const due = (await listSchedules()).filter((item) => isDue(item, now));
    await runScheduleSlots(due, async (item) => {
      try {
        await runTask(item, 'scheduled');
      } catch (error) {
        console.error('[Scheduler] Could not record scheduled task:', error);
      }
    });
    for (const [id, request] of [...manualRuns]) {
      manualRuns.delete(id);
      try {
        const log = await runTask(request.item, 'manual');
        if (!log) throw new Error('Could not start this task.');
        request.resolve(log);
      } catch (error) {
        request.reject(error);
      }
    }
  } catch (error) {
    for (const request of manualRuns.values()) request.reject(error);
    manualRuns.clear();
    console.error('[Scheduler] Failed to process schedules:', error);
  } finally {
    isProcessing = false;
  }
}

async function runTask(item: ScheduleItem, trigger: 'scheduled' | 'manual'): Promise<ScheduleRunLog | null> {
  if((await getSchedule(item.id))?.remote)throw new Error('Schedule is owned by the personal server');
  const startedAt = new Date().toISOString();
  if (trigger === 'scheduled') {
    const claimed = await updateSchedule(item.id, {
      status: 'running', lastRunAt: startedAt, lastError: undefined,
    }, (current) => current.time === item.time && current.allowParallel === item.allowParallel && isDue(current, new Date()));
    if (!claimed) return null;
    item = claimed;
  }

  activeRuns.add(item.id);
  let error: string | undefined;
  try {
    const result = await executeTask(item, trigger, startedAt);
    error = result.error;
    return result;
  } catch (cause) {
    error = errorMessage(cause);
    throw cause;
  } finally {
    activeRuns.delete(item.id);
    if (trigger === 'scheduled') await finishOccurrence(item, startedAt, error);
  }
}

async function executeTask(item: ScheduleItem, trigger: 'scheduled' | 'manual', startedAt: string): Promise<ScheduleRunLog> {
  const agentName = item.agentName?.trim();
  const input = item.kind === 'system' || item.kind === 'extension' ? item.agentInput ?? '' : (item.kind === 'agent' ? item.agentInput : item.reminderText)?.trim() || item.title;
  const log = await createScheduleLog({
    scheduleId: item.id,
    scheduleTitle: item.title,
    kind: item.kind,
    agentName,
    systemId: item.systemId,
    extensionId: item.extensionId,
    commandId: item.commandId,
    trigger,
    scheduledFor: trigger === 'scheduled' ? item.time : undefined,
    triggerInput: input,
    startedAt,
    status: 'running',
    entries: [{
      time: startedAt,
      kind: 'info',
      message: trigger === 'manual' ? 'Started manually.' : `Started for the scheduled time ${item.time.replace('T', ' ')}.`,
    }],
  });

  // Use the same activity scope the agent runner uses for chat conversations.
  if(trigger==='scheduled') emitEvent('schedule.fired',item.title,{origin:item.id,id:'schedule:'+log.id,data:{title:item.title,input}});
  const activityScope = `schedule:${log.id}`;
  let logWriteQueue = Promise.resolve();
  const onToolActivity = (event: Event): void => {
    const detail = (event as CustomEvent<AgentToolActivity>).detail;
    if (detail?.chatId !== activityScope || !detail.tool) return;
    const message = [`${detail.tool} · ${detail.status}`];
    if (detail.progressMessage) message.push(detail.progressMessage);
    if (detail.args && Object.keys(detail.args).length) message.push(`Input: ${JSON.stringify(detail.args).slice(0, 600)}`);
    if (detail.result?.trim()) message.push(`Result: ${detail.result.slice(0, 600)}`);
    const entry: ScheduleLogEntry = {
      time: new Date().toISOString(),
      kind: detail.status === 'error' ? 'error' : 'tool',
      message: message.join(' · '),
    };
    logWriteQueue = logWriteQueue.then(() => appendScheduleLogEntries(log.id, [entry])).catch((error) => {
      console.error('[Scheduler] Could not record tool activity:', error);
    });
  };

  let output: string | undefined;
  let error: string | undefined;
  try {
    if (item.kind === 'reminder') {
      await emit(SCHEDULE_REMINDER_EVENT, {
        scheduleId: item.id, title: item.title, text: input, time: item.time,
      } satisfies ScheduleReminderPayload);
      output = 'Reminder dispatched.';
    } else if (item.kind === 'extension') {
      const result = await runScheduledCommand(item);
      output = typeof result === 'string' ? result : JSON.stringify(result ?? null);
    } else if (item.kind === 'system') {
      const system = loadSystems().find(({ id }) => id === item.systemId);
      if (!system) throw new Error('The saved Build system is unavailable.');
      validateGraph(system);
      const result = await executeSystem(system, await loadCatalog(), input, new AbortController().signal, () => {});
      output = typeof result === 'string' ? result : JSON.stringify(result ?? null);
    } else {
      if (!agentName) throw new Error('No agent was saved for this schedule.');
      window.addEventListener('mocu_tool_activity', onToolActivity);
      output = (await runAgentByName(agentName, input, '', {
        configurable: { [CHAT_ID_CONFIG_KEY]: activityScope },
      })).trim() || 'The agent finished without a final answer.';
    }
  } catch (cause) {
    error = errorMessage(cause) || 'The task failed without an error message.';
  } finally {
    window.removeEventListener('mocu_tool_activity', onToolActivity);
  }
  await logWriteQueue;

  const finishedAt = new Date().toISOString();
  const status = error ? 'failed' : 'completed';
  await appendScheduleLogEntries(log.id, [{
    time: finishedAt,
    kind: error ? 'error' : 'info',
    message: error ?? 'Run completed.',
  }]);
  const result = await updateScheduleLog(log.id, { finishedAt, status, output, error });
  if (!result) throw new Error('Could not save the run result.');

  if (item.kind === 'agent' && agentName) {
    await emit(SCHEDULE_AGENT_COMPLETE_EVENT, {
      scheduleId: item.id, title: item.title, agentName, status,
      message: error || output || 'The agent run finished.',
    } satisfies ScheduleAgentCompletionPayload).catch((cause) => {
      console.error('[Scheduler] Could not notify the user:', cause);
    });
  }
  return result;
}
