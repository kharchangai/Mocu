import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it, vi } from 'vitest';
import { createDesktopMcpServer } from './desktop-mcp-tools';

it('discovers new commands and passes arguments and desktop errors over MCP', async () => {
  const schema = { type: 'object', properties: { confirm: { const: true }, input: {} } };
  const name = 'future.command';
  const callDesktop = vi.fn(async (command: string, args: object) => {
    if (command === 'commands') return { version: 1, commands: [{ name, description: 'An example command', input: schema }] };
    if (!('confirm' in args)) throw new Error('Desktop confirmation required');
    return { id: 'operation-id' };
  });
  const server = createDesktopMcpServer(callDesktop);
  const client = new Client({ name: 'test-client', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const { tools } = await client.listTools();
    expect(tools.map(({ name, annotations }) => [name, annotations?.readOnlyHint])).toEqual([
      ['mocu_commands', true], ['mocu_run', false],
    ]);
    const call = (name: string, args: object) => client.callTool({ name, arguments: { ...args } });
    expect(await call('mocu_commands', {})).toMatchObject({
      content: [{ text: JSON.stringify({ version: 1, commands: [{ name, description: 'An example command' }] }) }],
    });
    expect(await call('mocu_commands', { command: name })).toMatchObject({
      content: [{ text: JSON.stringify({ name, description: 'An example command', input: schema }) }],
    });
    expect(await call('mocu_run', { command: name })).toMatchObject({
      isError: true, content: [{ text: 'Desktop confirmation required' }],
    });
    expect(callDesktop).toHaveBeenLastCalledWith(name, {});
    const args = { confirm: true, input: { values: [0, false, null, 'مکو'] } };
    expect(await call('mocu_run', { command: name, args })).toMatchObject({
      content: [{ text: '{"id":"operation-id"}' }],
    });
    expect(callDesktop).toHaveBeenLastCalledWith(name, args);
    callDesktop.mockClear();
    expect(await call('mocu_run', { command: name, args: ['invalid'] })).toMatchObject({ isError: true });
    expect(callDesktop).not.toHaveBeenCalled();
  } finally {
    await client.close();
    await server.close();
  }
});
