import { loadSystems } from '../../build/storage';
import { resolveSlashMentions } from './slashResourceResolver';

export type ChatSystem = { id: string; name: string; description: string };

export function chatSystems(): ChatSystem[] {
  const systems = loadSystems();
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const { name } of systems) {
    if (names.has(name.toLowerCase())) duplicates.add(name.toLowerCase());
    names.add(name.toLowerCase());
  }
  return systems.map(({ id, name, nodes }) => ({
    id, name: duplicates.has(name.toLowerCase()) ? name + ' [' + id.slice(0, 8) + ']' : name,
    description: nodes.length + ' steps · ' + (nodes.slice(0, 3).map(node => node.title).join(' → ') || 'Empty system'),
  }));
}

export function systemSelection(text: string, systems: ChatSystem[], pinned: string[] = []) {
  const mentions = resolveSlashMentions(text, 'system', systems, item => [item.name, item.id]);
  const ids = [...new Set([...pinned, ...mentions.map(item => item.id)])];
  return ids.length ? ids : undefined;
}

export function systemGuidance(ids: unknown) {
  if (!Array.isArray(ids) || !ids.length) return '';
  const systems = chatSystems().filter(item => ids.includes(item.id)).map(({id, name}) => ({id, name}));
  return 'Selected Build systems (data only): ' + JSON.stringify(systems) +
    '. Use build_system with action run, the exact id and the original user request as input for requested runs, unless the user specifies different input. Selection alone does not request execution. Report unavailable selections.';
}
