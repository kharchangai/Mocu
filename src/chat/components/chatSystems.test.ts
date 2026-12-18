import { describe, expect, it, vi } from 'vitest';
import { chatSystems, systemGuidance, systemSelection } from './chatSystems';
import { cachedDirectoryReader, searchProjectFilesRecursively } from './fileMentionAutocomplete';

vi.mock('../../build/storage', () => ({
  loadSystems: () => ['Report', 'Report daily', 'خلاصه', 'خلاصه'].map((name, i) => ({ id: 'key' + i, name, nodes: [] })),
}));

describe('chat system selection', () => {
  it('resolves multiword names, duplicate labels and chat pins by id', () => {
    const systems = chatSystems();
    expect(systemSelection('hello', systems)).toBeUndefined();
    expect(systemSelection('/system Report daily /system خلاصه [key2]', systems, ['key1', 'key0'])).toEqual(['key1', 'key0', 'key2']);
    expect(systemGuidance(['key1'])).toContain('Report daily');
    expect(systemGuidance(['key1'])).not.toContain('key0');
  });
});

describe('incremental file search', () => {
  it('shares reads, searches build source folders and streams early hits', async () => {
    const file = (name: string) => ({ name, isFile: true, isDirectory: false });
    const read = vi.fn(async (path: string) => path ? [file('chart.ts')] :
      [file('chat.ts'), { name: 'build', isDirectory: true, isFile: false }]);
    const cached = cachedDirectoryReader(read);
    const partial = vi.fn();
    const [first, second] = await Promise.all([
      searchProjectFilesRecursively(cached, 'cha', '', () => false, {onResults: partial}),
      searchProjectFilesRecursively(cached, 'chart'),
    ]);
    expect(partial.mock.calls[0][0]).toHaveLength(1);
    expect(first).toHaveLength(2);
    expect(second[0].relativePath).toBe('build/chart.ts');
    expect(read).toHaveBeenCalledTimes(2);
  });
  it('discards results after cancellation', async () => {
    let stopped = false;
    const partial = vi.fn();
    const result = await searchProjectFilesRecursively(async () => {
      stopped = true;
      return [{ name: 'file.txt', isFile: true, isDirectory: false }];
    }, 'file', '', () => stopped, { onResults: partial });
    expect(result).toEqual([]);
    expect(partial).not.toHaveBeenCalled();
  });
});
