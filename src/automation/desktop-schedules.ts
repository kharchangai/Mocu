import { z } from 'zod';
import { loadSystems, validateGraph } from '../build/storage';
import { findAvailableAgent } from '../chat/agent/agent-loader';
import { alignToSelectedWeekday } from '../schedule/recurrence';
import { resolveCommand } from '../schedule/extension';
import { toLocalNaiveIso } from '../schedule/scheduler';
import { createSchedule, deleteSchedule, getSchedule, updateSchedule } from '../schedule/storage';
import type { ScheduleItem } from '../schedule/types';

const weekdays = z.array(z.union([
  z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4),
  z.literal(5), z.literal(6),
])).min(1).max(7);

export const scheduleFields = z.strictObject({
  title: z.string().trim().min(1).max(150),
  kind: z.enum(['reminder', 'agent', 'system', 'extension']),
  time: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
  recurrence: z.enum(['none', 'daily', 'weekly', 'monthly']).optional(),
  recurrenceWeekdays: weekdays.optional(),
  allowParallel: z.boolean().optional(),
  reminderText: z.string().optional(),
  agentName: z.string().optional(),
  systemId: z.string().optional(),
  extensionId: z.string().optional(),
  commandId: z.string().optional(),
  agentInput: z.string().optional(),
});

type Fields = z.infer<typeof scheduleFields>;

async function validateSchedule(fields: Fields) {
  const date = new Date(fields.time);
  if (Number.isNaN(date.getTime()) || toLocalNaiveIso(date) !== fields.time) throw new Error('Invalid local schedule time');
  const recurrence = fields.recurrence ?? 'none';
  const days = recurrence === 'weekly' ? fields.recurrenceWeekdays : undefined;
  if (fields.recurrenceWeekdays && recurrence !== 'weekly') throw new Error('Weekdays are only used for weekly schedules');
  const time = days ? alignToSelectedWeekday(fields.time, days) : fields.time;
  if (fields.kind === 'system') {
    const system = loadSystems().find(item => item.id === fields.systemId);
    if (!system) throw new Error('Choose a saved system ID');
    validateGraph(system);
  }
  if (fields.kind === 'agent' && (!fields.agentName || !fields.agentInput?.trim() || !await findAvailableAgent(fields.agentName))) {
    throw new Error('Choose a saved agent and supply an instruction');
  }
  const payload = {
    ...fields, time, recurrence, recurrenceWeekdays: days ? [...new Set(days)] : undefined,
    recurrenceStartTime: days ? time : undefined,
    status: 'pending' as const,
    reminderText: fields.kind === 'reminder' ? fields.reminderText?.trim() || fields.title : undefined,
    agentName: fields.kind === 'agent' ? fields.agentName : undefined,
    systemId: fields.kind === 'system' ? fields.systemId : undefined,
    extensionId: fields.kind === 'extension' ? fields.extensionId : undefined,
    commandId: fields.kind === 'extension' ? fields.commandId : undefined,
    agentInput: fields.kind === 'reminder' ? undefined : fields.agentInput,
  };
  if (fields.kind === 'extension') await resolveCommand(payload);
  return payload;
}

const editable = (item: ScheduleItem) => !item.remote && item.status !== 'running';

export async function createLocalSchedule(fields: Fields) {
  return createSchedule(await validateSchedule(fields));
}

export async function replaceLocalSchedule(id: string, fields: Fields) {
  const current = await getSchedule(id);
  if (!current || !editable(current)) throw new Error('Choose a local schedule that is not running');
  const patch = await validateSchedule(fields);
  const updated = await updateSchedule(id, patch, item => editable(item) && JSON.stringify(item) === JSON.stringify(current));
  if (!updated) throw new Error('Schedule changed; read it again before editing');
  return updated;
}

export async function removeLocalSchedule(id: string) {
  if (!await deleteSchedule(id, editable)) throw new Error('Choose a local schedule that is not running');
  return { deleted: id };
}
