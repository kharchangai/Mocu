import { expect, it, vi } from 'vitest';
import { abortChatRun, beginChatRun, endChatRun, getRunningChatIds } from './chatRuns';
import { dispatchAgentToolActivity, resolveActivityChatId } from './toolActivity';

it('claims each conversation separately and rejects a duplicate run for the same chat', () => {
  const first = beginChatRun('first')!;
  const second = beginChatRun('second')!;
  try {
    expect(beginChatRun('first')).toBeNull();
    expect(getRunningChatIds()).toEqual(['first', 'second']);

    abortChatRun('first');
    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(false);

    endChatRun('first', second);
    expect(getRunningChatIds()).toEqual(['first', 'second']);
    endChatRun('first', first);
    expect(getRunningChatIds()).toEqual(['second']);
  } finally {
    endChatRun('first', first);
    endChatRun('second', second);
  }
});

it('does not redirect ambiguous unscoped tool updates to another chat', () => {
  vi.stubGlobal('window', new EventTarget());
  try {
    const activity = { id: 'shared-call', tool: 'test', status: 'running' as const };
    dispatchAgentToolActivity({ ...activity, chatId: 'first' });
    expect(resolveActivityChatId(activity.id)).toBe('first');
    dispatchAgentToolActivity({ ...activity, chatId: 'second' });
    expect(resolveActivityChatId(activity.id)).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
  }
});
