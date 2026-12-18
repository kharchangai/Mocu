import { afterEach, expect, it, vi } from 'vitest';
import { CHAT_ID_CONFIG_KEY } from '../chat/services/toolActivity';
import { createSchedule, listScheduleLogs, listSchedules } from './storage';
import { queueScheduleRun, rerunScheduleLog, startScheduler, stopScheduler, toLocalNaiveIso } from './scheduler';
import { scheduleTool } from './schedule-tool';

const { runCommand, files, runAgent, runSystem, systems } = vi.hoisted(() => ({
  runCommand: vi.fn().mockResolvedValue({ jsonrpc: '2.0', result: { success: true, output: 'ready' } }),
  files: new Map<string, string>(),
  runAgent: vi.fn(),
  runSystem: vi.fn(),
  systems: vi.fn(),
}));

vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@tauri-apps/api/path', () => ({
  appDataDir: async () => 'app',
  join: async (...parts: string[]) => parts.join('/'),
}));
vi.mock('@tauri-apps/plugin-fs', () => ({
  exists: async (path: string) => files.has(path),
  mkdir: vi.fn(),
  readTextFile: async (path: string) => files.get(path),
  writeTextFile: async (path: string, value: string) => { files.set(path, value); },
  rename: async (from: string, to: string) => {
    files.set(to, files.get(from)!);
    files.delete(from);
  },
  remove: async (path: string) => { files.delete(path); },
}));
vi.mock('../chat/agent/agent-runner', () => ({ runAgentByName: runAgent }));
vi.mock('../build/resources', () => ({ loadCatalog: vi.fn().mockResolvedValue({}) }));
vi.mock('../build/storage', () => ({ loadSystems: systems, validateGraph: vi.fn() }));
vi.mock('../build/system', () => ({ executeSystem: runSystem }));

vi.mock('../extensions/services/extension-scanner', () => ({
  scanInstalledExtensions: async () => [{ manifest: { id: 'reports', commands: [{ id: 'export' }, { id: 'promptUser', interactive: true }] } }],
}));
vi.mock('../extensions/services/extension-service', () => ({ executeExtensionCommand: runCommand }));

afterEach(() => {
  stopScheduler();
  vi.unstubAllGlobals();
});

it('isolates overlapping logs, runs sequential tasks one at a time, and reruns the original input', async () => {
  vi.stubGlobal('window', new EventTarget());
  const minute = toLocalNaiveIso(new Date(Date.now() - 3 * 60_000));
  const later = toLocalNaiveIso(new Date(Date.now() - 2 * 60_000));
  await createSchedule({
    title: 'Interrupted',
    kind: 'agent',
    agentName: 'interrupted',
    agentInput: 'Interrupted input',
    time: minute,
    status: 'running',
    lastRunAt: new Date(Date.now() - 4 * 60_000).toISOString(),
    recurrence: 'daily',
  });
  for (const [title, time, allowParallel] of [
    ['first', minute, undefined],
    ['parallel-a', minute, true],
    ['parallel-b', minute, true],
    ['second', minute, false],
    ['next-slot', later, true],
  ] as const) {
    await createSchedule({ title, kind: 'agent', agentName: title, agentInput: 'Saved input', time, allowParallel, recurrence: 'daily' });
  }

  const release = new Map<string, () => void>();
  const started = () => runAgent.mock.calls.map(([name]) => name);
  runAgent.mockImplementation((name, _input, _path, config) => {
    window.dispatchEvent(new CustomEvent('mocu_tool_activity', {
      detail: { chatId: config.configurable[CHAT_ID_CONFIG_KEY], tool: 'tool-for-' + name, status: 'done' },
    }));
    window.dispatchEvent(new CustomEvent('mocu_tool_activity', {
      detail: { chatId: 'another-chat', tool: 'unrelated', status: 'done' },
    }));
    return new Promise<string>((resolve, reject) => {
      release.set(name, () => name === 'first' ? reject(new Error('Agent failed')) : resolve('Done'));
    });
  });
  startScheduler();
  await vi.waitFor(() => expect(started()).toEqual(['parallel-a', 'parallel-b']));
  release.get('parallel-a')!();
  await vi.waitFor(async () => expect((await listScheduleLogs()).find((log) => log.agentName === 'parallel-a')?.status).toBe('completed'));
  expect(started()).toHaveLength(2);
  release.get('parallel-b')!();
  await vi.waitFor(() => expect(started().slice(-1)[0]).toBe('first'));
  expect(started()).not.toContain('second');
  release.get('first')!();
  await vi.waitFor(() => expect(started().slice(-1)[0]).toBe('second'));
  release.get('second')!();
  await vi.waitFor(() => expect(started().slice(-1)[0]).toBe('next-slot'));
  release.get('next-slot')!();
  await vi.waitFor(async () => expect((await listSchedules()).every((item) => item.status === 'pending')).toBe(true));

  const logs = await listScheduleLogs();
  expect(logs).toHaveLength(6);
  const interrupted = logs.find((log) => log.agentName === 'interrupted');
  expect(interrupted).toMatchObject({ status: 'failed', trigger: 'scheduled' });
  expect(interrupted?.error).toMatch(/stopped before/);
  expect(started()).not.toContain('interrupted');
  for (const log of logs.filter((log) => log.id !== interrupted?.id)) {
    expect(log.entries.filter((entry) => entry.kind === 'tool').map((entry) => entry.message)).toEqual([
      'tool-for-' + log.agentName + ' · done',
    ]);
  }
  expect(logs.find((log) => log.agentName === 'first')).toMatchObject({ status: 'failed', error: 'Agent failed' });

  const previous = logs.find((log) => log.agentName === 'parallel-a')!;
  const schedulesBefore = await listSchedules();
  runAgent.mockResolvedValueOnce('New result');
  const rerun = await rerunScheduleLog(previous);
  expect(rerun).toMatchObject({ trigger: 'manual', status: 'completed', output: 'New result' });
  expect(rerun.id).not.toBe(previous.id);
  expect(runAgent.mock.calls.slice(-1)[0]?.slice(0, 2)).toEqual(['parallel-a', 'Saved input']);
  expect(await listSchedules()).toEqual(schedulesBefore);

  const updated = await scheduleTool.invoke({ action: 'update', id: previous.scheduleId, allowParallel: false });
  expect(updated).toContain('execution: sequential');
  runAgent.mockResolvedValueOnce('Requested through the tool');
  expect(await scheduleTool.invoke({ action: 'run', id: previous.scheduleId })).toContain('Queued');
  await vi.waitFor(async () => expect(await listScheduleLogs()).toEqual(expect.arrayContaining([
    expect.objectContaining({ trigger: 'manual', status: 'completed', output: 'Requested through the tool' }),
  ])));
});

