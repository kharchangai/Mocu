import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { expect, it } from 'vitest';
import { extensionEntry } from './extension-authoring';

it('runs generated commands with concurrent host requests, errors and ordinary inputs', async () => {
  const child = spawn(process.execPath, ['-e', extensionEntry(`
    const handlers = {
      decide: async (input, { hostRequest }) => hostRequest('mocu.decision.ask', {
        state: input, questions: { relevant: { type: 'noul', criteria: {true: 'Yes', false: 'No'} } }
      }),
      echo: async (input, {config, context}) => ({ input, config, context })
    };
  `)], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = createInterface({ input: child.stdout });
  const messages = lines[Symbol.asyncIterator]();
  const send = (value: unknown) => child.stdin.write(JSON.stringify(value) + '\n');
  const receive = async () => {
    const message = await messages.next();
    if (message.done) throw new Error('Extension process closed before responding');
    return JSON.parse(message.value);
  };
  const execute = (id: number, command: string, input: unknown) =>
    send({ jsonrpc: '2.0', id, method: 'extension.execute', params: { command, input, config: {enabled: true}, context: {source: 'test'} } });
  try {
    execute(1, 'decide', 'first');
    execute(2, 'decide', 'second');
    const first = await receive();
    const second = await receive();
    expect(first).toMatchObject({method: 'mocu.decision.ask', params: {state: 'first', questions: {relevant: {type: 'noul'}}}});
    expect(second.params.state).toBe('second');
    expect(first.id).not.toBe(second.id);
    send({jsonrpc: '2.0', id: second.id, error: {code: -32603, message: 'Model not configured'}});
    expect(await receive()).toEqual({jsonrpc: '2.0', id: 2, result: {success: false, error: 'Model not configured'}});
    const result = {answers: {relevant: {noul: 0.8}}};
    send({jsonrpc: '2.0', id: first.id, result});
    expect(await receive()).toEqual({jsonrpc: '2.0', id: 1, result: {success: true, output: result}});
    execute(3, 'echo', 'plain');
    expect(await receive()).toMatchObject({id: 3, result: {success: true, output: {input: 'plain', config: {enabled: true}, context: {source: 'test'}}}});
  } finally {
    lines.close();
    child.kill();
  }
});
