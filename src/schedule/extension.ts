import { scanInstalledExtensions } from '../extensions/services/extension-scanner';
import { executeExtensionCommand } from '../extensions/services/extension-service';
import type { ScheduleItem } from './types';

export function parseCommandInput(input?: string) {
  if (!input?.trim()) return null;
  try { return JSON.parse(input); }
  catch { throw new Error('Extension input must be valid JSON or left empty.'); }
}

export async function resolveCommand(item: Partial<ScheduleItem>) {
  if (!item.extensionId || !item.commandId) throw new Error('Choose an extensionId and commandId using action=targets.');
  const extension = (await scanInstalledExtensions()).find(e => e.manifest.id === item.extensionId);
  const command = extension?.manifest.commands?.find(c => c.id === item.commandId);
  if (!extension || !command) throw new Error('Extension command unavailable. Check the installed extension and command ID.');
  if (command.interactive) throw new Error('Interactive commands require a chat and cannot run unattended.');
  return { extension, command, input: parseCommandInput(item.agentInput) };
}

export async function runScheduledCommand(item: Partial<ScheduleItem>) {
  const { extension, command, input } = await resolveCommand(item);
  let reply = await executeExtensionCommand(extension, command.id, input);
  if (reply && typeof reply === 'object' && 'jsonrpc' in reply && reply.jsonrpc === '2.0') {
    if ('error' in reply && reply.error) {
      const error = reply.error;
      throw new Error(typeof error === 'object' && 'message' in error ? String(error.message) : String(error));
    }
    if ('result' in reply) reply = reply.result;
  }
  if (reply && typeof reply === 'object' && 'success' in reply) {
    if (reply.success === false) throw new Error('error' in reply ? String(reply.error) : 'Extension command failed.');
    if ('output' in reply) return reply.output;
  }
  return reply;
}