it('retains the Build system ID and optional input when running and rerunning a schedule', async () => {
  vi.stubGlobal('window', new EventTarget());
  const graph = { id: 'report', name: 'Report', nodes: [], edges: [] };
  systems.mockReturnValue([graph]);
  runSystem.mockResolvedValue({ report: 'ready' });
  const item = await createSchedule({ title: 'Run report', kind: 'system', systemId: graph.id, time: '2099-01-01T10:00' });
  expect(item.systemId).toBe(graph.id);
  const log = await queueScheduleRun(item);
  expect(log).toMatchObject({ kind: 'system', systemId: graph.id, triggerInput: '', output: '{"report":"ready"}' });
  await rerunScheduleLog(log);
  expect(runSystem).toHaveBeenLastCalledWith(graph, {}, '', expect.any(AbortSignal), expect.any(Function));
});


it('discovers and schedules systems and unattended extension commands through chat', async () => {
  vi.stubGlobal('window', new EventTarget());
  systems.mockReturnValue([{ id: 'daily', name: 'Daily report' }]);
  const time = '2099-01-01T10:00';
  const targets = await scheduleTool.invoke({ action: 'targets' });
  expect(targets).toContain('daily');
  expect(targets).toContain('export');
  expect(targets).not.toContain('promptUser');
  expect(await scheduleTool.invoke({ action: 'create', time, kind: 'system', systemId: 'missing', title: 'Bad' })).toContain('error');
  expect(await scheduleTool.invoke({ action: 'create', time, kind: 'system', systemId: 'daily', title: 'Daily job', systemInput: 'weekly' })).toContain('Schedule created');
  const item = (await listSchedules()).find(s => s.systemId === 'daily')!;
  expect(item.agentInput).toBe('weekly');
  const patch = { action: 'update', id: item.id, kind: 'extension', extensionId: 'reports', commandId: 'export' } as const;
  expect(await scheduleTool.invoke({ ...patch, extensionInput: '{' })).toContain('valid JSON');
  expect(await scheduleTool.invoke({ ...patch, extensionInput: '{"day":2}' })).toContain('Schedule updated');
  const updated = (await listSchedules()).find(s => s.id === item.id)!;
  expect(updated.systemId).toBeUndefined();
  const log = await queueScheduleRun(updated);
  expect(log).toMatchObject({ extensionId: 'reports', commandId: 'export', status: 'completed', output: 'ready' });
  await rerunScheduleLog(log);
  expect(runCommand).toHaveBeenLastCalledWith(expect.anything(), 'export', { day: 2 });
  runCommand.mockResolvedValueOnce({ success: false, error: 'Export failed' });
  expect(await queueScheduleRun(updated)).toMatchObject({ status: 'failed', error: 'Export failed' });
  expect(await scheduleTool.invoke({ action: 'create', time, title: 'No input', kind: 'extension',
    extensionId: 'reports', commandId: 'export' })).toContain('Schedule created');
});
