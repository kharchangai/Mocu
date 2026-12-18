import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivityPanel, ConversationTrace, splitActivity } from './ProjectActivity';
import { createAgentModelTrace } from '../services/agentTrace';
import { dispatchAgentAnswerDelta, dispatchAgentToolActivity, type AgentToolActivity } from '../services/toolActivity';

vi.mock('../services/toolActivity', async importOriginal => ({
  ...await importOriginal<typeof import('../services/toolActivity')>(),
  dispatchAgentAnswerDelta: vi.fn(),
  dispatchAgentToolActivity: vi.fn(),
}));

const items: AgentToolActivity[] = [
  { id: 'm', tool: 'read_file', args: { path: 'main.md' }, status: 'done' },
  { id: 'a', tool: 'agent_review', status: 'running' },
  { id: 'b', tool: 'agent_review', status: 'done', result: 'second result' },
  { id: 'b:x', ownerRunId: 'b', tool: 'read_file', args: { path: 'second.md' }, status: 'done' },
  { id: 'a:x', ownerRunId: 'a', tool: 'read_file', args: { path: 'first.md' }, status: 'running' },
];

describe('delegated activity', () => {
  it('keeps concurrent runs of the same agent separate from parent actions', () => {
    const { main, logs } = splitActivity(items);
    expect(main).toEqual([items[0]]);
    expect(logs.get('a')).toEqual([items[4]]);
    expect(logs.get('b')).toEqual([items[3]]);
    const inline = renderToStaticMarkup(createElement(ConversationTrace, { activities: items, open: vi.fn() }));
    expect(inline).toContain('main.md');
    expect(inline).not.toContain('second.md');
    const panel = renderToStaticMarkup(createElement(ActivityPanel, { activities: items, selected: 'b', select: vi.fn(), close: vi.fn() }));
    expect(panel).toContain('second.md');
    expect(panel).toContain('second result');
    expect(panel).not.toContain('first.md');
    expect(panel).not.toContain('main.md');
  });
  it('does not replace the main answer with child streaming text', () => {
    const trace = createAgentModelTrace('chat', { mode: 'answer', ownerRunId: 'a' });
    trace.begin();
    trace.onText('child text');
    trace.finish({ hasToolCalls: false });
    expect(dispatchAgentAnswerDelta).not.toHaveBeenCalled();
    expect(dispatchAgentToolActivity).toHaveBeenCalledWith(expect.objectContaining({ ownerRunId: 'a', text: 'child text', status: 'done' }));
  });
});
