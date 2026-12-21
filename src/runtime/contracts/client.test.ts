import { describe, expect, it } from 'vitest';
import { Client } from './client';

describe('server JSON responses', () => {
  it('reports an empty pairing response with its HTTP status and API path', async () => {
    const transport: typeof fetch = async () => new Response('', {status:200});
    const client = new Client('http://127.0.0.1:8787', '', transport);
    await expect(client.call('POST','/v1/pairings/redeem',{code:'fixture'}))
      .rejects.toThrow('empty response (HTTP 200, POST /v1/pairings/redeem)');
  });
  it('reports a non-JSON gateway error without including its body', async () => {
    const transport: typeof fetch = async () => new Response('<html>gateway</html>', {status:502});
    await expect(new Client('http://127.0.0.1:8787','',transport).call('GET','/health'))
      .rejects.toThrow('invalid JSON response (HTTP 502, GET /health)');
  });
  it('preserves JSON API errors and successful response data', async () => {
    const rejected: typeof fetch = async () => new Response(JSON.stringify({code:'invalid_pairing'}), {status:401});
    await expect(new Client('http://127.0.0.1:8787','',rejected).call('POST','/v1/pairings/redeem'))
      .rejects.toThrow('invalid_pairing');
    const accepted: typeof fetch = async () => Response.json({status:'ok',v:1});
    await expect(new Client('http://127.0.0.1:8787','',accepted).call('GET','/health'))
      .resolves.toEqual({status:'ok',v:1});
  });
});
