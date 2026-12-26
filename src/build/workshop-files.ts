import { dirname, join } from '@tauri-apps/api/path';
import { exists, lstat, readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';
import type { InstalledExtension } from '../extensions/types/extension';
import { applyEdits } from './workshop';

export function workshopFileParts(path: string) {
  const parts = path.replace(/\\/g, '/').split('/');
  if (parts.some(part => !part || part === '.' || part === '..' ||
    /[<>:"|?*\u0000-\u001f]|[. ]$|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new Error('Use a regular path relative to the extension folder.');
  }
  return parts;
}

export async function openWorkshopFile(extension: InstalledExtension, relativePath: string, create = false) {
  const parts = workshopFileParts(relativePath);
  let path = await dirname(extension.manifestPath);
  const root = await lstat(path);
  if (!root.isDirectory || root.isSymlink) throw new Error('Extension folder must be a real directory.');
  for (const [index, part] of parts.entries()) {
    path = await join(path, part);
    const last = index === parts.length - 1;
    if (last && create && !await exists(path)) return {path, content:undefined};
    const info = await lstat(path);
    if (info.isSymlink || (last ? !info.isFile : !info.isDirectory)) throw new Error('Use a regular file without linked paths.');
  }
  if (create) throw new Error('The file already exists; use edits instead.');
  return {path, content:await readTextFile(path)};
}

type WorkshopChange = {edits:{find:string; replace:string}[]} | {create:string} | {content:string};

export async function changeWorkshopFiles(
  extension: InstalledExtension,
  changes: {relativePath:string; change:WorkshopChange}[],
  beforeWrite: () => Promise<void>,
  signal: AbortSignal,
  validate: (content: string, isManifest: boolean) => void,
) {
  const manifest = extension.manifestPath.replace(/\\/g, '/').split('/').pop()?.toLowerCase();
  const names = new Set<string>();
  const prepared = [];
  for (const {relativePath, change} of changes) {
    signal.throwIfAborted();
    const name = workshopFileParts(relativePath).join('/').toLowerCase();
    if (names.has(name)) throw new Error('Provide one change per file.');
    names.add(name);
    const creating = 'create' in change;
    const initial = await openWorkshopFile(extension, relativePath, creating);
    const content = creating ? change.create : 'content' in change ? change.content : applyEdits(initial.content!, change.edits);
    validate(content, name === manifest);
    prepared.push({relativePath, creating, initial, content});
  }
  signal.throwIfAborted();
  await beforeWrite();
  signal.throwIfAborted();
  const saved: string[] = [];
  try {
    for (const {relativePath, creating, initial, content} of prepared) {
      signal.throwIfAborted();
      const current = await openWorkshopFile(extension, relativePath, creating);
      if (initial.content !== current.content) throw new Error('The file changed. Read it again before editing.');
      signal.throwIfAborted();
      await writeTextFile(current.path, content, {createNew:creating});
      saved.push(relativePath);
    }
  } catch (error) {
    signal.throwIfAborted();
    if (!saved.length) throw error;
    return 'Saved: ' + saved.join(', ') + '. A later update failed. Check current files before retrying.';
  }
  return 'Saved: ' + saved.join(', ') + '.';
}
