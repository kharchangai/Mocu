import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { OutputView } from './OutputView';

it('previews extension output and keeps false and zero visible', () => {
  const text = JSON.stringify({ jsonrpc: '2.0', result: { output: { moved: false, count: 0 } } });
  const html = renderToStaticMarkup(createElement(OutputView, { text }));
  expect(html).toContain('>false<');
  expect(html).toContain('>0<');
  expect(html).toContain('Raw');
  expect(html).not.toContain('jsonrpc');
});

it('preserves truncated text safely', () => {
  const html = renderToStaticMarkup(createElement(OutputView, { text: '<script>\n[Output truncated]'}));
  expect(html).toContain('&lt;script&gt;');
  expect(html).toContain('[Output truncated]');
});
