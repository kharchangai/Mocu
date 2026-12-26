import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, readdir, readFile, writeFile, copyFile, rename, rmdir, unlink, open, chmod } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { shareChange, shareChunkSize, shareHash, shareId, sharePath, shareRelative, type ShareManifest, type ShareEntry } from '../../src/runtime/sync/live-share';
import { ApiError } from './queue';
async function stat(path: string) {
    try {
        return await lstat(path);
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
            return null;
        throw error;
    }
}
async function regular(path: string) {
    const info = await stat(path);
    if (info && (info.isSymbolicLink() || !info.isDirectory() && (!info.isFile() || info.nlink !== 1)))
        throw new ApiError(409, 'unsafe_shared_path');
    return info;
}
async function fingerprint(path: string): Promise<ShareEntry | null> {
    const before = await regular(path);
    if (!before)
        return null;
    if (before.isDirectory())
        return 'directory';
    const hash = createHash('sha256');
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
        const actual = await handle.stat();
        // Windows lstat reports a drive index while fstat reports a volume serial.
        if (actual.ino !== before.ino || process.platform !== 'win32' && actual.dev !== before.dev || !actual.isFile() || actual.nlink !== 1)
            throw new ApiError(409, 'shared_file_changed');
        for await (const chunk of handle.createReadStream({ autoClose: false }))
            hash.update(chunk);
    }
    finally {
        await handle.close();
    }
    const after = await regular(path);
    if (!after || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs)
        throw new ApiError(409, 'shared_file_changed');
    return hash.digest('hex');
}
const identity = z.object({ id: shareId }).strict();
const readPart = identity.extend({ path: shareRelative, hash: shareHash, offset: z.number().int().nonnegative() }).strict();
const writePart = identity.extend({ upload: shareId, offset: z.number().int().nonnegative(), data: z.string().max(350000) }).strict();
export class LiveShares {
    private chain: Promise<unknown> = Promise.resolve();
    private nextCleanup = 0;
    constructor(private root: string, private staging: string) { this.root = resolve(root); this.staging = resolve(staging); }
    request(action: string, body: unknown) {
        const task = this.chain.then(() => this.handle(action, body));
        this.chain = task.catch(() => { });
        return task;
    }
    private async registration(id: string): Promise<{
        directory: string;
        fileName?: string;
    }> {
        try {
            return JSON.parse(await readFile(join(this.staging, id + '.json'), 'utf8'));
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT')
                throw new ApiError(404, 'share_not_found');
            throw error;
        }
    }
    private async selectedDirectory(relative: string, create = false) {
        const root = await regular(this.root);
        if (!root?.isDirectory())
            throw new ApiError(503, 'shared_storage_unavailable');
        let dir = this.root;
        for (const part of sharePath(relative).split('/')) {
            dir = join(dir, part);
            if (create && !await stat(dir)) {
                await mkdir(dir, { mode: 0o770 });
            }
            if (!(await regular(dir))?.isDirectory())
                throw new ApiError(404, 'share_not_found');
        }
        return dir;
    }
    private async directory(id: string) { return this.selectedDirectory((await this.registration(id)).directory); }
    private async target(id: string, path: string) {
        const registration = await this.registration(id);
        if (registration.fileName && path !== registration.fileName)
            throw new ApiError(403, 'outside_shared_file');
        let current = await this.selectedDirectory(registration.directory);
        const names = sharePath(path).split('/');
        for (const [index, name] of names.entries()) {
            current = join(current, name);
            const info = await regular(current);
            if (index < names.length - 1 && info && !info.isDirectory())
                throw new ApiError(409, 'shared_parent_not_directory');
        }
        return current;
    }
    private async manifest(dir: string): Promise<ShareManifest> {
        const result: ShareManifest = Object.create(null);
        const visit = async (folder: string, prefix: string) => {
            for (const entry of await readdir(folder, { withFileTypes: true })) {
                if (entry.name.startsWith('.mocu-share-'))
                    continue;
                const relative = sharePath(prefix + entry.name);
                const path = join(folder, entry.name);
                const value = await fingerprint(path);
                if (!value)
                    throw new ApiError(409, 'shared_file_changed');
                result[relative] = value;
                if (value === 'directory')
                    await visit(path, relative + '/');
            }
        };
        await visit(dir, '');
        return result;
    }
    private async uploadPath(id: string, upload: string) {
        await this.directory(id);
        await mkdir(this.staging, { recursive: true, mode: 0o700 });
        return join(this.staging, id + '-' + upload);
    }
    private async cleanupUploads() {
        if (Date.now() < this.nextCleanup)
            return;
        this.nextCleanup = Date.now() + 60 * 60 * 1000;
        await mkdir(this.staging, { recursive: true, mode: 0o700 });
        for (const name of await readdir(this.staging)) {
            if (name.length !== 73 || !shareId.safeParse(name.slice(0, 36)).success || !shareId.safeParse(name.slice(37)).success)
                continue;
            const file = join(this.staging, name), info = await stat(file);
            if (info?.isFile() && Date.now() - info.mtimeMs > 24 * 60 * 60 * 1000)
                await unlink(file);
        }
    }
    private async handle(action: string, body: unknown): Promise<unknown> {
        await this.cleanupUploads();
        if (action === 'create') {
            const { id, directory, fileName } = identity.extend({ directory: shareRelative.optional(), fileName: shareRelative.refine(value => !value.includes('/')).optional() }).strict().parse(body);
            const relative = directory ?? id;
            await mkdir(this.staging, { recursive: true, mode: 0o700 });
            const selected = relative + (fileName ? '/' + fileName : '');
            for (const entry of await readdir(this.staging)) {
                if (!entry.endsWith('.json'))
                    continue;
                const prior = await this.registration(entry.slice(0, -5));
                if (entry === id + '.json') {
                    if (prior.directory !== relative || prior.fileName !== fileName)
                        throw new ApiError(409, 'share_id_conflict');
                    return { root: await this.selectedDirectory(relative) };
                }
                const existing = prior.directory + (prior.fileName ? '/' + prior.fileName : '');
                const a = selected.toLowerCase(), b = existing.toLowerCase();
                if (a === b || a.startsWith(b + '/') || b.startsWith(a + '/'))
                    throw new ApiError(409, 'overlapping_server_share');
            }
            const dir = await this.selectedDirectory(relative, true);
            await writeFile(join(this.staging, id + '.json'), JSON.stringify({ directory: relative, fileName }), { flag: 'wx', mode: 0o600 });
            return { root: dir };
        }
        if (action === 'detach') {
            const { id } = identity.parse(body);
            await this.registration(id);
            await unlink(join(this.staging, id + '.json'));
            return { ok: true };
        }
        if (action === 'inspect') {
            const { id } = identity.parse(body);
            const registration = await this.registration(id);
            return { root: await this.directory(id), fileName: registration.fileName };
        }
        if (action === 'manifest') {
            const { id } = identity.parse(body);
            const registration = await this.registration(id);
            const dir = await this.directory(id);
            if (registration.fileName) {
                const value = await fingerprint(join(dir, registration.fileName));
                return value ? { [registration.fileName]: value } : {};
            }
            return this.manifest(dir);
        }
        if (action === 'read') {
            const { id, path, hash, offset } = readPart.parse(body);
            const file = await this.target(id, path);
            const info = await regular(file);
            if (!info?.isFile() || offset > info.size)
                throw new ApiError(409, 'shared_file_changed');
            if (offset === 0 && await fingerprint(file) !== hash)
                throw new ApiError(409, 'shared_file_changed');
            const bytes = Buffer.alloc(Math.min(shareChunkSize, info.size - offset));
            const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
            try {
                const { bytesRead } = await handle.read(bytes, 0, bytes.length, offset);
                return { data: bytes.subarray(0, bytesRead).toString('base64'), done: offset + bytesRead === info.size };
            }
            finally {
                await handle.close();
            }
        }
        if (action === 'upload') {
            const { id, upload, offset, data } = writePart.parse(body);
            const file = await this.uploadPath(id, upload);
            const bytes = Buffer.from(data, 'base64');
            if (bytes.length > shareChunkSize || bytes.toString('base64') !== data)
                throw new ApiError(400, 'invalid_share_chunk');
            const handle = await open(file, offset === 0 ? 'w' : 'r+', 0o600);
            try {
                if ((await handle.stat()).size !== offset)
                    throw new ApiError(409, 'share_upload_offset');
                const { bytesWritten } = await handle.write(bytes, 0, bytes.length, offset);
                if (bytesWritten !== bytes.length)
                    throw new Error('Incomplete share upload');
            }
            finally {
                await handle.close();
            }
            return { ok: true };
        }
        if (action === 'abort') {
            const { id, upload } = identity.extend({ upload: shareId }).strict().parse(body);
            const file = await this.uploadPath(id, upload);
            if (await stat(file))
                await unlink(file);
            return { ok: true };
        }
        if (action === 'apply') {
            const change = shareChange.extend({ upload: shareId.optional() }).strict().parse(body);
            const file = await this.target(change.id, change.path);
            if (await fingerprint(file) !== change.before)
                throw new ApiError(409, 'shared_file_changed');
            if (change.after === change.before)
                return { ok: true };
            if (change.after === null) {
                if (change.before === 'directory')
                    await rmdir(file);
                else if (change.before)
                    await unlink(file);
            }
            else if (change.after === 'directory') {
                if (change.before !== null)
                    throw new ApiError(409, 'shared_type_conflict');
                await mkdir(file, { mode: 0o770 });
            }
            else {
                if (!change.upload || change.before === 'directory')
                    throw new ApiError(409, 'shared_type_conflict');
                const staged = await this.uploadPath(change.id, change.upload);
                if (await fingerprint(staged) !== change.after)
                    throw new ApiError(409, 'shared_upload_hash');
                const temp = join(dirname(file), '.mocu-share-' + randomUUID());
                try {
                    await copyFile(staged, temp, constants.COPYFILE_EXCL);
                    await chmod(temp, 0o660);
                    if (await fingerprint(file) !== change.before)
                        throw new ApiError(409, 'shared_file_changed');
                    await rename(temp, file);
                }
                finally {
                    if (await stat(temp))
                        await unlink(temp);
                }
                await unlink(staged);
            }
            return { ok: true };
        }
        throw new ApiError(404, 'unknown_share_action');
    }
}
