import type { ArchitectureAttachment } from './architecture-attachment';
import { architectureFileLimit } from './architecture-attachment';
import { workshopFileParts } from './workshop-files';

export type PackageFiles = Map<string,string>;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const maxFiles = 128;
const maxEntry = 12_000_000;

function crc32(bytes: Uint8Array) {
  let value = -1;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return (value ^ -1) >>> 0;
}

// Read only ZIP32 stored/deflated text. No archive path is written to disk.
async function inflate(bytes:Uint8Array, size:number) {
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const output = new Uint8Array(size);
  let offset = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      if (offset + value.length > size) throw new Error('ZIP entry exceeds declared size.');
      output.set(value,offset);
      offset += value.length;
    }
  } finally { await reader.cancel(); }
  if (offset !== size) throw new Error('Incomplete ZIP entry.');
  return output;
}

export async function readArchitectureFile(file:File):Promise<ArchitectureAttachment> {
  if (file.size > architectureFileLimit) throw new Error('Choose a file up to 48 MB.');
  if (/\.(md|markdown)$/i.test(file.name)) {
    const markdown = await file.text();
    if (!markdown.trim()) throw new Error('This Markdown file is empty.');
    return {name:file.name,markdown};
  }
  if (!/\.zip$/i.test(file.name)) throw new Error('Choose Markdown or ZIP.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const u16 = (n:number) => view.getUint16(n,true);
  const u32 = (n:number) => view.getUint32(n,true);
  let end = bytes.length - 22;
  while (end >= Math.max(0,bytes.length-65557) &&
    (u32(end)!==0x06054b50 || end+22+u16(end+20)!==bytes.length)) end--;
  if (end < Math.max(0,bytes.length-65557) || u32(end+4) || u16(end+8)!==u16(end+10) ||
      u16(end+10)>maxFiles || u32(end+16)+u32(end+12)!==end) throw new Error('Invalid ZIP or too many entries (max 128).');
  let cursor = u32(end+16), total = 0;
  const files:PackageFiles = new Map();
  const seen = new Set<string>();
  for (let index=0; index<u16(end+10); index++) {
    if (cursor+46>end || u32(cursor)!==0x02014b50) throw new Error('Malformed ZIP directory.');
    const flags=u16(cursor+8), method=u16(cursor+10), length=u32(cursor+20), size=u32(cursor+24);
    const start=u32(cursor+42), nameSize=u16(cursor+28);
    const name=utf8.decode(bytes.subarray(cursor+46,cursor+46+nameSize));
    const directory=name.endsWith('/');
    const key=directory ? name.slice(0,-1) : name;
    workshopFileParts(key);
    if (name.includes('\\') || key.length>260 || seen.has(key.toLowerCase()) ||
      (u32(cursor+38)>>>16 & 0xf000)===0xa000 || (flags & 1) || u16(cursor+34) ||
      ![0,8].includes(method) || size>maxEntry || (total+=size)>architectureFileLimit)
      throw new Error('Unsafe, duplicate, oversized or unsupported ZIP entry: '+name);
    seen.add(key.toLowerCase());
    const checksum=u32(cursor+16);
    cursor+=46+nameSize+u16(cursor+30)+u16(cursor+32);
    if (cursor>end || start+30>u32(end+16) || u32(start)!==0x04034b50 || u16(start+6)!==flags ||
      u16(start+8)!==method || utf8.decode(bytes.subarray(start+30,start+30+u16(start+26)))!==name)
      throw new Error('Inconsistent ZIP headers.');
    const at=start+30+u16(start+26)+u16(start+28);
    if (at+length>u32(end+16)) throw new Error('Truncated ZIP data.');
    if (directory) continue;
    if (!/\.(md|markdown|json|jsonl|txt|csv|html?|xml|css|svg|js|cjs|mjs|jsx|ts|tsx|map|py|sql|ya?ml|toml)$/i.test(name))
      throw new Error('Unsupported file in Build ZIP: '+name);
    const compressed=bytes.subarray(at,at+length);
    const raw=method===8 ? await inflate(compressed,size) : compressed;
    if (raw.length!==size || crc32(raw)!==checksum || raw.includes(0)) throw new Error('Invalid ZIP contents: '+name);
    files.set(name,utf8.decode(raw));
  }
  if (cursor!==end) throw new Error('Unexpected ZIP directory size.');
  const packagePath = 'mocu-build.json';
  if (files.has(packagePath)) {
    const raw = files.get(packagePath)!;
    let design: unknown;
    try {
      const parsed = JSON.parse(raw.replace(/^\uFEFF/,''));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
      design = parsed.design;
    }
    catch { throw new Error('mocu-build.json must contain a valid JSON object.'); }
    if (design !== undefined && (typeof design !== 'string' || !/\.(md|markdown)$/i.test(design) || !files.get(design)?.trim()))
      throw new Error('mocu-build.json design must point to a nonempty Markdown file.');
    const entry = typeof design === 'string' ? design : files.get('README.md')?.trim() ? 'README.md' : packagePath;
    return {name:file.name,markdown:files.get(entry)!,files,entry};
  }
  const briefs=[...files.keys()].filter(k=>/\.(md|markdown)$/i.test(k));
  const preferred=briefs.filter(k=>/(architecture|mocu-build|readme)\.(md|markdown)$/i.test(k));
  const entry=files.has('README.md')?'README.md':preferred.length===1?preferred[0]:briefs.length===1?briefs[0]:undefined;
  if (!entry || !files.get(entry)?.trim()) throw new Error('Include one Markdown brief or a root README.md in your ZIP.');
  return {name:file.name,markdown:files.get(entry)!,files,entry};
}
