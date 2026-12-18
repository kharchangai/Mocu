export type ActiveFileMention = {
  start: number;
  end: number;
  query: string;
};

/** Finds an @path token immediately before the caret, including quoted paths with spaces. */
export function findActiveFileMention(
  value: string,
  caretPosition: number,
): ActiveFileMention | null {
  const textBeforeCaret = value.slice(0, caretPosition);
  const marker = textBeforeCaret.lastIndexOf('@');

  if (marker < 0) {
    return null;
  }

  const hasOpeningQuote = textBeforeCaret[marker + 1] === '"';
  const tokenBeforeCaret = textBeforeCaret.slice(marker + 1);
  let closingQuoteIndex = -1;
  if (hasOpeningQuote) {
    let escaped = false;
    for (let index = 1; index < tokenBeforeCaret.length; index += 1) {
      const character = tokenBeforeCaret[index];
      if (character === '"' && !escaped) {
        closingQuoteIndex = index;
        break;
      }
      escaped = character === '\\' && !escaped;
      if (character !== '\\') {
        escaped = false;
      }
    }
    if (closingQuoteIndex >= 0 && closingQuoteIndex !== tokenBeforeCaret.length - 1) {
      return null;
    }
  } else if (/\s/.test(tokenBeforeCaret)) {
    return null;
  }

  const precedingCharacter = textBeforeCaret[marker - 1];
  if (precedingCharacter && !/[\s([{]/.test(precedingCharacter)) {
    return null;
  }

  const queryStart = marker + (hasOpeningQuote ? 2 : 1);
  let end = caretPosition;

  if (hasOpeningQuote) {
    let escaped = false;
    while (end < value.length) {
      const character = value[end];
      if (character === '"' && !escaped) {
        end += 1;
        break;
      }
      escaped = character === '\\' && !escaped;
      if (character !== '\\') {
        escaped = false;
      }
      end += 1;
    }
  } else {
    while (end < value.length && !/\s/.test(value[end])) {
      end += 1;
    }
  }

  let query = textBeforeCaret.slice(queryStart);
  if (closingQuoteIndex === tokenBeforeCaret.length - 1) {
    query = query.slice(0, -1);
  }
  query = query.replace(/\\"/g, '"');

  return { start: marker, end, query };
}

export type SearchableFileEntry = {
  name: string;
  isDirectory: boolean;
  isFile: boolean;
};

export type RecursiveFileMatch = {
  name: string;
  relativePath: string;
  isDirectory: boolean;
};

const isMocuPath = (path: string) => /(?:^|[\\/])\.mocu[. ]*(?:[\\/]|$)/i.test(path);
const isVisibleEntry = (entry: SearchableFileEntry) =>
  !entry.isDirectory || !isMocuPath(entry.name);

const IGNORED_SEARCH_DIRECTORIES = new Set([
  '.git',
  '.cache',
  '.next',
  '.turbo',
  '.venv',
  'coverage',
  'dist',
  'node_modules',
  'target',
  'vendor',
  'venv',
]);

/** Searches nested project folders for names matching a typed @query. */
export async function searchProjectFilesRecursively(
  readDirectory: (relativeDirectory: string) => Promise<SearchableFileEntry[]>,
  query: string,
  baseDirectory = '',
  shouldStop: () => boolean = () => false,
  options: { maxDirectories?: number; maxDepth?: number; maxMatches?: number; onResults?: (entries: RecursiveFileMatch[]) => void } = {},
): Promise<RecursiveFileMatch[]> {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery || isMocuPath(baseDirectory)) {
    return [];
  }

  const maxDirectories = options.maxDirectories ?? 2500;
  const maxDepth = options.maxDepth ?? 12;
  const maxMatches = options.maxMatches ?? 1500;
  const matches: RecursiveFileMatch[] = [];
  const queue = [{ path: baseDirectory, depth: 0 }];
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const rank = (entry: RecursiveFileMatch) => {
    const name = entry.name.toLowerCase();
    return name === normalizedQuery ? 0 : name.startsWith(normalizedQuery) ? 1 : 2;
  };
  const top = () => matches.slice().sort((a, b) => rank(a) - rank(b) ||
    Number(b.isDirectory) - Number(a.isDirectory) || collator.compare(a.relativePath, b.relativePath)).slice(0, 100);
  let emitted = 0;
  let lastUpdate = 0;
  for (let cursor = 0; cursor < queue.length && matches.length < maxMatches;) {
    if (shouldStop()) return [];
    const batch = queue.slice(cursor, cursor + 6);
    cursor += batch.length;
    const groups = await Promise.all(batch.map(async ({ path }) => {
      try { return await readDirectory(path); }
      catch (error) {
        if (path === baseDirectory) throw error;
        return [];
      }
    }));
    if (shouldStop()) return [];
    for (const [index, entries] of groups.entries()) {
      const { path, depth } = batch[index];
      for (const entry of entries) {
        if (matches.length >= maxMatches) break;
        if ((!entry.isFile && !entry.isDirectory) || !isVisibleEntry(entry)) continue;
        const relativePath = path ? path + '/' + entry.name : entry.name;
        const name = entry.name.toLocaleLowerCase();
        if (name.includes(normalizedQuery)) matches.push({ name: entry.name, relativePath, isDirectory: entry.isDirectory });
        if (entry.isDirectory && depth < maxDepth && queue.length < maxDirectories && !IGNORED_SEARCH_DIRECTORIES.has(name)) {
          queue.push({ path: relativePath, depth: depth + 1 });
        }
      }
    }
    if (matches.length > emitted && Date.now() - lastUpdate > 100) {
      options.onResults?.(top());
      emitted = matches.length;
      lastUpdate = Date.now();
    }
  }
  return top();
}

export function cachedDirectoryReader(read: (path: string) => Promise<SearchableFileEntry[]>) {
  const cache = new Map<string, { expires: number; pending: Promise<SearchableFileEntry[]> }>();
  return (path: string) => {
    if (isMocuPath(path)) return Promise.resolve<SearchableFileEntry[]>([]);
    const hit = cache.get(path);
    if (hit && Date.now() < hit.expires) return hit.pending;
    if (cache.size >= 2500) cache.delete(cache.keys().next().value!);
    const pending = read(path).then(entries => entries.filter(isVisibleEntry)).catch(error => {
      if (cache.get(path)?.pending === pending) cache.delete(path);
      throw error;
    });
    cache.set(path, { expires: Date.now() + 15000, pending });
    return pending;
  };
}

/** Splits a typed relative path into the directory to browse and its filename query. */
export function splitFileMentionPath(query: string): {
  directoryPath: string;
  nameQuery: string;
} {
  const normalized = query.replace(/\\/g, '/');
  const hasTrailingSeparator = normalized.endsWith('/');
  const parts: string[] = [];
  for (const part of normalized.split('/')) {
    if (!part || part === '.') {
      continue;
    }
    if (part === '..') {
      parts.pop();
      continue;
    }
    parts.push(part);
  }

  if (hasTrailingSeparator) {
    return { directoryPath: parts.join('/'), nameQuery: '' };
  }

  const nameQuery = parts.pop() ?? '';
  return { directoryPath: parts.join('/'), nameQuery };
}
