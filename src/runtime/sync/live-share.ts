import { z } from 'zod';
export const shareId = z.string().uuid();
export const shareHash = z.string().regex(/^[a-f0-9]{64}$/);
export const shareEntry = z.union([shareHash, z.literal('directory')]);
export const shareDirection = z.enum(['both', 'push', 'pull']);
export type ShareDirection = z.infer<typeof shareDirection>;
export type ShareEntry = z.infer<typeof shareEntry>;
export type ShareManifest = Record<string, ShareEntry>;
export const shareChunkSize = 256 * 1024;
export function sharePath(path: string): string {
    if (path.length > 1024 || path.split('/').some(part => !part || part === '.' || part === '..' || /[\\<>:"|?*\x00-\x1f]/.test(part) || /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) || part.startsWith('.mocu-share-'))) {
        throw new Error('Invalid shared path: ' + path);
    }
    return path;
}
export const shareRelative = z.string().refine(path => { try {
    sharePath(path);
    return true;
}
catch {
    return false;
} });
export const shareChange = z.object({ id: shareId, path: shareRelative, before: shareEntry.nullable(), after: shareEntry.nullable() }).strict();
export type ShareChange = z.infer<typeof shareChange>;
export function decideShareChange(base: ShareEntry | null, local: ShareEntry | null, remote: ShareEntry | null, direction: ShareDirection): 'equal' | 'push' | 'pull' | 'conflict' {
    if (local === remote)
        return 'equal';
    if (remote === base && direction !== 'pull')
        return 'push';
    if (local === base && direction !== 'push')
        return 'pull';
    return 'conflict';
}
