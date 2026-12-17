import { useSyncExternalStore } from 'react';

type Listener = () => void;
type RunProgress = { label: string };

const runs = new Map<string, RunProgress>();
const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function beginProjectRunProgress(chatId?: string) {
  const run = { label: '' };
  if (chatId) {
    const hadProgress = Boolean(runs.get(chatId)?.label);
    runs.set(chatId, run);
    if (hadProgress) notify();
  }

  return {
    report(label: string): void {
      if (!chatId || runs.get(chatId) !== run || run.label === label) return;
      run.label = label;
      notify();
    },
    finish(): void {
      if (!chatId || runs.get(chatId) !== run) return;
      runs.delete(chatId);
      notify();
    },
  };
}

export function getProjectRunProgress(chatId?: string): string {
  return chatId ? runs.get(chatId)?.label ?? '' : '';
}

export function useProjectRunProgress(chatId?: string): string {
  return useSyncExternalStore(subscribe, () => getProjectRunProgress(chatId));
}
