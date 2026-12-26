import { exists, lstat, mkdir, readDir, readFile, remove, rename, writeFile } from '@tauri-apps/plugin-fs';
import { basename, dirname, join, normalize } from '@tauri-apps/api/path';
import type { Connection } from '../sync/connection';
import { decideShareChange, shareChunkSize, sharePath, type ShareDirection, type ShareEntry, type ShareManifest } from '../sync/live-share';
import { encodeBase64 } from '../sync/project';
import { desktopClient, pairedConnection } from './remote-sync';
export type ShareConflict = {
    path: string;
    local: ShareEntry | null;
    remote: ShareEntry | null;
};
export type LiveShare = {
    id: string;
    profileId: string;
    url: string;
    localPath: string;
    serverRoot: string;
    kind: 'file' | 'folder';
    fileName?: string;
    direction: ShareDirection;
    paused: boolean;
    baseline: ShareManifest;
    conflicts: ShareConflict[];
    lastSync?: number;
    error?: string;
};
const key = 'mocu-live-shares-v1';
export function liveShares(): LiveShare[] {
    try {
        const items = JSON.parse(localStorage.getItem(key) ?? '[]');
        return Array.isArray(items) ? items : [];
    } catch { return []; }
}
function store(items: LiveShare[]) { localStorage.setItem(key, JSON.stringify(items)); window.dispatchEvent(new Event('mocu-live-shares')); }
function update(id: string, patch: Partial<LiveShare>) { store(liveShares().map(item => item.id === id ? { ...item, ...patch } : item)); }
export function editLiveShare(id: string, patch: Pick<LiveShare, 'paused' | 'direction'>) { update(id, patch); }
export async function removeLiveShare(profile: Connection, id: string) {
    update(id, { paused: true });
    await serialize(async () => { await desktopClient(profile).call('POST', '/v1/client/shares/detach', { id }); store(liveShares().filter(item => item.id !== id)); });
}
export function sharesFor(profile: Connection) { return liveShares().filter(item => item.profileId === profile.id && item.url === profile.url); }
export async function reconnectLiveShare(profile: Connection, share: LiveShare) {
    const remote = await desktopClient(profile).call<{
        root: string;
        fileName?: string;
    }>('POST', '/v1/client/shares/inspect', { id: share.id });
    if (remote.root !== share.serverRoot || remote.fileName !== share.fileName)
        throw new Error('The connected server does not contain this share');
    update(share.id, { profileId: profile.id, url: profile.url, error: undefined });
}
export async function createLiveShare(profile: Connection, localPath: string, kind: LiveShare['kind'], direction: ShareDirection, serverPath?: string) {
    if (!localPath.trim() || !(/^(?:[A-Za-z]:[\\/]|\/|\\\\)/.test(localPath)))
        throw new Error('Choose an absolute local path');
    localPath = await normalize(localPath);
    const normalized = localPath.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
    if (sharesFor(profile).some(item => { const other = item.localPath.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase(); return normalized === other || normalized.startsWith(other + '/') || other.startsWith(normalized + '/'); }))
        throw new Error('This path overlaps an existing share');
    const root = kind === 'folder' ? localPath : await dirname(localPath);
    const rootStat = await lstat(root);
    if (!rootStat.isDirectory || rootStat.isSymlink)
        throw new Error('Shared folder must exist and cannot be a link');
    let fileName = kind === 'file' ? sharePath(await basename(localPath)) : undefined;
    let directory: string | undefined;
    if (serverPath?.trim()) {
        const parts = sharePath(serverPath.trim()).split('/');
        if (kind === 'file') {
            if (parts.length < 2)
                throw new Error('Enter a server folder and file name, for example reports/result.json');
            fileName = parts.pop();
        }
        directory = parts.join('/');
    }
    if (kind === 'file' && await exists(localPath)) {
        const stat = await lstat(localPath);
        if (!stat.isFile || stat.isSymlink)
            throw new Error('Choose a regular file');
    }
    const id = crypto.randomUUID();
    const { root: serverRoot } = await desktopClient(profile).call<{
        root: string;
    }>('POST', '/v1/client/shares/create', { id, directory, fileName });
    const item: LiveShare = { id, profileId: profile.id, url: profile.url, localPath, serverRoot, kind, fileName, direction, paused: false, baseline: {}, conflicts: [] };
    store([...liveShares(), item]);
    return item;
}
async function hash(bytes: Uint8Array) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))), part => part.toString(16).padStart(2, '0')).join(''); }
async function getStat(path: string): Promise<Awaited<ReturnType<typeof lstat>> | null> {
    try { return await lstat(path); }
    catch (error) {
        // An inaccessible file must never be interpreted as a deletion.
        const parent = await dirname(path);
        if (parent === path) throw error;
        const parentStat = await getStat(parent);
        if (!parentStat) return null;
        if (parentStat.isSymlink || !parentStat.isDirectory) throw error;
        const name = (await basename(path)).toLowerCase();
        if ((await readDir(parent)).some(entry => entry.name.toLowerCase() === name)) throw error;
        return null;
    }
}
async function localTarget(share: LiveShare, relative: string) {
    sharePath(relative);
    if (share.kind === 'file' && relative !== share.fileName)
        throw new Error('Outside the selected file');
    let target = share.kind === 'file' ? await dirname(share.localPath) : share.localPath;
    const root = await lstat(target);
    if (!root.isDirectory || root.isSymlink)
        throw new Error('Shared root unavailable');
    if (share.kind === 'file') {
        const info = await getStat(share.localPath);
        if (info && (!info.isFile || info.isSymlink))
            throw new Error('Unsafe shared file: ' + share.localPath);
        return share.localPath;
    }
    for (const part of relative.split('/')) {
        target = await join(target, part);
        const info = await getStat(target);
        if (info?.isSymlink || info && !info.isFile && !info.isDirectory)
            throw new Error('Unsafe shared path: ' + relative);
    }
    return target;
}
async function fingerprint(path: string): Promise<ShareEntry | null> {
    const stat = await getStat(path);
    if (!stat)
        return null;
    if (stat.isSymlink || !stat.isFile && !stat.isDirectory)
        throw new Error('Unsafe shared path: ' + path);
    if (stat.isDirectory)
        return 'directory';
    const bytes = await readFile(path);
    const after = await lstat(path);
    if (stat.size !== after.size || stat.mtime?.getTime() !== after.mtime?.getTime() || after.isSymlink)
        throw new Error('File changed while reading: ' + path);
    return hash(bytes);
}
async function localManifest(share: LiveShare): Promise<ShareManifest> {
    const result: ShareManifest = Object.create(null);
    if (share.kind === 'file') {
        const value = await fingerprint(await localTarget(share, share.fileName!));
        if (value)
            result[share.fileName!] = value;
        return result;
    }
    const visit = async (folder: string, prefix: string) => {
        for (const entry of await readDir(folder)) {
            if (entry.name.startsWith('.mocu-share-'))
                continue;
            const relative = sharePath(prefix + entry.name);
            const path = await localTarget(share, relative);
            const value = await fingerprint(path);
            if (!value)
                throw new Error('Folder changed while scanning');
            result[relative] = value;
            if (value === 'directory')
                await visit(path, relative + '/');
        }
    };
    const root = await lstat(share.localPath);
    if (!root.isDirectory || root.isSymlink) throw new Error('Shared root unavailable');
    await visit(share.localPath, '');
    return result;
}
let chain: Promise<unknown> = Promise.resolve();
function serialize<T>(work: () => Promise<T>): Promise<T> { const next = chain.then(work); chain = next.catch(() => { }); return next; }
function assertEnabled(share: LiveShare) { const current = liveShares().find(item => item.id === share.id); if (!current || current.paused || current.direction !== share.direction || pairedConnection()?.id !== share.profileId || pairedConnection()?.url !== share.url)
    throw new Error('Share changed or paused'); }
