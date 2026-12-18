import { z } from 'zod';
import { AGENT_TOOL_CATALOG } from '../chat/agent/agent-tool-catalog';
import type { Catalog } from './system';

export const groups = ['tools','extensions','skills','agents'] as const;
export type Selection = Partial<Record<typeof groups[number], string[]>>;
const ids = z.array(z.string().trim().min(1)).optional();
export const selectionFields = { tools:ids, extensions:ids, skills:ids, agents:ids };
export const selectionGuide = 'Choose the smallest set of capabilities needed for the requested task. Use exact IDs from the catalog in tools (built-ins), extensions, skills and agents. Include tools: [] explicitly for text-only tasks. Explain the choices and write instructions for using them and verifying results. Preserve existing selections unless a change is needed. Never grant unrelated access.';

export function options(catalog:Catalog, self?:string) {
  return {
    tools:AGENT_TOOL_CATALOG.filter(t => t.name !== 'run_javascript_demo').map(t => ({id:t.name, description:t.description})),
    extensions:catalog.extensions.map(({manifest:m}) => ({id:m.id, description:[m.name,m.description,...(m.commands ?? []).map(c => c.title)].join(' · ').slice(0,600)})),
    skills:catalog.skills.map(s => ({id:s.name, description:s.description})),
    agents:catalog.agents.filter(a => a.agentName !== self).map(a => ({id:a.agentName, description:a.description})),
  };
}

export function selectCapabilities(input: Selection, catalog:Catalog, self?:string, previous:Selection = {}) {
  const available = options(catalog,self);
  const result:Selection = {};
  for (const key of groups) {
    if (!input[key]) continue;
    const values = [...new Set(input[key])];
    for (const id of values) {
      if (!available[key].some(item => item.id === id) && !previous[key]?.includes(id))
        throw new Error('Unavailable ' + key + ' selection: ' + id);
    }
    result[key] = values;
  }
  return result;
}
