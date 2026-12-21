import { describe, expect, it, vi } from 'vitest';
import type { OutboxEntry } from '../sync/connection';
import { createRemoteOutbox } from './remote-outbox';

const entry = (id: string, payload = '') => ({ id, connectionId: 'connection', url: 'https://server.example', graph: { payload }, dependencies: {}, input: null, placement: {} }) as unknown as OutboxEntry;

function fixture(initial: OutboxEntry[] = [], legacyValue: string | null = null) {
  let saved = initial;
  let old = legacyValue;
  const backend = {
    read: vi.fn(async () => structuredClone(saved)),
    write: vi.fn(async (value: OutboxEntry[]) => { saved = structuredClone(value); }),
  };
  const legacy = { getItem: vi.fn(() => old), removeItem: vi.fn(() => { old = null; }) };
  return { backend, legacy, outbox: createRemoteOutbox(backend, legacy), saved: () => saved, old: () => old };
}

describe('server outbox', () => {
  it('stores a large request and restores it on restart without localStorage quota', async () => {
    const f = fixture();
    const large = entry('large', 'x'.repeat(7 * 1024 * 1024));
    await f.outbox.enqueue(large);
    const restarted = createRemoteOutbox(f.backend, f.legacy);
    await restarted.initialize();
    expect(restarted.snapshot()).toEqual([large]);
    expect(f.legacy.removeItem).not.toHaveBeenCalled();
  });

  it('migrates pending entries once, retaining existing entries and deduplicating ids', async () => {
    const f = fixture([entry('saved')], JSON.stringify([entry('saved'), entry('old')]));
    await f.outbox.initialize();
    expect(f.saved().map(item => item.id)).toEqual(['saved', 'old']);
    expect(f.old()).toBeNull();
    expect(f.outbox.snapshot()).toEqual(f.saved());
  });

  it('preserves the legacy queue when migration fails and retries safely', async () => {
    const original = JSON.stringify([entry('old')]);
    const f = fixture([], original);
    f.backend.write.mockRejectedValueOnce(new Error('disk full'));
    await expect(f.outbox.initialize()).rejects.toThrow('disk full');
    expect(f.old()).toBe(original);
    await f.outbox.initialize();
    expect(f.saved().map(item => item.id)).toEqual(['old']);
  });

  it('serializes enqueue and removal, and does not report failed writes as saved', async () => {
    const f = fixture([entry('first')]);
    await Promise.all([f.outbox.enqueue(entry('second')), f.outbox.remove('first'), f.outbox.enqueue(entry('third'))]);
    expect(f.saved().map(item => item.id)).toEqual(['second', 'third']);
    f.backend.write.mockRejectedValueOnce(new Error('disk full'));
    await expect(f.outbox.enqueue(entry('failed'))).rejects.toThrow('disk full');
    expect(f.outbox.snapshot().map(item => item.id)).toEqual(['second', 'third']);
    await f.outbox.enqueue(entry('retry'));
    expect(f.saved().map(item => item.id)).toEqual(['second', 'third', 'retry']);
  });
});
