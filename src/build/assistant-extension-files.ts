import { dirname, join } from '@tauri-apps/api/path';
import { lstat, readDir } from '@tauri-apps/plugin-fs';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { stopExtension } from '../extensions/services/extension-client';
import { loadCatalog, validateExtensionEdit } from './resources';
import { BUILD_SYSTEMS_CHANGED } from './storage';
import { changeWorkshopFiles, openWorkshopFile, workshopFileParts } from './workshop-files';

export const assistantExtensionFiles = tool(async ({action,ref,path,offset=0,edits,content,create},config) => {
  const signal = config?.signal ?? new AbortController().signal;
  const extension = (await loadCatalog()).extensions.find(({manifest}) => manifest.id === ref);
  if (!extension) throw new Error('Installed extension not found: ' + ref);
  signal.throwIfAborted();
  if (action === 'list') {
    let folder = await dirname(extension.manifestPath);
    for (const part of ['', ...(path ? workshopFileParts(path) : [])]) {
      if (part) folder = await join(folder,part);
      const stat = await lstat(folder);
      if (stat.isSymlink || !stat.isDirectory) throw new Error('Use a regular directory inside the extension.');
    }
    const items = (await readDir(folder)).filter(item => !item.isSymlink)
      .map(({name,isDirectory}) => ({name,isDirectory})).sort((left,right) => left.name.localeCompare(right.name));
    return JSON.stringify({ items:items.slice(offset,offset + 80), total:items.length, nextOffset:offset + 80 < items.length ? offset + 80 : null });
  }
  if (!path) throw new Error('Specify a relative path inside the extension.');
  if (action === 'read') {
    const {content = ''} = await openWorkshopFile(extension,path);
    const end = offset + 8000;
    return JSON.stringify({content:content.slice(offset,end),total:content.length,nextOffset:end < content.length ? end : null});
  }
  if ([edits,content,create].filter(value => value !== undefined).length !== 1) throw new Error('Specify one exact edit, replacement, or new file.');
  const change = edits ? {edits} : create !== undefined ? {create} : {content:content!};
  const saved = await changeWorkshopFiles(extension,[{relativePath:path,change}],
    () => stopExtension(ref).then(() => undefined),signal,(source,isManifest) => {
      if (isManifest) validateExtensionEdit(extension.manifest,source);
    });
  window.dispatchEvent(new Event(BUILD_SYSTEMS_CHANGED));
  return saved;
}, {
  name:'manage_build_extension_files',
  description:'List directories, read paged source files, and apply requested exact edits within a single installed extension. Paths are relative to its manifest folder. Use edits with unique find anchors. Manifest changes preserve identity, runtime, entry and permissions.',
  schema:z.object({action:z.enum(['list','read','edit']),ref:z.string(),path:z.string().optional(),
    offset:z.number().int().nonnegative().optional(),edits:z.array(z.object({find:z.string().min(1),replace:z.string()})).min(1).optional(),
    content:z.string().optional(),create:z.string().optional()}),
});
