import { beforeEach, describe, expect, it, vi } from 'vitest';
import { confirm } from '@tauri-apps/plugin-dialog';
import { searchLocalPlugins, searchPluginRegistry } from '../../../mcp/plugin-discovery';
import { connectMcpServer, installMcpPlugin, listMcpServers } from '../../../mcp/manager';
import { createPluginManager } from './plugin-manager';

vi.mock('@tauri-apps/plugin-dialog', () => ({ confirm: vi.fn() }));
vi.mock('../../../mcp/plugin-discovery', () => ({ searchLocalPlugins: vi.fn(), searchPluginRegistry: vi.fn() }));
vi.mock('../../../mcp/manager', () => ({ connectMcpServer: vi.fn(), installMcpPlugin: vi.fn(), listMcpServers: vi.fn() }));

describe('chat plugin installer', () => {
  const text = '{"mcpServers":{"sample":{"command":"node","args":["sample.js"]}}}';
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(searchLocalPlugins).mockResolvedValue([{ title: 'Sample', source: 'Downloads/sample/.mcp.json', root: 'Downloads/sample', localFile: true, text }]);
    vi.mocked(searchPluginRegistry).mockResolvedValue([]);
    vi.mocked(listMcpServers).mockResolvedValue([]);
  });

  it('requires discovery and does not save or start a declined local plugin', async () => {
    const manager = createPluginManager('project');
    expect(await manager.invoke({ action: 'install', candidate: 'plugin-1' })).toMatchObject({ status: 'search_first' });
    expect(await manager.invoke({ action: 'search', name: 'Sample', source: 'local' })).toMatchObject({
      matches: [{ id: 'plugin-1', title: 'Sample', canInstall: true }],
    });
    expect(searchLocalPlugins).toHaveBeenCalledWith('Sample', 'project', undefined);
    expect(searchPluginRegistry).not.toHaveBeenCalled();
    vi.mocked(confirm).mockResolvedValue(false);
    expect(await manager.invoke({ action: 'install', candidate: 'plugin-1' })).toMatchObject({ status: 'declined' });
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('["node","sample.js"]'), expect.anything());
    expect(installMcpPlugin).not.toHaveBeenCalled();
    expect(connectMcpServer).not.toHaveBeenCalled();
  });

  it('installs only the configuration found in search and connects after approval', async () => {
    const manager = createPluginManager();
    vi.mocked(confirm).mockResolvedValue(true);
    vi.mocked(installMcpPlugin).mockResolvedValue({ imported: 1, installedIds: ['sample'], warnings: [] });
    vi.mocked(connectMcpServer).mockResolvedValue({ status: 'connected', config: {
      id: 'sample', name: 'Sample', transport: 'stdio', authType: 'none', enabled: true,
    }, capabilities: { tools: true, prompts: false, resources: false }, toolCount: 1 });
    await manager.invoke({ action: 'search', name: 'Sample' });
    expect(await manager.invoke({ action: 'install', candidate: 'plugin-1' })).toMatchObject({ status: 'connected', connected: ['Sample'] });
    expect(installMcpPlugin).toHaveBeenCalledWith(text, 'Downloads/sample');
    expect(connectMcpServer).toHaveBeenCalledWith('sample', { approve: true });
  });
});