async function transfer(profile: Connection, share: LiveShare, path: string, from: ShareEntry | null, to: ShareEntry | null, push: boolean) {
    const client = desktopClient(profile);
    const call = <T>(action: string, body: object) => client.call<T>('POST', '/v1/client/shares/' + action, { id: share.id, ...body });
    const file = await localTarget(share, path);
    if (push) {
        let upload: string | undefined;
        try {
            if (from && from !== 'directory') {
                const bytes = await readFile(file);
                if (await hash(bytes) !== from)
                    throw new Error('Local file changed: ' + path);
                upload = crypto.randomUUID();
                for (let offset = 0; offset < bytes.length || offset === 0; offset += shareChunkSize) {
                    assertEnabled(share);
                    await call('upload', { upload, offset, data: encodeBase64(bytes.subarray(offset, offset + shareChunkSize)) });
                }
            }
            assertEnabled(share);
            if (await fingerprint(file) !== from)
                throw new Error('Local file changed: ' + path);
            await call('apply', { path, before: to, after: from, upload });
        }
        finally {
            if (upload)
                await call('abort', { upload }).catch(() => { });
        }
    }
    else {
        let temp: string | undefined;
        try {
            if (from && from !== 'directory') {
                const chunks: Uint8Array[] = [];
                let offset = 0;
                while (true) {
                    assertEnabled(share);
                    const part = await call<{
                        data: string;
                        done: boolean;
                    }>('read', { path, hash: from, offset });
                    const bytes = Uint8Array.from(atob(part.data), c => c.charCodeAt(0));
                    chunks.push(bytes);
                    offset += bytes.length;
                    if (part.done)
                        break;
                    if (!bytes.length)
                        throw new Error('Incomplete file download');
                }
                const bytes = new Uint8Array(offset);
                let at = 0;
                for (const part of chunks) {
                    bytes.set(part, at);
                    at += part.length;
                }
                if (await hash(bytes) !== from)
                    throw new Error('Remote file changed: ' + path);
                temp = await join(await dirname(file), '.mocu-share-' + crypto.randomUUID());
                await writeFile(temp, bytes, { createNew: true });
            }
            assertEnabled(share);
            if (await fingerprint(file) !== to)
                throw new Error('Local file changed: ' + path);
            if (from === null) {
                if (to !== null)
                    await remove(file);
            }
            else if (from === 'directory') {
                if (to !== null)
                    throw new Error('File type changed: ' + path);
                await mkdir(file);
            }
            else {
                if (to === 'directory')
                    throw new Error('File type changed: ' + path);
                await rename(temp!, file);
                temp = undefined;
            }
        }
        finally {
            if (temp && await exists(temp))
                await remove(temp);
        }
    }
}
function recordBaseline(share: LiveShare, path: string, value: ShareEntry | null) {
    const previous = Object.prototype.hasOwnProperty.call(share.baseline, path) ? share.baseline[path] : null;
    if (previous === value) return;
    if (value === null) delete share.baseline[path];
    else Object.defineProperty(share.baseline, path, { value, enumerable: true, writable: true, configurable: true });
    update(share.id, { baseline: share.baseline });
}
async function synchronize(profile: Connection, share: LiveShare, choice?: {
    path: string;
    side: 'local' | 'remote';
}) {
    const remote = await desktopClient(profile).call<ShareManifest>('POST', '/v1/client/shares/manifest', { id: share.id });
    const local = await localManifest(share);
    const paths = [...new Set([...Object.keys(share.baseline), ...Object.keys(local), ...Object.keys(remote)])].filter(path => share.kind === 'folder' || path === share.fileName);
    const get = (manifest: ShareManifest, path: string) => Object.prototype.hasOwnProperty.call(manifest, path) ? manifest[path] : null;
    const folded = new Set<string>();
    for (const path of paths) {
        const lower = path.toLowerCase();
        if (folded.has(lower))
            throw new Error('Case-sensitive filename collision: ' + path);
        folded.add(lower);
    }
    const selected = (path: string) => choice && (path === choice.path || path.startsWith(choice.path + '/'));
    if (choice) {
        const conflict = share.conflicts.find(item => item.path === choice.path);
        if (!conflict || get(local, choice.path) !== conflict.local || get(remote, choice.path) !== conflict.remote)
            throw new Error('The conflicting versions changed. Sync again before resolving.');
    }
    const blocked = paths.filter(path => {
        const l = get(local, path), r = get(remote, path);
        if (l !== null && r !== null && (l === 'directory') !== (r === 'directory'))
            return true;
        if (get(share.baseline, path) !== 'directory' || !(l === null && r === 'directory' || r === null && l === 'directory'))
            return false;
        const remaining = l === 'directory' ? local : remote;
        return paths.some(child => child.startsWith(path + '/') && get(remaining, child) !== get(share.baseline, child));
    });
    const changes = paths.filter(path => !choice || selected(path)).map(path => {
        const localValue = get(local, path), remoteValue = get(remote, path), base = get(share.baseline, path);
        const action = selected(path) ? (choice!.side === 'local' ? 'push' : 'pull') : decideShareChange(base, localValue, remoteValue, share.direction);
        return { path, localValue, remoteValue, action };
    });
    // Create parent directories first and remove directories after their contents.
    const priority = (change: typeof changes[number]) => {
        if (change.action !== 'push' && change.action !== 'pull') return 1;
        const source = change.action === 'push' ? change.localValue : change.remoteValue;
        if (source === 'directory') return 0;
        return source === null ? 2 : 1;
    };
    changes.sort((a, b) => priority(a) - priority(b) || (priority(a) === 2 ? b.path.length - a.path.length : a.path.length - b.path.length));
    const conflicts: ShareConflict[] = choice ? share.conflicts.filter(item => !selected(item.path)) : [];
    for (const { path, localValue, remoteValue, action } of changes) {
        assertEnabled(share);
        const parentConflict = blocked.find(parent => path.startsWith(parent + '/') && !selected(parent));
        if (parentConflict)
            continue;
        if (action === 'conflict' || blocked.includes(path) && !selected(path) || localValue !== null && remoteValue !== null && (localValue === 'directory') !== (remoteValue === 'directory')) {
            conflicts.push({ path, local: localValue, remote: remoteValue });
            update(share.id, { conflicts });
            continue;
        }
        if (action === 'equal') {
            recordBaseline(share, path, localValue);
            continue;
        }
        const source = action === 'push' ? localValue : remoteValue;
        const destination = action === 'push' ? remoteValue : localValue;
        await transfer(profile, share, path, source, destination, action === 'push');
        recordBaseline(share, path, source);
    }
    update(share.id, { conflicts, lastSync: Date.now(), error: undefined });
}
let activeCycle: Promise<void> | undefined;
export function syncLiveShares(profile: Connection) {
    if (activeCycle) return activeCycle;
    const work = serialize(async () => {
        for (const share of sharesFor(profile).filter(item => !item.paused)) {
            try { await synchronize(profile, share); }
            catch (error) { update(share.id, { error: String(error) }); }
        }
    });
    activeCycle = work;
    void work.finally(() => { if (activeCycle === work) activeCycle = undefined; });
    return work;
}
export function resolveShareConflict(profile: Connection, id: string, path: string, side: 'local' | 'remote') {
    return serialize(async () => {
        const share = sharesFor(profile).find(item => item.id === id);
        if (!share || share.paused) throw new Error('Resume share first');
        await synchronize(profile, share, { path, side });
    });
}
