import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CardControls } from './CardControls';
import { initialDecision } from './decision';
import { cardPorts } from './ports';
import type { Node, System } from './system';

function render(kind: Node['kind']) {
  const node: Node = { kind, id:'test', ref:kind, title:kind, x:0, y:0,
    decision:kind === 'decision' ? initialDecision() : undefined };
  return renderToStaticMarkup(createElement(CardControls, {node, edges:[], busy:false, change:() => {}, catalog:{agents:[],skills:[],extensions:[],servers:[]}}));
}

it('keeps local conditions and model routing separate on the canvas', () => {
  const local = render('condition');
  expect(local).toContain('Condition operator');
  expect(local).not.toContain('decision');
  const model = render('decision');
  expect(model).not.toContain('Condition operator');
  for (const type of ['noul', 'choice', 'score']) expect(model).toContain('value="' + type + '"');
  expect(model).toContain('Decision option 3');
});

it('lays out execution settings alongside the other card controls', () => {
  const agent = render('agent');
  expect(agent).toContain('<fieldset class="build-inline-rule"><select aria-label="Step execution location"');
  expect(agent).toContain('Instruction · {{input}}');
});

it.each(['agent', 'extension', 'mcp', 'system', 'tool', 'decision'] as const)(
  'reserves space for the optional device field on a %s card', kind => {
    const node: Node = { kind, id:'step', ref:kind, title:kind, x:0, y:0,
      decision:kind === 'decision' ? initialDecision() : undefined };
    const system: System = {id:'test', name:'Test', projectPath:'', nodes:[node], edges:[]};
    const inherited = cardPorts(node, system);
    const placed = cardPorts({...node, placement:{mode:'server_only'}}, system);
    expect(placed.slots[0].y).toBe(inherited.slots[0].y + 31);
    expect(placed.height).toBe(inherited.height + 31);
    expect(inherited.slots[0].y).toBeGreaterThanOrEqual(156);
  },
);

it('reserves an extra row for the model tool input', () => {
  const node: Node = {kind:'tool', id:'step', ref:'data', title:'Tool', x:0, y:0};
  const system: System = {id:'test', name:'Test', projectPath:'', nodes:[node], edges:[]};
  expect(cardPorts({...node, ref:'model'}, system).slots[0].y).toBe(cardPorts(node, system).slots[0].y + 31);
});
