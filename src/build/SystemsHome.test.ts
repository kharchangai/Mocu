import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { SystemsHome } from './SystemsHome';
import type { System } from './system';

it('renders signed coordinates and the latest run for each saved system', () => {
  const graph: System = {
    id: 'a', name: 'News', projectPath: '',
    nodes: [
      { id: '1', kind: 'input', ref: '', title: 'Source', x: -300, y: -50 },
      { id: '2', kind: 'agent', ref: 'a', title: 'Review', x: 100, y: 50 },
    ],
    edges: [{ from: '1', to: '2', kind: 'flow' }],
  };
  const noop = () => {};
  const markup = renderToStaticMarkup(createElement(SystemsHome, {
    systems: [graph, { ...graph, id: 'b', name: 'Blank', nodes: [], edges: [] }],
    runs: [
      { graph, id: '2', startedAt: '2026-01-02', status: 'completed', steps: {} },
      { graph, id: '1', startedAt: '2026-01-01', status: 'failed', steps: {} },
    ],
    create: noop, open: noop, schedule: noop, remove: noop, run: noop,
  }));
  expect(markup).toContain('M-300 -50 C');
  expect(markup).toContain('completed');
  expect(markup).not.toContain('failed');
  expect(markup).toContain('Add first step');
});
