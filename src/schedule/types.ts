import type { RunRequest } from '../runtime/contracts/execution';
import type { Calendar } from '../runtime/contracts/calendar';
// src/schedule/types.ts
//
// Core types for the Mocu schedule system.
//
// Schedules fire reminders, saved agents, Build systems or extension commands.

export type ScheduleKind = 'reminder' | 'agent' | 'system' | 'extension';

export type ScheduleRecurrence =
  | 'none'
  | 'daily'
  | 'weekly'
  | 'monthly';

/** JavaScript local weekday index: Sunday = 0, Saturday = 6. */
export type ScheduleWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type ScheduleStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed';

export type ScheduleItem = {
  id: string;
  remote?: {clientId:string;url:string;request:RunRequest;next:number;calendar?:Calendar;state:'pending'|'server'|'returning';remoteId?:string};

  /** Short human-readable title, e.g. "Party reminder" or "Daily news analysis". */
  title: string;

  /** reminder = tell the user, agent = run a saved agent. */
  kind: ScheduleKind;

  /**
   * Local date and time in "YYYY-MM-DDTHH:mm" (naive ISO, 24-hour).
   * Stored without timezone so the planner UI shows exactly what the
   * user picked.
   */
  time: string;

  /** For kind = "agent": the saved agent to run. */
  agentName?: string;
  systemId?: string;
  extensionId?: string;
  commandId?: string;

  /** Agent instruction, optional Build input or serialized extension JSON. */
  agentInput?: string;

  /** For kind = "reminder": the sentence Mocu says/shows when it fires. */
  reminderText?: string;

  /** How the item repeats after it fires. */
  recurrence: ScheduleRecurrence;

  /** Opt in to running with other opted-in items scheduled for the same minute. */
  allowParallel?: boolean;

  /** Selected local weekdays for weekly repeating schedules; omitted means legacy same-weekday behavior. */
  recurrenceWeekdays?: ScheduleWeekday[];

  /** Original start time, retained while `time` advances to the next run. */
  recurrenceStartTime?: string;

  status: ScheduleStatus;

  createdAt: string;

  /** ISO timestamp of the last run (agent tasks and reminders). */
  lastRunAt?: string;

  /** Error message when a scheduled agent run failed. */
  lastError?: string;
};

export type ScheduleLogEntryKind =
  | 'info'
  | 'tool'
  | 'error'
  | 'result';

export type ScheduleLogEntry = {
  time: string;
  kind: ScheduleLogEntryKind;
  message: string;
};

export type ScheduleRunLogStatus =
  | 'running'
  | 'completed'
  | 'failed';

export type ScheduleRunLog = {
  id: string;

  scheduleId: string;

  scheduleTitle: string;

  agentName?: string;
  systemId?: string;
  extensionId?: string;
  commandId?: string;

  /** Older logs without a kind are agent runs. */
  kind?: ScheduleKind;
  trigger?: 'scheduled' | 'manual';
  scheduledFor?: string;
  error?: string;

  /** The input that was given to the agent when the schedule fired. */
  triggerInput: string;

  startedAt: string;

  finishedAt?: string;

  status: ScheduleRunLogStatus;

  /** Step-by-step what the agent did (tool calls, results, errors). */
  entries: ScheduleLogEntry[];

  /** Final answer produced by the agent. */
  output?: string;
};
