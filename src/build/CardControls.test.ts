import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CardControls } from './CardControls';
import { initialDecision } from './decision';
import type { Node } from './system';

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
