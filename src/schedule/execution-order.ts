import type { ScheduleItem } from './types';

/** Each local minute runs as a batch. Only opted-in tasks in that minute can overlap. */
export async function runScheduleSlots(
  items: ScheduleItem[],
  execute: (item: ScheduleItem) => Promise<void>,
): Promise<void> {
  const slots = new Map<string, ScheduleItem[]>();
  const ordered = [...items].sort((a, b) => a.time.localeCompare(b.time) || a.createdAt.localeCompare(b.createdAt));
  for (const item of ordered) {
    const minute = item.time.slice(0, 16);
    const slot = slots.get(minute) ?? [];
    slot.push(item);
    slots.set(minute, slot);
  }
  for (const slot of slots.values()) {
    await Promise.all(slot.filter((item) => item.allowParallel).map(execute));
    for (const item of slot) {
      if (!item.allowParallel) await execute(item);
    }
  }
}
