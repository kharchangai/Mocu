import { expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LiveShares } from '../../../server/coordinator/live-shares';
import { createLiveShare, editLiveShare, liveShares, removeLiveShare, resolveShareConflict, syncLiveShares } from './live-shares';
const mocks = vi.hoisted(() => ({ service: null as unknown as LiveShares, profile: { id: 'desktop', url: 'http://localhost', scope: 'personal', token: 'token' }, offline: false }));
vi.mock('./remote-sync', () => ({ pairedConnection: () => mocks.profile, desktopClient: () => ({ call: async (_method: string, path: string, body: unknown) => { if (mocks.offline)
            throw Error('Offline'); return mocks.service.request(path.split('/').pop()!, JSON.parse(JSON.stringify(body))); } }) }));
vi.mock('@tauri-apps/api/path', async () => { const path = await import('node:path'); return { join: path.join, dirname: path.dirname, basename: path.basename, normalize: path.normalize }; });
vi.mock('@tauri-apps/plugin-fs', async () => {
    const fs = await import('node:fs/promises');
    return { exists: async (path: string) => { try {
            await fs.lstat(path);
            return true;
        }
        catch {
            return false;
        } },
        lstat: async (path: string) => { const stat = await fs.lstat(path); return { isFile: stat.isFile(), isDirectory: stat.isDirectory(), isSymlink: stat.isSymbolicLink(), size: stat.size, mtime: stat.mtime }; },
        readDir: async (path: string) => (await fs.readdir(path, { withFileTypes: true })).map(entry => ({ name: entry.name, isFile: entry.isFile(), isDirectory: entry.isDirectory(), isSymlink: entry.isSymbolicLink() })),
        readFile: fs.readFile, writeFile: (path: string, bytes: Uint8Array, options: {
            createNew?: boolean;
        }) => fs.writeFile(path, bytes, { flag: options?.createNew ? 'wx' : 'w' }),
        mkdir: fs.mkdir, rename: fs.rename, remove: async (path: string) => { const stat = await fs.lstat(path); if (stat.isDirectory())
            await fs.rmdir(path);
        else
            await fs.unlink(path); } };
});
it('synchronizes both directions, preserves conflicts, retries after reconnection and detaches without deleting files', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'mocu-desktop-share-'));
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) });
    vi.stubGlobal('window', new EventTarget());
    try {
        const pc = join(temp, 'pc'), server = join(temp, 'server');
        await mkdir(pc);
        await mkdir(server);
        mocks.service = new LiveShares(server, join(temp, 'staging'));
        const profile = mocks.profile;
        const share = await createLiveShare(profile, pc, 'folder', 'both', 'economic');
        await mkdir(join(pc, 'news'));
        await writeFile(join(pc, 'news', 'today.txt'), 'local news');
        await syncLiveShares(profile);
        expect(await readFile(join(share.serverRoot, 'news', 'today.txt'), 'utf8')).toBe('local news');
        await writeFile(join(share.serverRoot, 'result.txt'), 'remote data');
        await syncLiveShares(profile);
        expect(await readFile(join(pc, 'result.txt'), 'utf8')).toBe('remote data');
        await writeFile(join(pc, 'result.txt'), 'local edit');
        await writeFile(join(share.serverRoot, 'result.txt'), 'server edit');
        await syncLiveShares(profile);
        expect(liveShares()[0].conflicts.map(item => item.path)).toEqual(['result.txt']);
        expect(await readFile(join(pc, 'result.txt'), 'utf8')).toBe('local edit');
        await resolveShareConflict(profile, share.id, 'result.txt', 'remote');
        expect(await readFile(join(pc, 'result.txt'), 'utf8')).toBe('server edit');
        mocks.offline = true;
        await writeFile(join(pc, 'result.txt'), 'offline edit');
        await syncLiveShares(profile);
        expect(liveShares()[0].error).toContain('Offline');
        mocks.offline = false;
        await syncLiveShares(profile);
        expect(await readFile(join(share.serverRoot, 'result.txt'), 'utf8')).toBe('offline edit');
        await rm(join(pc, 'news'), { recursive: true });
        await writeFile(join(share.serverRoot, 'news', 'tomorrow.txt'), 'new server news');
        await syncLiveShares(profile);
        expect(liveShares()[0].conflicts.map(item => item.path)).toEqual(['news']);
        expect(await readFile(join(share.serverRoot, 'news', 'today.txt'), 'utf8')).toBe('local news');
        await resolveShareConflict(profile, share.id, 'news', 'remote');
        expect(await readFile(join(pc, 'news', 'tomorrow.txt'), 'utf8')).toBe('new server news');
        editLiveShare(share.id, { paused: true, direction: 'both' });
        await writeFile(join(pc, 'result.txt'), 'paused');
        await syncLiveShares(profile);
        expect(await readFile(join(share.serverRoot, 'result.txt'), 'utf8')).toBe('offline edit');
        editLiveShare(share.id, { paused: false, direction: 'both' });
        await rm(join(pc, 'news', 'today.txt'));
        await syncLiveShares(profile);
        await expect(readFile(join(share.serverRoot, 'news', 'today.txt'))).rejects.toThrow();
        await removeLiveShare(profile, share.id);
        expect(liveShares()).toEqual([]);
        expect(await readFile(join(share.serverRoot, 'result.txt'), 'utf8')).toBe('paused');
        const target = join(pc, 'database.sqlite');
        await writeFile(target, 'initial');
        const serverFolder = join(server, 'db');
        await mkdir(serverFolder);
        await writeFile(join(serverFolder, 'renamed.db'), 'server version');
        const file = await createLiveShare(profile, target, 'file', 'both', 'db/renamed.db');
        await syncLiveShares(profile);
        expect(liveShares()[0].conflicts[0].path).toBe('renamed.db');
        await resolveShareConflict(profile, file.id, 'renamed.db', 'remote');
        expect(await readFile(target, 'utf8')).toBe('server version');
    }
    finally {
        mocks.offline = false;
        vi.unstubAllGlobals();
        await rm(temp, { recursive: true, force: true });
    }
});
