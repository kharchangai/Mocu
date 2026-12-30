import { describe, expect, it, vi } from 'vitest';
import { downloadDir, join } from '@tauri-apps/api/path';
import { lstat, readDir, readTextFile } from '@tauri-apps/plugin-fs';
import { registryCandidate, searchLocalPlugins } from './plugin-discovery';

vi.mock('@tauri-apps/api/path', () => ({ downloadDir: vi.fn(), join: vi.fn() }));
vi.mock('@tauri-apps/plugin-fs', () => ({ lstat: vi.fn(), readDir: vi.fn(), readTextFile: vi.fn() }));

describe('plugin discovery', () => {
  it('pins npm packages and skips endpoints or packages that require setup', () => {
    const server = { name: 'io.example/sample', title: 'Sample', packages: [{
      registryType: 'npm', identifier: '@example/sample', version: '1.2.3', transport: { type: 'stdio' },
    }] };
    expect(JSON.parse(registryCandidate(server).text!).mcpServers[server.name]).toMatchObject({
      command: 'npx', args: ['--yes', '@example/sample@1.2.3'],
    });
    const needsSetup = registryCandidate({ ...server, remotes: [{ type: 'streamable-http', url: 'https://example.test/{workspace}' }],
      packages: [{ ...server.packages[0], environmentVariables: [{ name: 'TOKEN', isRequired: true }] }],
    });
    expect(needsSetup.text).toBeUndefined();
    expect(needsSetup.issue).toContain('extra setup');
  });

  it('finds a plugin by its declared name without following linked folders', async () => {
    const dir = (name: string, isSymlink = false) => ({ name, isDirectory: true, isFile: false, isSymlink });
    vi.mocked(downloadDir).mockResolvedValue('/Downloads');
    vi.mocked(join).mockImplementation(async (...parts) => parts.join('/'));
    vi.mocked(lstat).mockImplementation(async (path) => ({
      isDirectory: !String(path).endsWith('.json'), isFile: String(path).endsWith('.json'), isSymlink: false, size: 150,
    }) as Awaited<ReturnType<typeof lstat>>);
    vi.mocked(readDir).mockImplementation(async (path) => path === '/Downloads' ? [dir('extracted'), dir('linked', true)] : [
      { name: '.mcp.json', isDirectory: false, isFile: true, isSymlink: false },
    ]);
    vi.mocked(readTextFile).mockResolvedValue('{"mcpServers":{"abc":{"name":"Notes Tool","command":"node"}}}');
    expect(await searchLocalPlugins('Notes Tool')).toMatchObject([{ title: 'Notes Tool', source: '/Downloads/extracted/.mcp.json' }]);
    expect(readDir).not.toHaveBeenCalledWith('/Downloads/linked');
  });
});
