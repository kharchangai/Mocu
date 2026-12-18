import { expect, it } from 'vitest';
import { options, selectCapabilities } from './agent-capabilities';
import { changes } from './workshop';

const catalog = { agents:[], extensions:[], skills:[], servers:[] };

it('offers actual tools and saves capability-only edits', () => {
  expect(options(catalog).tools.some(t => t.id === 'filesystem')).toBe(true);
  const draft = {description:'', content:'Inspect files', tools:[]};
  const next = selectCapabilities({tools:['filesystem','filesystem']},catalog);
  expect(next.tools).toEqual(['filesystem']);
  expect(changes(draft,{...draft,...next}).fields).toEqual(['tools']);
});

it('rejects invented IDs and distinguishes omissions from clearing a selection', () => {
  expect(() => selectCapabilities({tools:['imaginary']},catalog)).toThrow('Unavailable');
  expect(selectCapabilities({extensions:[]},catalog)).toEqual({extensions:[]});
});
