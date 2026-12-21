import { describe, expect, it, vi } from 'vitest';
import { Client } from '../contracts/client';
import { sendOutbox, type OutboxEntry } from './connection';
import { serverChatContext } from './chat-context';

const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const message = (content: string, role = 'user') => ({role, content});
function queued(input: OutboxEntry['input']): OutboxEntry {
  return {id:'existing-request',connectionId:'c',url:'http://localhost:8787',graph:{id:'chat',name:'Chat',projectPath:'',nodes:[],edges:[]},dependencies:{},input,placement:{mode:'server_only',strategy:'once'},target:{chatId:'chat',projectPath:''}};
}

describe('server chat delivery', () => {
  it('keeps recent complete messages and counts UTF-8 bytes', () => {
    const history = [message('ف'.repeat(4_000_000)), message('previous', 'assistant'), message('current')];
    const result = serverChatContext(history);
    expect(size(result)).toBeLessThanOrEqual(192 * 1024);
    expect(result[0].role).toBe('system');
    expect(result.slice(1)).toEqual(history.slice(1));
    expect(serverChatContext(result)).toBe(result);
  });
  it('keeps short history and rejects a single oversized new message', () => {
    const history = [message('hello')];
    expect(serverChatContext(history)).toBe(history);
    expect(() => serverChatContext([message('x'.repeat(300_000))])).toThrow('latest message is too large');
  });
  it('recovers the old queued chat under the coordinator size ceiling with the same request ID', async () => {
    const input = [message('x'.repeat(9_000_000)), message('current')];
    const entry = queued(input);
    const transport = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).endsWith('/releases')) return Response.json({id:'release'});
      expect(size(JSON.parse(String(init?.body)))).toBeLessThan(256 * 1024);
      const request = JSON.parse(String(init?.body));
      expect(request.requestId).toBe(entry.id);
      expect(request.input.at(-1)).toEqual(message('current'));
      return Response.json({id:'run',status:'queued'});
    });
    await expect(sendOutbox(new Client(entry.url,'',transport),entry)).resolves.toEqual({id:'run',status:'queued'});
    expect(entry.input).toBe(input);
    expect(transport).toHaveBeenCalledTimes(2);
  });
  it('rejects large non-chat requests before sending them', async () => {
    const entry = {...queued('x'.repeat(2_000_000)),target:undefined};
    const transport = vi.fn<typeof fetch>();
    await expect(sendOutbox(new Client(entry.url,'',transport),entry)).rejects.toThrow('256 KiB');
    expect(transport).not.toHaveBeenCalled();
  });
});
