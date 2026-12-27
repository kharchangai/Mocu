// src/schedule/storage.ts
//
// File-backed storage for schedules and agent-run logs.
//
// Layout inside AppData:
//   schedule/schedules.json  -> ScheduleItem[]
//   schedule/logs.json       -> ScheduleRunLog[]
//
// Every mutation also dispatches a window CustomEvent so the Schedule
// tab (and any other listener in the same webview) can refresh itself.

import { exists, mkdir, readTextFile, remove, rename, writeTextFile } from '@tauri-apps/plugin-fs';
import { appDataDir, join } from '@tauri-apps/api/path';

import type {
  ScheduleItem,
  ScheduleRunLog,
} from './types';

export const SCHEDULES_CHANGED_EVENT = 'mocu-schedules-changed';
export const SCHEDULE_LOGS_CHANGED_EVENT = 'mocu-schedule-logs-changed';

const SCHEDULES_FILE = 'schedules.json';
const LOGS_FILE = 'logs.json';

let writeQueue: Promise<void> = Promise.resolve();

function mutate<T>(operation: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(operation);
  writeQueue = result.then(() => undefined, () => undefined);
  return result;
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function emitWindowEvent(name: string): void {
  if (typeof window === 'undefined') {
    return;
  }
  window.dispatchEvent(new CustomEvent(name));
}

async function getScheduleDir(): Promise<string> {
  const baseDir = await appDataDir();
  const dir = await join(baseDir, 'schedule');
  if (!(await exists(dir))) {
    await mkdir(dir, { recursive: true });
  }
  return dir;
}

async function getFilePath(file: string): Promise<string> {
  const dir = await getScheduleDir();
  return join(dir, file);
}

async function readJson<T>(path: string, fallback: T): Promise<T> {
  if (!(await exists(path))) {
    return fallback;
  }
  return JSON.parse(await readTextFile(path)) as T;
}

async function writeJson(path: string, data: unknown): Promise<void> {
  const temp = path + '.' + generateId() + '.tmp';
  try {
    await writeTextFile(temp, JSON.stringify(data, null, 2));
    await rename(temp, path);
  } catch (error) {
    await remove(temp).catch(() => undefined);
    throw error;
  }
}

/*
 * ============================================================
 * Schedules
 * ============================================================
 */

export async function listSchedules(): Promise<ScheduleItem[]> {
  const path = await getFilePath(SCHEDULES_FILE);
  return readJson<ScheduleItem[]>(path, []);
}

async function saveSchedules(items: ScheduleItem[]): Promise<void> {
  const path = await getFilePath(SCHEDULES_FILE);
  await writeJson(path, items);
  emitWindowEvent(SCHEDULES_CHANGED_EVENT);
}

export async function getSchedule(id: string): Promise<ScheduleItem | null> {
  const items = await listSchedules();
  return items.find((item) => item.id === id) ?? null;
}

function normalizeItem(
  item: Partial<ScheduleItem> & Pick<ScheduleItem, 'title' | 'kind' | 'time'>,
): ScheduleItem {
  return {
    id: item.id ?? generateId(),
    remote:item.remote,
    title: item.title.trim(),
    kind: item.kind,
    time: item.time,
    agentName: item.agentName?.trim() || undefined,
    systemId: item.systemId?.trim() || undefined,
    extensionId: item.extensionId?.trim() || undefined,
    commandId: item.commandId?.trim() || undefined,
    agentInput: item.agentInput?.trim() || undefined,
    reminderText: item.reminderText?.trim() || undefined,
    allowParallel: item.allowParallel === true,
    recurrence: item.recurrence ?? 'none',
    recurrenceWeekdays: item.recurrenceWeekdays,
    recurrenceStartTime: item.recurrenceStartTime,
    status: item.status ?? 'pending',
    createdAt: item.createdAt ?? new Date().toISOString(),
    lastRunAt: item.lastRunAt,
    lastError: item.lastError,
  };
}

export async function createSchedule(
  item: Partial<ScheduleItem> & Pick<ScheduleItem, 'title' | 'kind' | 'time'>,
): Promise<ScheduleItem> {
  return mutate(async () => {
    const items = await listSchedules();
    const normalized = normalizeItem(item);
    items.push(normalized);
    await saveSchedules(items);
    return normalized;
  });
}

export async function updateSchedule(
  id: string,
  patch: Partial<ScheduleItem>,
  matches: (item: ScheduleItem) => boolean = () => true,
): Promise<ScheduleItem | null> {
  return mutate(async () => {
    const items = await listSchedules();
    const index = items.findIndex((item) => item.id === id);
    if (index === -1 || !matches(items[index])) {
      return null;
    }

    const merged: ScheduleItem = {
      ...items[index],
      ...patch,
      id: items[index].id,
      createdAt: items[index].createdAt,
    };

    /*
     * Keep optional fields clean: an empty string patch removes the value.
     */
    if (patch.agentName === '') merged.agentName = undefined;
    if (patch.agentInput === '') merged.agentInput = undefined;
    if (patch.reminderText === '') merged.reminderText = undefined;
    if (patch.recurrenceWeekdays !== undefined) merged.recurrenceWeekdays = patch.recurrenceWeekdays;
    if (patch.recurrence === 'none') {
      merged.recurrenceWeekdays = undefined;
      merged.recurrenceStartTime = undefined;
    }
    if (patch.recurrence === 'weekly' && patch.recurrenceStartTime !== undefined) {
      merged.recurrenceStartTime = patch.recurrenceStartTime;
    }

    items[index] = merged;
    await saveSchedules(items);
    return merged;
  });
}

export async function deleteSchedule(id: string, matches: (item: ScheduleItem) => boolean = () => true): Promise<boolean> {
  return mutate(async () => {
    const items = await listSchedules();
    const next = items.filter((item) => item.id !== id || !matches(item));
    if (next.length === items.length) {
      return false;
    }
    await saveSchedules(next);
    return true;
  });
}

export async function deleteSchedulesByDate(date: string): Promise<number> {
  return mutate(async () => {
    const items = await listSchedules();
    const weekday = new Date(`${date}T12:00`).getDay();
    const next = items.filter((item) => {
      if (item.time.startsWith(date)) return false;
      if (item.recurrence !== 'weekly' || !item.recurrenceWeekdays?.length) return true;
      const startDate = item.recurrenceStartTime?.slice(0, 10) || item.time.slice(0, 10);
      return startDate > date || !item.recurrenceWeekdays.includes(weekday as 0 | 1 | 2 | 3 | 4 | 5 | 6);
    });
    const removed = items.length - next.length;
    if (removed > 0) await saveSchedules(next);
    return removed;
  });
}

/*
 * ============================================================
 * Run logs (what scheduled agents did)
 * ============================================================
 */

export async function listScheduleLogs(): Promise<ScheduleRunLog[]> {
  const path = await getFilePath(LOGS_FILE);
  const logs = await readJson<ScheduleRunLog[]>(path, []);
  return logs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

async function saveLogs(logs: ScheduleRunLog[]): Promise<void> {
  const path = await getFilePath(LOGS_FILE);
  await writeJson(path, logs);
  emitWindowEvent(SCHEDULE_LOGS_CHANGED_EVENT);
}

export async function createScheduleLog(
  log: Omit<ScheduleRunLog, 'id'> & { id?: string },
): Promise<ScheduleRunLog> {
  return mutate(async () => {
    const logs = await listScheduleLogs();
    const full: ScheduleRunLog = { ...log, id: log.id ?? generateId() };
    logs.unshift(full);

    /*
     * Keep the log file bounded: the newest 200 runs are retained.
     */
    const active = logs.filter((entry) => entry.status === 'running');
    const history = logs.filter((entry) => entry.status !== 'running');
    await saveLogs([...active, ...history.slice(0, Math.max(0, 200 - active.length))]);
    return full;
  });
}

export async function getScheduleLog(id: string): Promise<ScheduleRunLog | null> {
  const logs = await listScheduleLogs();
  return logs.find((log) => log.id === id) ?? null;
}

export async function updateScheduleLog(
  id: string,
  patch: Partial<Omit<ScheduleRunLog, 'id'>>,
): Promise<ScheduleRunLog | null> {
  return mutate(async () => {
    const logs = await listScheduleLogs();
    const index = logs.findIndex((log) => log.id === id);
    if (index === -1) {
      return null;
    }
    logs[index] = { ...logs[index], ...patch, id: logs[index].id };
    await saveLogs(logs);
    return logs[index];
  });
}

export async function appendScheduleLogEntries(
  id: string,
  entries: ScheduleRunLog['entries'],
): Promise<void> {
  return mutate(async () => {
    if (entries.length === 0) {
      return;
    }
    const logs = await listScheduleLogs();
    const log = logs.find((item) => item.id === id);
    if (!log) {
      return;
    }
    log.entries = [...log.entries, ...entries];
    await saveLogs(logs);
  });
}

export async function deleteScheduleLog(id: string): Promise<boolean> {
  return mutate(async () => {
    const logs = await listScheduleLogs();
    const next = logs.filter((log) => log.id !== id || log.status === 'running');
    if (next.length === logs.length) {
      return false;
    }
    await saveLogs(next);
    return true;
  });
}

export async function clearScheduleLogs(): Promise<void> {
  return mutate(async () => {
    await saveLogs((await listScheduleLogs()).filter((log) => log.status === 'running'));
  });
}
