import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getJevDecision } from '../tools/decision/Jev_model';
import { reportToolOutput, superviseTool, ToolDurationError } from './tool-duration';
import { ToolExecutor } from './tool-executor';
import { terminalExecutionTool } from '../tools/terminal_execution_tool';
import { toolInvocationConfig } from './tool-duration';

vi.mock('../tools/decision/Jev_model', () => ({ getJevDecision: vi.fn() }));
const { spawn, kill } = vi.hoisted(() => ({ spawn: vi.fn(), kill: vi.fn() }));
vi.mock('@tauri-apps/plugin-shell', () => ({
  Command: { create: () => ({ stdout: { on: vi.fn() }, stderr: { on: vi.fn() }, on: vi.fn(), spawn }) },
}));

const decide = vi.mocked(getJevDecision);
const never = () => new Promise<never>(() => undefined);
const pick = (choice: string) => ({ answers: { next: { choice } } });

beforeEach(() => {
  vi.useFakeTimers();
  decide.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

it.each(['generate_video', 'mcp_call_tool', 'agent_builder'])('does not time out a slow %s tool', async (name) => {
  decide.mockResolvedValue(pick('stop'));
  let finish!: (value: string) => void;
  const result = superviseTool({ name, args: {} }, () =>
    new Promise<string>((resolve) => { finish = resolve; }));
  const outcome = result.catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(601_000);
  expect(decide).not.toHaveBeenCalled();
  finish('done');
  await expect(outcome).resolves.toBe('done');
});

it('aborts a stalled tool and gives control back to the agent with the reason', async () => {
  decide.mockResolvedValue(pick('stop'));
  const stopped = vi.fn();
  const executor = new ToolExecutor();
  executor.registerTool({
    name: 'terminal_executor',
    description: 'Terminal',
    execute: (_args, context) => {
      (context?.signal as AbortSignal).addEventListener('abort', stopped);
      return never();
    },
  });
  const result = executor.execute('terminal_executor', { command: 'my-command SECRET' }).catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(59_999);
  expect(decide).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(await result).toBeInstanceOf(ToolDurationError);
  expect(stopped).toHaveBeenCalledOnce();
  expect(decide).toHaveBeenCalledOnce();
  expect(JSON.stringify(decide.mock.calls[0][0].state)).not.toContain('SECRET');
});

it('honors an explicit delay before reviewing the remaining work', async () => {
  decide.mockResolvedValue(pick('wait_30'));
  let finish!: (value: string) => void;
  const result = superviseTool({ name: 'terminal_executor', args: { command: 'Start-Sleep -Seconds 90; Get-Date' } },
    () => new Promise<string>((resolve) => { finish = resolve; }));
  await vi.advanceTimersByTimeAsync(89_999);
  expect(decide).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(decide).toHaveBeenCalledOnce();
  finish('done');
  await expect(result).resolves.toBe('done');
});

it('keeps waiting while GitHub reports real pending work even if Decision recommends stopping', async () => {
  decide.mockResolvedValue(pick('stop'));
  let signal: AbortSignal | undefined;
  let finish!: (value: string) => void;
  const notices: string[] = [];
  const result = superviseTool({
    name: 'terminal_executor', args: { command: 'gh run watch 1234' },
    onToolStatus: (notice) => notices.push(notice),
  }, (runningSignal) => {
    signal = runningSignal;
    return new Promise<string>((resolve) => { finish = resolve; });
  });
  await vi.advanceTimersByTimeAsync(50_000);
  reportToolOutput(signal, 'Refreshing run status. Private text');
  await vi.advanceTimersByTimeAsync(10_000);
  expect(decide.mock.calls[0][0].state).toMatchObject({ externalJobReportedPending: true });
  expect(JSON.stringify(decide.mock.calls[0][0].state)).not.toContain('Private text');
  expect(notices).toContain('Waiting for GitHub. Checking again in 60s…');
  await vi.advanceTimersByTimeAsync(40_000);
  finish('finished');
  await expect(result).resolves.toBe('finished');
});

it('passes the timeout signal through the actual terminal tool and kills its child', async () => {
  decide.mockResolvedValue(pick('stop'));
  kill.mockReset().mockResolvedValue(undefined);
  spawn.mockReset().mockResolvedValue({ kill });
  const terminal = terminalExecutionTool();
  const executor = new ToolExecutor();
  executor.registerTool({
    name: terminal.name,
    description: terminal.description,
    execute: (args, context) => terminal.invoke(args as { command: string }, toolInvocationConfig(undefined, context)),
  });
  const result = executor.execute('terminal_executor', { command: 'my-command' }).catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await result).toBeInstanceOf(ToolDurationError);
  expect(kill).toHaveBeenCalledOnce();
});

it('never waits beyond ten minutes even when Decision approves more time', async () => {
  decide.mockResolvedValue(pick('wait_480'));
  const result = superviseTool({ name: 'terminal_executor', args: {} }, never).catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(await result).toMatchObject({ name: 'ToolDurationError', detail: 'The tool reached the 10-minute execution limit.' });
});

it('reviews the terminal inside a delegated agent without reviewing the agent itself', async () => {
  decide.mockResolvedValue(pick('stop'));
  let finish!: (value: string) => void;
  const task = superviseTool({ name: 'agent_builder', args: {} }, (signal) =>
    superviseTool({ name: 'terminal_executor', args: { command: 'gh run watch 1234' }, signal },
      () => new Promise<string>((resolve) => { finish = resolve; })));
  await vi.advanceTimersByTimeAsync(100_000);
  expect(decide).toHaveBeenCalledOnce();
  expect(decide.mock.calls[0][0].state).toMatchObject({ tool: 'terminal_executor' });
  finish('completed');
  await expect(task).resolves.toBe('completed');
});

it('stops promptly when the user cancels or the Decision service is unavailable', async () => {
  decide.mockRejectedValue(new Error('Missing API key'));
  const stalled = superviseTool({ name: 'terminal_executor', args: { command: 'my-command' } }, never).catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await stalled).toBeInstanceOf(ToolDurationError);

  const controller = new AbortController();
  const cancelled = superviseTool({ name: 'some_tool', args: {}, signal: controller.signal }, never).catch((error: unknown) => error);
  controller.abort();
  expect(await cancelled).toMatchObject({ name: 'AbortError' });
});
