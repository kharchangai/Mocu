import { useSyncExternalStore } from 'react';
import type { OutboxEntry } from '../sync/connection';

const legacyKey = 'mocu-server-outbox-v1';
const databaseName = 'mocu-server-outbox';
const storeName = 'queue';

type QueueBackend = { read(): Promise<OutboxEntry[]>; write(entries: OutboxEntry[]): Promise<void> };

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Cannot open server outbox'));
    request.onblocked = () => reject(new Error('Server outbox database is blocked'));
  });
}

const indexedDbBackend: QueueBackend = {
  async read() {
    const db = await openDatabase();
    try {
      return await new Promise<OutboxEntry[]>((resolve, reject) => {
        const transaction = db.transaction(storeName, 'readonly');
        const request = transaction.objectStore(storeName).get('entries');
        transaction.oncomplete = () => resolve(request.result ?? []);
        transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error('Cannot read server outbox'));
      });
    } finally { db.close(); }
  },
  async write(entries) {
    const db = await openDatabase();
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(storeName, 'readwrite');
        transaction.objectStore(storeName).put(entries, 'entries');
        transaction.oncomplete = () => resolve();
        transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error('Cannot save server outbox'));
      });
    } finally { db.close(); }
  },
};

// Serialize local changes so a sync completion cannot overwrite a concurrent enqueue.
export function createRemoteOutbox(backend: QueueBackend, legacy: Pick<Storage, 'getItem' | 'removeItem'>) {
  let entries: OutboxEntry[] = [];
  let ready: Promise<void> | undefined;
  let operations: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(listener => listener());
  function initialize() {
    if (!ready) {
      ready = (async () => {
        const saved = await backend.read();
        if (!Array.isArray(saved)) throw new Error('Invalid saved server outbox');
        const old = legacy.getItem(legacyKey);
        if (old !== null) {
          const parsed: unknown = JSON.parse(old);
          if (!Array.isArray(parsed)) throw new Error('Invalid legacy server outbox');
          const ids = new Set(saved.map(item => item.id));
          const merged = [...saved, ...(parsed as OutboxEntry[]).filter(item => !ids.has(item.id))];
          await backend.write(merged);
          legacy.removeItem(legacyKey);
          entries = merged;
        } else entries = saved;
        notify();
      })().catch(error => { ready = undefined; throw error; });
    }
    return ready;
  }
  function change(update: (current: OutboxEntry[]) => OutboxEntry[]) {
    const result = operations.then(async () => {
      await initialize();
      const next = update(entries);
      if (next === entries) return;
      await backend.write(next);
      entries = next;
      notify();
    });
    operations = result.catch(() => undefined);
    return result;
  }
  return {
    initialize,
    snapshot: () => entries,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    enqueue(entry: OutboxEntry) { return change(current => {
      if (current.some(item => item.id === entry.id)) return current;
      if (current.length >= 100) throw new Error('Server outbox full');
      return [...current, entry];
    }); },
    remove(id: string) { return change(current => current.filter(item => item.id !== id)); },
  };
}

const outbox = createRemoteOutbox(indexedDbBackend, {
  getItem: key => localStorage.getItem(key),
  removeItem: key => localStorage.removeItem(key),
});
export const initializeOutbox = outbox.initialize;
export const pendingOutbox = outbox.snapshot;
export const enqueueOutbox = outbox.enqueue;
export const removeOutbox = outbox.remove;
export function usePendingRemote() {
  return useSyncExternalStore(outbox.subscribe, outbox.snapshot, outbox.snapshot);
}
