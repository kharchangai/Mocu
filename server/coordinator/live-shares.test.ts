import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { LiveShares } from './live-shares';
import { Queue } from './queue';
import { coordinator } from './http';
import { Client } from '../../src/runtime/contracts/client';
import { decideShareChange, shareChunkSize } from '../../src/runtime/sync/live-share';
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
describe('live file shares', () => {
    it('reconciles only changes in the permitted direction and preserves concurrent edits', () => {
        const a = 'a'.repeat(64), b = 'b'.repeat(64), c = 'c'.repeat(64);
        expect(decideShareChange(a, b, a, 'both')).toBe('push');
        expect(decideShareChange(a, a, b, 'both')).toBe('pull');
        expect(decideShareChange(a, b, c, 'both')).toBe('conflict');
        expect(decideShareChange(a, null, a, 'both')).toBe('push');
        expect(decideShareChange(a, a, null, 'both')).toBe('pull');
        expect(decideShareChange(a, a, b, 'push')).toBe('conflict');
        expect(decideShareChange(a, b, a, 'pull')).toBe('conflict');
        expect(decideShareChange(null, b, b, 'both')).toBe('equal');
    });
    it('transfers real nested folders and multi-part binary content, detects conflicting writes and discovers server output', async () => {
        const temp = await mkdtemp(join(tmpdir(), 'mocu-share-test-'));
        try {
            const root = join(temp, 'shares');
            await mkdir(root);
            const service = new LiveShares(root, join(temp, 'staging'));
            const id = randomUUID();
            const api = (action: string, body: object = {}) => service.request(action, { id, ...body });
            const share = await api('create') as {
                root: string;
            };
            await api('apply', { path: 'news', before: null, after: 'directory' });
            const bytes = Buffer.alloc(shareChunkSize + 127, 231), hash = digest(bytes), upload = randomUUID();
            await api('upload', { upload, offset: 0, data: bytes.subarray(0, shareChunkSize).toString('base64') });
            await api('upload', { upload, offset: shareChunkSize, data: bytes.subarray(shareChunkSize).toString('base64') });
            await api('apply', { path: 'news/data.db', before: null, after: hash, upload });
            expect(await readFile(join(share.root, 'news', 'data.db'))).toEqual(bytes);
            expect(await api('manifest')).toEqual({ news: 'directory', 'news/data.db': hash });
            const part = await api('read', { path: 'news/data.db', hash, offset: shareChunkSize }) as {
                data: string;
                done: boolean;
            };
            expect(part).toEqual({ data: bytes.subarray(shareChunkSize).toString('base64'), done: true });
            const output = Buffer.from('server output');
            await writeFile(join(share.root, 'result.txt'), output);
            expect(await api('manifest')).toMatchObject({ 'result.txt': digest(output) });
            await expect(api('apply', { path: 'result.txt', before: null, after: 'directory' })).rejects.toThrow('shared_file_changed');
            await expect(api('apply', { path: '../outside', before: null, after: 'directory' })).rejects.toThrow();
            await api('apply', { path: 'news/data.db', before: hash, after: null });
            await api('apply', { path: 'news', before: 'directory', after: null });
            expect(await api('manifest')).toEqual({ 'result.txt': digest(output) });
            if (process.platform !== 'win32') {
                await symlink(temp, join(share.root, 'escape'));
                await expect(api('manifest')).rejects.toThrow('unsafe_shared_path');
            }
        }
        finally {
            await rm(temp, { recursive: true, force: true });
        }
    });
    it('allows only personal clients with an approved server to access share registrations over HTTP', async () => {
        const temp = await mkdtemp(join(tmpdir(), 'mocu-share-http-'));
        const root = join(temp, 'shares');
        await mkdir(root);
        const queue = new Queue(':memory:');
        const worker = queue.pair('server', 'server');
        queue.pair('desktop-worker', 'desktop');
        const server = coordinator(queue, 'x'.repeat(32), undefined, new LiveShares(root, join(temp, 'staging')));
        try {
            server.listen(0, '127.0.0.1');
            await once(server, 'listening');
            const address = server.address();
            if (!address || typeof address === 'string')
                throw new Error('Missing fixture address');
            const url = 'http://127.0.0.1:' + address.port;
            const client = (id: string, scope: string, devices: string[]) => new Client(url, queue.redeemPairing(queue.createPairing({ id, scope, devices, kind: 'desktop', role: 'client', capabilities: ['build.data.v1'] }).code).token);
            const granted = client('pc', 'personal', ['server']), other = client('other', 'other', ['server']), unapproved = client('unapproved', 'personal', ['desktop-worker']);
            const id = randomUUID();
            await granted.call('POST', '/v1/client/shares/create', { id, fileName: 'selected.txt' });
            await expect(other.call('POST', '/v1/client/shares/manifest', { id })).rejects.toThrow('share_not_granted');
            await expect(unapproved.call('POST', '/v1/client/shares/manifest', { id })).rejects.toThrow('share_not_granted');
            await expect(new Client(url, worker.token).call('POST', '/v1/client/shares/manifest', { id })).rejects.toThrow('forbidden');
            await expect(granted.call('POST', '/v1/client/shares/apply', { id, path: 'unselected.txt', before: null, after: 'directory' })).rejects.toThrow('outside_shared_file');
            expect(await granted.call('POST', '/v1/client/shares/manifest', { id })).toEqual({});
        }
        finally {
            await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
            queue.close();
            await rm(temp, { recursive: true, force: true });
        }
    });
});
