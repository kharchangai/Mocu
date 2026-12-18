import { scanInstalledExtensions } from '../../extensions/services/extension-scanner';
import type { InstalledExtension } from '../../extensions/types/extension';
import { resolveCommand } from '../extension';
import { loadSystems } from '../../build/storage';
// src/schedule/components/SchedulePage.tsx

import { confirm } from '@tauri-apps/plugin-dialog';
import {
  Bot, Puzzle,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FileText,
  Pencil,
  Plus,
  Play,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from 'react';

import {
  createSchedule,
  deleteSchedule,
  deleteScheduleLog,
  clearScheduleLogs,
  listScheduleLogs,
  listSchedules,
  updateSchedule,
} from '../storage';
import type {
  ScheduleItem,
  ScheduleKind,
  ScheduleRecurrence,
  ScheduleRunLog,
  ScheduleWeekday,
} from '../types';
import { alignToSelectedWeekday } from '../recurrence';
import { queueScheduleRun, rerunScheduleLog } from '../scheduler';
import {
  listAvailableAgents,
  type AvailableAgent,
} from '../../chat/agent/agent-loader';
import './schedule.css';

type Draft = {
  title: string;
  kind: ScheduleKind;
  date: string;
  time: string;
  recurrence: ScheduleRecurrence;
  recurrenceWeekdays: ScheduleWeekday[];
  reminderText: string;
  agentName: string;
  systemId: string;
  extensionId: string;
  commandId: string;
  extensionInput: string;
  agentInput: string;
  allowParallel: boolean;
};

type CalendarCell = {
  date: Date;
  key: string;
  inMonth: boolean;
};

const pad = (value: number): string => String(value).padStart(2, '0');

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function dateFromKey(key: string): Date {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function localTime(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toDraft(item: ScheduleItem | null, selectedDay: string): Draft {
  const date = item?.recurrenceStartTime?.slice(0, 10) || item?.time.slice(0, 10) || selectedDay;
  const time = item?.recurrenceStartTime?.slice(11, 16) || item?.time.slice(11, 16) || localTime(new Date());
  const dateObject = dateFromKey(date);
  return {
    title: item?.title ?? '',
    kind: item?.kind ?? 'reminder',
    date,
    time,
    recurrence: item?.recurrence ?? 'none',
    recurrenceWeekdays: item?.recurrenceWeekdays ?? [dateObject.getDay() as ScheduleWeekday],
    reminderText: item?.reminderText ?? '',
    agentName: item?.agentName ?? '',
    systemId: item?.systemId ?? '',
    extensionId: item?.extensionId ?? '',
    commandId: item?.commandId ?? '',
    extensionInput: item?.kind === 'extension' ? item.agentInput ?? '' : '',
    agentInput: item?.kind === 'extension' ? '' : item?.agentInput ?? '',
    allowParallel: item?.allowParallel ?? false,
  };
}

function isRecurringOnDate(item: ScheduleItem, date: Date): boolean {
  if (item.recurrence !== 'weekly' || !item.recurrenceWeekdays?.length) return false;
  const startDate = item.recurrenceStartTime?.slice(0, 10) || item.time.slice(0, 10);
  return dateKey(date) >= startDate && item.recurrenceWeekdays.includes(date.getDay() as ScheduleWeekday);
}

function recurrenceSummary(weekdays: ScheduleWeekday[]): string {
  return weekdays.map((day) => new Date(2024, 0, 7 + day).toLocaleDateString(undefined, { weekday: 'short' })).join(', ');
}

function formatDayHeading(key: string): string {
  return dateFromKey(key).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

function formatLogTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function statusLabel(status: ScheduleItem['status']): string {
  return status === 'pending' ? 'Upcoming' : status.charAt(0).toUpperCase() + status.slice(1);
}

function logDuration(log: ScheduleRunLog): string {
  if (!log.finishedAt) return 'In progress';
  const duration = Math.max(
    0,
    new Date(log.finishedAt).getTime() - new Date(log.startedAt).getTime(),
  );
  if (duration < 1000) return '< 1s';
  return `${Math.round(duration / 1000)}s`;
}

export function SchedulePage() {
  const today = dateKey(new Date());
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDay, setSelectedDay] = useState(today);
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [logs, setLogs] = useState<ScheduleRunLog[]>([]);
  const [extensions, setExtensions] = useState<InstalledExtension[]>([]);
  const [agents, setAgents] = useState<AvailableAgent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [editor, setEditor] = useState<{ item: ScheduleItem | null; draft: Draft } | null>(null);
  const [expandedLogs, setExpandedLogs] = useState<Set<string>>(new Set());
  const [logFilter, setLogFilter] = useState<'all' | ScheduleRunLog['status']>('all');
  const [requestedRuns, setRequestedRuns] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const loadSchedules = useCallback(async () => {
    try {
      setSchedules(await listSchedules());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load schedules.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  const loadLogs = useCallback(async () => {
    try {
      setLogs(await listScheduleLogs());
      setHistoryError(null);
    } catch (loadError) {
      console.error('[Schedule Page] Could not load logs:', loadError);
      setHistoryError('Could not load run history.');
    }
  }, []);

  useEffect(() => {
    void loadSchedules();
    void loadLogs();
    void scanInstalledExtensions().then(setExtensions).catch(() => setError('Could not load extensions.'));
    void listAvailableAgents()
      .then(setAgents)
      .catch((loadError) => console.error('[Schedule Page] Could not load agents:', loadError));
  }, [loadLogs, loadSchedules]);

  useEffect(() => {
    const refreshSchedules = () => void loadSchedules();
    const refreshLogs = () => void loadLogs();
    window.addEventListener('mocu-schedules-changed', refreshSchedules);
    window.addEventListener('mocu-schedule-logs-changed', refreshLogs);
    return () => {
      window.removeEventListener('mocu-schedules-changed', refreshSchedules);
      window.removeEventListener('mocu-schedule-logs-changed', refreshLogs);
    };
  }, [loadLogs, loadSchedules]);

  const calendarCells = useMemo<CalendarCell[]>(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const start = new Date(first);
    start.setDate(1 - first.getDay());
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      return {
        date,
        key: dateKey(date),
        inMonth: date.getMonth() === month.getMonth(),
      };
    });
  }, [month]);

  const itemsByDay = useMemo(() => {
    const grouped = new Map<string, ScheduleItem[]>();
    for (const item of schedules) {
      const key = item.time.slice(0, 10);
      const dayItems = grouped.get(key) ?? [];
      dayItems.push(item);
      grouped.set(key, dayItems);
    }
    for (const dayItems of grouped.values()) {
      dayItems.sort((a, b) => a.time.localeCompare(b.time));
    }
    return grouped;
  }, [schedules]);

  const selectedItems = schedules.filter((item) =>
    item.time.startsWith(selectedDay) || isRecurringOnDate(item, dateFromKey(selectedDay)),
  ).sort((a, b) => a.time.slice(11, 16).localeCompare(b.time.slice(11, 16)));
  const monthKey = `${month.getFullYear()}-${pad(month.getMonth() + 1)}`;
  const monthItems = schedules.filter((item) => item.time.startsWith(monthKey) || (
    item.recurrence === 'weekly' && !!item.recurrenceWeekdays?.length &&
    (item.recurrenceStartTime?.slice(0, 7) || item.time.slice(0, 7)) <= monthKey
  ));

  const openNewEditor = () => {
    setEditor({ item: null, draft: toDraft(null, selectedDay) });
  };

  const openEditEditor = (item: ScheduleItem) => {
    setEditor({ item, draft: toDraft(item, selectedDay) });
  };

  const handleDelete = async (item: ScheduleItem) => {
    const shouldDelete = await confirm(`Delete "${item.title}"?`, {
      title: 'Delete schedule',
      kind: 'warning',
    });
    if (!shouldDelete) return;
    await deleteSchedule(item.id);
    await loadSchedules();
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editor) return;

    const { draft, item } = editor;
    const title = draft.title.trim();
    if (!title || !draft.date || !draft.time) {
      setError('Add a title, date, and time before saving.');
      return;
    }
    if (draft.recurrence === 'weekly' && draft.recurrenceWeekdays.length === 0) {
      setError('Choose at least one weekday for a weekly schedule.');
      return;
    }
    if (draft.kind === 'system' && !loadSystems().some(({ id }) => id === draft.systemId)) {
      setError('Choose a saved Build system.');
      return;
    }
    if (draft.kind === 'agent' && (!draft.agentName || !draft.agentInput.trim())) {
      setError('Agent schedules need an agent and an instruction.');
      return;
    }
    const recurrenceWeekdays = draft.recurrence === 'weekly' && draft.recurrenceWeekdays.length
      ? draft.recurrenceWeekdays
      : undefined;
    const requestedTime = `${draft.date}T${draft.time}`;
    const scheduledTime = recurrenceWeekdays
      ? alignToSelectedWeekday(requestedTime, recurrenceWeekdays)
      : requestedTime;
    const payload: Partial<ScheduleItem> & Pick<ScheduleItem, 'title' | 'kind' | 'time'> = {
      title,
      kind: draft.kind,
      time: scheduledTime,
      recurrence: draft.recurrence,
      recurrenceWeekdays,
      recurrenceStartTime: recurrenceWeekdays ? scheduledTime : undefined,
      reminderText: draft.kind === 'reminder' ? draft.reminderText.trim() || title : undefined,
      agentName: draft.kind === 'agent' ? draft.agentName : undefined,
      systemId: draft.kind === 'system' ? draft.systemId : undefined,
      extensionId: draft.kind === 'extension' ? draft.extensionId : undefined,
      commandId: draft.kind === 'extension' ? draft.commandId : undefined,
      agentInput: draft.kind === 'extension' ? draft.extensionInput.trim() : draft.kind !== 'reminder' ? draft.agentInput.trim() : undefined,
      allowParallel: draft.allowParallel,
      status: item?.status === 'running' ? 'running' : 'pending',
    };

    try {
      if (draft.kind === 'extension') await resolveCommand(payload);
      if (item) {
        const updated = await updateSchedule(item.id, payload, (current) => current.status !== 'running');
        if (!updated) throw new Error('This schedule changed or started running. Close the editor and try again.');
      } else {
        await createSchedule(payload);
      }
      setEditor(null);
      setError(null);
      setSelectedDay(draft.date);
      const nextMonth = dateFromKey(draft.date);
      setMonth(new Date(nextMonth.getFullYear(), nextMonth.getMonth(), 1));
      await loadSchedules();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save schedule.');
    }
  };

  const changeMonth = (amount: number) => {
    setMonth((current) => new Date(current.getFullYear(), current.getMonth() + amount, 1));
  };

  const toggleLog = (id: string) => {
    setExpandedLogs((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDeleteLog = async (log: ScheduleRunLog) => {
    const shouldDelete = await confirm(`Delete the log for "${log.scheduleTitle}"?`, {
      title: 'Delete task log',
      kind: 'warning',
    });
    if (!shouldDelete) return;
    await deleteScheduleLog(log.id);
    await loadLogs();
  };

  const handleClearLogs = async () => {
    if (logs.every((log) => log.status === 'running')) return;
    const shouldDelete = await confirm('Delete completed and failed runs from history?', {
      title: 'Clear task history',
      kind: 'warning',
    });
    if (!shouldDelete) return;
    await clearScheduleLogs();
    await loadLogs();
  };

  const requestRun = async (item: ScheduleItem | ScheduleRunLog) => {
    const fromHistory = 'scheduleId' in item;
    const id = fromHistory ? item.scheduleId : item.id;
    try {
      const request = fromHistory ? rerunScheduleLog(item) : queueScheduleRun(item);
      setRequestedRuns((current) => new Set(current).add(id));
      setLogFilter('all');
      setError(null);
      const result = await request;
      setExpandedLogs((current) => new Set(current).add(result.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not start this task.');
    } finally {
      setRequestedRuns((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  };

  const isActive = (id: string) => requestedRuns.has(id) || logs.some((log) => log.scheduleId === id && log.status === 'running');
  const visibleLogs = logs.filter((log) => logFilter === 'all' || log.status === logFilter);

  return (
    <section className="schedule-page">
      <header className="schedule-page-header">
        <div>
          <p className="schedule-page-eyebrow">Planner</p>
          <h1>Schedule</h1>
          <p>Schedule reminders, agents, Build systems and extension commands.</p>
        </div>
        <button type="button" className="schedule-new-button" onClick={openNewEditor}>
          <Plus size={17} />
          New schedule
        </button>
      </header>

      {error ? <div className="schedule-error" role="alert">{error}<button type="button" onClick={() => setError(null)} aria-label="Dismiss error"><X size={14} /></button></div> : null}

      <div className="schedule-layout">
        <section className="schedule-calendar-card" aria-label="Calendar">
          <div className="schedule-calendar-toolbar">
            <div>
              <h2>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
              <p>{monthItems.length} scheduled {monthItems.length === 1 ? 'item' : 'items'} this month</p>
            </div>
            <div className="schedule-calendar-actions">
              <button type="button" onClick={() => { const now = new Date(); setMonth(new Date(now.getFullYear(), now.getMonth(), 1)); setSelectedDay(today); }} className="schedule-today-button">Today</button>
              <button type="button" onClick={() => changeMonth(-1)} aria-label="Previous month"><ChevronLeft size={17} /></button>
              <button type="button" onClick={() => changeMonth(1)} aria-label="Next month"><ChevronRight size={17} /></button>
            </div>
          </div>

          <div className="schedule-weekdays" aria-hidden="true">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => <span key={day}>{day}</span>)}
          </div>
          <div className="schedule-calendar-grid">
            {calendarCells.map((cell) => {
              const dayItems = itemsByDay.get(cell.key) ?? [];
              const recurringItems = schedules.filter((item) => isRecurringOnDate(item, cell.date));
              const displayedItems = [...dayItems, ...recurringItems.filter((item) => !dayItems.some((existing) => existing.id === item.id))];
              const isToday = cell.key === today;
              const isSelected = cell.key === selectedDay;
              return (
                <button
                  type="button"
                  key={cell.key}
                  className={`schedule-calendar-day ${cell.inMonth ? '' : 'schedule-calendar-day-muted'} ${isToday ? 'schedule-calendar-day-today' : ''} ${isSelected ? 'schedule-calendar-day-selected' : ''}`}
                  onClick={() => setSelectedDay(cell.key)}
                >
                  <span className="schedule-day-number">{cell.date.getDate()}</span>
                  {displayedItems.length > 0 ? (
                    <span className="schedule-day-events">
                      {displayedItems.slice(0, 3).map((item) => {
                        const recurring = isRecurringOnDate(item, cell.date);
                        const previousDay = new Date(cell.date);
                        previousDay.setDate(previousDay.getDate() - 1);
                        const nextDay = new Date(cell.date);
                        nextDay.setDate(nextDay.getDate() + 1);
                        const connectedLeft = recurring && isRecurringOnDate(item, previousDay);
                        const connectedRight = recurring && isRecurringOnDate(item, nextDay);
                        return <span key={item.id} className={recurring
                          ? `schedule-repeat-line schedule-repeat-line-${item.kind} ${connectedLeft ? 'schedule-repeat-line-connected-left' : ''} ${connectedRight ? 'schedule-repeat-line-connected-right' : ''}`
                          : `schedule-dot schedule-dot-${item.kind}`}
                        />;
                      })}
                      {displayedItems.length > 3 ? <small>+{displayedItems.length - 3}</small> : null}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <div className="schedule-calendar-legend">
            <span><i className="schedule-dot schedule-dot-reminder" /> Reminder</span>
            <span><i className="schedule-dot schedule-dot-agent" /> Agent task</span><span><i className="schedule-dot schedule-dot-system" /> Build system</span>
            <span><i className="schedule-dot schedule-dot-extension" /> Extension</span>
          </div>
        </section>

        <aside className="schedule-day-panel">
          <div className="schedule-day-panel-header">
            <div>
              <p className="schedule-panel-eyebrow">Agenda</p>
              <h2>{formatDayHeading(selectedDay)}</h2>
            </div>
            <button type="button" className="schedule-icon-button" onClick={openNewEditor} aria-label="Add schedule" title="Add schedule"><Plus size={17} /></button>
          </div>
          {isLoading ? <p className="schedule-muted-message">Loading schedules…</p> : selectedItems.length === 0 ? (
            <div className="schedule-empty-day"><CalendarDays size={25} /><strong>Nothing planned</strong><span>Add a schedule for this day.</span><button type="button" onClick={openNewEditor}>Add schedule</button></div>
          ) : (
            <div className="schedule-agenda-list">
              {selectedItems.map((item) => (
                <article className={`schedule-agenda-item schedule-agenda-item-${item.kind}`} key={item.id}>
                  <div className="schedule-agenda-time"><Clock3 size={13} />{(item.recurrence === 'weekly' && item.recurrenceStartTime ? item.recurrenceStartTime : item.time).slice(11, 16)}</div>
                  <div className="schedule-agenda-content">
                    <h3>{item.title}</h3>
                    <div className="schedule-agenda-meta"><span className={`schedule-kind-badge schedule-kind-${item.kind}`}>{item.kind === 'agent' ? <Bot size={11} /> : <CalendarDays size={11} />}{item.kind === 'agent' ? item.agentName || 'Agent task' : item.kind === 'system' ? loadSystems().find(({ id }) => id === item.systemId)?.name ?? 'Build system' : item.kind === 'extension' ? item.extensionId + ' · ' + item.commandId : 'Reminder'}</span><span className="schedule-repeat-badge">{item.allowParallel ? 'Parallel' : 'Sequential'}</span>{item.recurrence === 'weekly' && item.recurrenceWeekdays?.length ? <span className="schedule-repeat-badge">↻ Weekly · {recurrenceSummary(item.recurrenceWeekdays)}</span> : item.recurrence !== 'none' ? <span className="schedule-repeat-badge">↻ {item.recurrence}</span> : null}</div>
                    {item.kind !== 'reminder' && item.agentInput ? <p>{item.agentInput}</p> : item.kind === 'reminder' && item.reminderText ? <p>{item.reminderText}</p> : null}
                  </div>
                  <span className={`schedule-status schedule-status-${item.status}`}>{requestedRuns.has(item.id) && !logs.some((log) => log.scheduleId === item.id && log.status === 'running') ? 'Queued' : isActive(item.id) ? 'Running' : statusLabel(item.status)}</span>
                  <div className="schedule-agenda-actions"><button type="button" disabled={item.status === 'running' || isActive(item.id)} onClick={() => void requestRun(item)} aria-label={`Run ${item.title} now`} title="Run now"><Play size={14} /></button><button type="button" disabled={item.status === 'running'} onClick={() => openEditEditor(item)} aria-label={`Edit ${item.title}`} title="Edit"><Pencil size={14} /></button><button type="button" onClick={() => void handleDelete(item)} aria-label={`Delete ${item.title}`} title="Delete"><Trash2 size={14} /></button></div>
                </article>
              ))}
            </div>
          )}
        </aside>
      </div>

      <section className="schedule-logs-section">
        <header className="schedule-logs-header">
          <div><h2>Run history</h2><p>Review activity, results and errors.</p></div>
          <button type="button" className="schedule-clear-button" onClick={() => void handleClearLogs()} disabled={logs.every((log) => log.status === 'running')}>Clear history</button>
        </header>
        {historyError && <p className="schedule-error" role="alert">{historyError}</p>}
        {logs.length > 0 && (
          <div className="schedule-history-filters" aria-label="Filter run history">
            {(['all', 'running', 'completed', 'failed'] as const).map((filter) => (
              <button key={filter} type="button" aria-pressed={logFilter === filter} onClick={() => setLogFilter(filter)}>
                {filter === 'all' ? 'All runs' : statusLabel(filter)}
                <span>{filter === 'all' ? logs.length : logs.filter((log) => log.status === filter).length}</span>
              </button>
            ))}
          </div>
        )}
        {!historyError && (visibleLogs.length === 0 ? <div className="schedule-empty-logs"><FileText size={25} /><strong>{logs.length ? 'No matching runs' : 'No runs yet'}</strong><span>{logs.length ? 'Choose another status to see more runs.' : 'Automatic and manual runs will appear here.'}</span></div> : (
          <div className="schedule-log-list">
            {visibleLogs.map((log) => {
              const expanded = expandedLogs.has(log.id);
              return <article className="schedule-log-card" key={log.id}>
                <button type="button" className="schedule-log-summary" onClick={() => toggleLog(log.id)} aria-expanded={expanded}>
                  <span className={`schedule-log-status schedule-log-status-${log.status}`} />
                  <span className="schedule-log-main"><strong>{log.scheduleTitle}</strong><span>{log.kind === 'reminder' ? 'Reminder' : log.kind === 'system' ? 'Build system' : log.kind === 'extension' ? log.extensionId + ' · ' + log.commandId : log.agentName || 'Agent'} · {log.trigger === 'manual' ? 'Manual run' : 'Scheduled'} · {formatLogTime(log.startedAt)}</span></span>
                  <span className={`schedule-log-result schedule-log-result-${log.status}`}>{log.status}</span>
                  <span className="schedule-log-duration">{logDuration(log)}</span>
                  <ChevronDown size={16} className={expanded ? 'schedule-chevron-open' : ''} />
                </button>
                {log.status === 'failed' && log.error && !expanded && <p className="schedule-log-error-preview">{log.error}</p>}
                {expanded && (
                  <div className="schedule-log-details">
                    <div className="schedule-log-input"><strong>Input</strong><span>{log.triggerInput}</span></div>
                    <div className="schedule-log-entries">
                      {log.entries.map((entry, index) => (
                        <div className={`schedule-log-entry schedule-log-entry-${entry.kind}`} key={index}>
                          <time dateTime={entry.time}>{new Date(entry.time).toLocaleTimeString()}</time><span>{entry.message}</span>
                        </div>
                      ))}
                    </div>
                    {log.output && <div className="schedule-log-output"><strong>Final result</strong><p>{log.output}</p></div>}
                    {log.status !== 'running' && (
                      <div className="schedule-log-actions">
                        <button type="button" className="schedule-run-again" disabled={isActive(log.scheduleId)} onClick={() => void requestRun(log)}>
                          <RotateCcw size={14} /> {requestedRuns.has(log.scheduleId) ? 'Requested' : 'Run again'}
                        </button>
                        <button type="button" className="schedule-log-delete" onClick={() => void handleDeleteLog(log)}><Trash2 size={13} /> Delete log</button>
                      </div>
                    )}
                  </div>
                )}
              </article>;
            })}
          </div>
        ))}
      </section>

      {editor ? <div className="schedule-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditor(null); }}>
        <form className="schedule-editor-modal" onSubmit={(event) => void handleSave(event)}>
          <div className="schedule-modal-header"><div><p className="schedule-page-eyebrow">{editor.item ? 'Edit plan' : 'New plan'}</p><h2>{editor.item ? 'Update schedule' : 'Create a schedule'}</h2></div><button type="button" onClick={() => setEditor(null)} aria-label="Close"><X size={18} /></button></div>
          <label>Title<input value={editor.draft.title} onChange={(event) => setEditor((current) => current ? { ...current, draft: { ...current.draft, title: event.target.value } } : current)} placeholder="e.g. Daily news analysis" autoFocus /></label>
          <div className="schedule-kind-toggle" role="radiogroup" aria-label="Schedule type"><button type="button" className={editor.draft.kind === 'reminder' ? 'active' : ''} onClick={() => setEditor((current) => current ? { ...current, draft: { ...current.draft, kind: 'reminder' } } : current)}><CalendarDays size={15} /><span><strong>Reminder</strong><small>Mocu tells me at this time</small></span></button><button type="button" className={editor.draft.kind === 'agent' ? 'active' : ''} onClick={() => setEditor((current) => current ? { ...current, draft: { ...current.draft, kind: 'agent' } } : current)}><Bot size={15} /><span><strong>Agent task</strong><small>Run an agent automatically</small></span></button><button type="button" className={editor.draft.kind === 'system' ? 'active' : ''} onClick={() => setEditor((current) => current ? { ...current, draft: { ...current.draft, kind: 'system' } } : current)}><CalendarDays size={15} /><span><strong>Build system</strong><small>Run a saved workflow</small></span></button>
            <button type="button" className={editor.draft.kind === 'extension' ? 'active' : ''} onClick={() => setEditor({ ...editor, draft: { ...editor.draft, kind: 'extension' } })}>
              <Puzzle size={15} /><span><strong>Extension</strong><small>Run a command</small></span>
            </button>
          </div>
          <div className="schedule-form-row"><label>Date<input type="date" value={editor.draft.date} onChange={(event) => setEditor((current) => current ? { ...current, draft: { ...current.draft, date: event.target.value } } : current)} /></label><label>Time<input type="time" value={editor.draft.time} onChange={(event) => setEditor((current) => current ? { ...current, draft: { ...current.draft, time: event.target.value } } : current)} /></label></div>
          <label>Repeat<select value={editor.draft.recurrence} onChange={(event) => setEditor((current) => current ? { ...current, draft: { ...current.draft, recurrence: event.target.value as ScheduleRecurrence } } : current)}><option value="none">Does not repeat</option><option value="daily">Every day</option><option value="weekly">Every week</option><option value="monthly">Every month</option></select></label>
          {editor.draft.recurrence === 'weekly' ? <fieldset className="schedule-weekday-picker"><legend>Repeat on</legend>{(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const).map((label, day) => <label key={day} className={editor.draft.recurrenceWeekdays.includes(day as ScheduleWeekday) ? 'active' : ''}><input type="checkbox" checked={editor.draft.recurrenceWeekdays.includes(day as ScheduleWeekday)} onChange={() => setEditor((current) => {
            if (!current) return current;
            const currentDays = current.draft.recurrenceWeekdays;
            const nextDays = currentDays.includes(day as ScheduleWeekday)
              ? currentDays.filter((value) => value !== day)
              : [...currentDays, day as ScheduleWeekday].sort((a, b) => a - b);
            return { ...current, draft: { ...current.draft, recurrenceWeekdays: nextDays } };
          })} />{label}</label>)}</fieldset> : null}
          {editor.draft.kind === 'extension' ? <>
            <label>Extension
              <select value={editor.draft.extensionId} onChange={event => {
                const extensionId = event.target.value;
                setEditor({ ...editor, draft: { ...editor.draft, extensionId, commandId: '', extensionInput: '' } });
              }}>
                <option value="">Select an extension</option>
                {extensions.filter(e => e.manifest.commands?.some(c => !c.interactive)).map(({ manifest }) =>
                  <option key={manifest.id} value={manifest.id}>{manifest.name}</option>)}
              </select>
            </label>
            <label>Command
              <select disabled={!editor.draft.extensionId} value={editor.draft.commandId}
                onChange={event => setEditor({ ...editor, draft: { ...editor.draft, commandId: event.target.value, extensionInput: '' } })}>
                <option value="">Select an unattended command</option>
                {extensions.find(e => e.manifest.id === editor.draft.extensionId)?.manifest.commands?.filter(c => !c.interactive)
                  .map(c => <option key={c.id} value={c.id}>{c.title} · {c.id}</option>)}
              </select>
            </label>
            <label>Command input <span className="schedule-label-optional">Optional JSON</span>
              <textarea rows={3} placeholder='{"query": "daily report"}' value={editor.draft.extensionInput}
                onChange={event => setEditor({ ...editor, draft: { ...editor.draft, extensionInput: event.target.value } })} />
            </label>
          </> : editor.draft.kind === 'reminder' ? <label>Reminder message <span className="schedule-label-optional">Optional</span><textarea value={editor.draft.reminderText} onChange={(event) => setEditor((current) => current ? { ...current, draft: { ...current.draft, reminderText: event.target.value } } : current)} placeholder="What should Mocu remind you about?" rows={3} /></label> : <>{editor.draft.kind === 'system' ? <label>Build system<select value={editor.draft.systemId} onChange={(event) => setEditor((current) => current ? { ...current, draft: { ...current.draft, systemId: event.target.value } } : current)}><option value="">Select a saved system</option>{loadSystems().map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label> : <label>Agent<select value={editor.draft.agentName} onChange={(event) => setEditor((current) => current ? { ...current, draft: { ...current.draft, agentName: event.target.value } } : current)}><option value="">Select a saved agent</option>{agents.map((agent) => <option value={agent.agentName} key={agent.path}>{agent.agentName}</option>)}</select></label>}<label>{editor.draft.kind === 'system' ? 'Workflow input (optional)' : 'Agent instruction'}<textarea value={editor.draft.agentInput} onChange={(event) => setEditor((current) => current ? { ...current, draft: { ...current.draft, agentInput: event.target.value } } : current)} placeholder="What should the agent do when it runs?" rows={3} /></label></>}
          <label className="schedule-parallel-option">
            <input type="checkbox" checked={editor.draft.allowParallel} onChange={(event) => {
              const allowParallel = event.target.checked;
              setEditor((current) => current ? { ...current, draft: { ...current.draft, allowParallel } } : current);
            }} />
            <span><strong>Run in parallel</strong><small>Run with other tasks set to the same minute that also have this option enabled. Sequential tasks wait for that group, then run one at a time.</small></span>
          </label>
          <div className="schedule-modal-footer"><button type="button" className="schedule-cancel-button" onClick={() => setEditor(null)}>Cancel</button><button type="submit" className="schedule-save-button">{editor.item ? 'Save changes' : 'Create schedule'}</button></div>
        </form>
      </div> : null}
    </section>
  );
}
