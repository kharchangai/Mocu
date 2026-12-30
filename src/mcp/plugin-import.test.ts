import { describe, expect, it } from 'vitest';
import { preparePluginImport } from './plugin-import';

describe('plugin import', () => {
  it('imports a VS Code server using custom authentication without storing headers in config', () => {
    const result = preparePluginImport(JSON.stringify({ servers: {
      remote: { type: 'http', url: 'https://example.test/mcp', headers: { Authorization: 'Bearer sample' } },
    } }));
    expect(result.servers).toMatchObject([{ id: 'remote', transport: 'streamable-http', authType: 'headers' }]);
    expect(result.servers[0]).not.toHaveProperty('headers');
    expect(result.secrets.remote.headers).toEqual({ Authorization: 'Bearer sample' });
  });

  it('rejects unsupported OAuth and plugin manifests with actionable messages', () => {
    expect(() => preparePluginImport('{"servers":{"remote":{"url":"https://example.test/mcp","oauth":{}}}}'))
      .toThrow('requires OAuth sign-in');
    expect(() => preparePluginImport('{"name":"sample","version":"1.0.0"}')).toThrow('.mcp.json');
  });
});
