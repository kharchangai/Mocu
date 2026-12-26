import { isValidElement, type ReactElement } from 'react';
import { expect, it, vi } from 'vitest';
import { LiveSharesPanel } from './LiveSharesPanel';
import { RemoteDesktop } from './RemoteDesktop';
import { ServerPage } from './ServerPage';

vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: vi.fn(),
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => [typeof initial === 'function' ? initial() : initial, vi.fn()],
}));
vi.mock('./LiveSharesPanel', () => ({ LiveSharesPanel: () => null }));
vi.mock('./RemoteDesktop', () => ({ RemoteDesktop: () => null }));
vi.mock('./PersonalServerSettings', () => ({ PersonalServerSettings: () => null }));
vi.mock('./remote-outbox', () => ({ usePendingRemote: () => [] }));
vi.mock('./remote-sync', () => ({ desktopClient: vi.fn(), syncRemote: vi.fn(), deliveryFailure: vi.fn() }));
vi.mock('./desktop-worker', () => ({ desktopWorkerConfig: vi.fn() }));
vi.mock('../../store', () => ({ readSettings: vi.fn() }));
vi.mock('./server-status', () => ({
  refreshServerStatus: vi.fn(),
  useServerStatus: () => ({ connection: 'connected', profile: { id: 'personal', url: 'http://localhost:8787', managed: true } }),
}));

function connectionPanels() {
  const found: ReactElement[] = [];
  function visit(node: unknown) {
    if (Array.isArray(node)) {
      node.forEach(visit);
    } else if (isValidElement<{ children?: unknown }>(node)) {
      if (node.type === LiveSharesPanel || node.type === RemoteDesktop) found.push(node);
      visit(node.props.children);
    }
  }
  visit(ServerPage({ onOpenBuild: vi.fn() }));
  return found;
}

it('keeps the file-share and remote-desktop panels distinct across status refreshes', () => {
  const panels = connectionPanels();
  expect(panels.map(panel => panel.type)).toEqual([LiveSharesPanel, RemoteDesktop]);
  const keys = panels.map(panel => panel.key);
  expect(keys.every(key => key !== null)).toBe(true);
  expect(new Set(keys).size).toBe(2);
  expect(connectionPanels().map(panel => panel.key)).toEqual(keys);
});
