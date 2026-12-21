import { ServerResponseError } from '../contracts/client';
import type { RunRequest } from '../contracts/execution';

type ChatMessage = { role: string; content: string };
const contextBudget = 192 * 1024;
const encoder = new TextEncoder();
const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length;

// Keep the newest complete messages within the coordinator's 256 KiB
// request limit, leaving room for execution metadata and policy resolution.
export function serverChatContext(messages: ChatMessage[]): ChatMessage[] {
  if (bytes(messages) <= contextBudget) return messages;
  const marker = { role: 'system', content: 'Earlier conversation messages were omitted to fit the server request limit. Use the recent conversation below.' };
  const recent: ChatMessage[] = [];
  let remaining = contextBudget - bytes([marker]);
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    const size = bytes(message) + 1;
    if (size > remaining) break;
    recent.unshift(message);
    remaining -= size;
  }
  if (!recent.length) throw new ServerResponseError('The latest message is too large for server chat. Shorten it or attach a project file.', 413);
  return [marker, ...recent];
}

// Older desktop versions queued the entire conversation. An input alone over
// 256 KiB could never have been accepted by the coordinator, so it is safe to
// compact such queued chat requests while preserving their submission IDs.
export function recoverServerChatInput(input: RunRequest['input']): RunRequest['input'] {
  if (!Array.isArray(input) || bytes(input) <= 256 * 1024) return input;
  if (!input.every(message => message && typeof message === 'object' && !Array.isArray(message) && typeof message.role === 'string' && typeof message.content === 'string')) return input;
  return serverChatContext(input as ChatMessage[]);
}
