/*
 * Filesystem adapter for the pi-style file tools.
 *
 * All tools go through this module so path handling and Tauri calls stay
 * in one place. Uses @tauri-apps/plugin-fs (the app grants read/write/
 * mkdir/exists for all paths in src-tauri/capabilities/default.json).
 */
import {
  exists,
  mkdir,
  readDir,
  lstat,
  readFile,
  writeTextFile,
} from "@tauri-apps/plugin-fs";
import { dirname, isAbsolute, normalize } from "@tauri-apps/api/path";
import { throwIfAborted } from "../../agent/abort";

/**
 * Validates and normalizes an absolute path.
 * Rejects empty paths and anything that is not absolute, so the tools
 * can never accidentally operate on the process working directory.
 */
export async function resolveAbsolutePath(
  rawPath: string,
): Promise<string> {
  const trimmed = rawPath.trim();

  if (trimmed.includes("\0")) throw new Error("Invalid null byte in path.");
  if (!trimmed) {
    throw new Error("A non-empty file path is required.");
  }

  if (!(await isAbsolute(trimmed))) {
    throw new Error(
      `Path must be absolute, got: ${trimmed}`,
    );
  }

  return normalize(trimmed);
}

export async function fileExists(filePath: string): Promise<boolean> {
  return exists(filePath);
}

/**
 * UTF-8 byte length of a string (Buffer is not available in the webview).
 */
export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

const MAX_BYTES = 2 * 1024 * 1024;
const writing = new Set<string>();

export async function readText(filePath: string, signal?: AbortSignal, preserveBom = false): Promise<string> {
  const info = await lstat(filePath);
  throwIfAborted(signal);
  if (!info.isFile || info.isSymlink) throw new Error("Expected a regular file: " + filePath);
  if (info.size > MAX_BYTES) throw new Error("File exceeds the 2 MiB limit: " + filePath);
  const bytes = await readFile(filePath);
  throwIfAborted(signal);
  if (bytes.length > MAX_BYTES) throw new Error("File exceeds the 2 MiB limit: " + filePath);
  if (bytes.includes(0)) throw new Error("Binary or UTF-16 file. Use a format-aware reader: " + filePath);
  try {
    return new TextDecoder("utf-8", {fatal:true, ignoreBOM:preserveBom}).decode(bytes);
  } catch {
    throw new Error("Invalid UTF-8. Check the encoding before editing: " + filePath);
  }
}

export async function writeText(
  filePath: string, content: string, signal?: AbortSignal, expected?: string, createOnly = false,
): Promise<void> {
  const key = /^[a-z]:/i.test(filePath) ? filePath.toLowerCase() : filePath;
  if (writing.has(key)) throw new Error("Another write is in progress. Read the file again before editing.");
  if (content.includes("\0")) throw new Error("Text files cannot contain null bytes.");
  if (utf8ByteLength(content) > MAX_BYTES) throw new Error("Result exceeds the 2 MiB file limit.");
  writing.add(key);
  try {
    throwIfAborted(signal);
    if (expected !== undefined) {
      if (await readText(filePath, signal, true) !== expected)
        throw new Error("File changed during editing. Read the latest lines and recalculate the edits.");
    } else {
      const parent = await dirname(filePath);
      if (parent && !(await exists(parent))) {
        throwIfAborted(signal);
        await mkdir(parent, {recursive:true});
      }
    }
    throwIfAborted(signal);
    if (createOnly) await writeTextFile(filePath,content,{createNew:true});
    else await writeTextFile(filePath,content);
  } finally {
    writing.delete(key);
  }
}

export type DirectoryEntryInfo = { name:string; path:string; isDirectory:boolean };

/**
 * Lists one directory level (non-recursive).
 */
export async function listDirectory(
  directoryPath: string,
): Promise<DirectoryEntryInfo[]> {
  const entries = await readDir(directoryPath);

  return entries.map((entry) => ({
    name: entry.name,
    path: `${directoryPath.replace(/[\\/]+$/, "")}/${entry.name}`,
    isDirectory: entry.isDirectory === true,
  }));
}

/**
 * Walks a directory tree recursively and yields file paths.
 *
 * Safety rules:
 * - symlinked directories are never followed
 * - hidden directories (name starts with ".") are skipped
 * - well-known heavy directories (node_modules, target, ...) are skipped
 * - unreadable directories are skipped instead of failing the whole walk
 *
 * Cancellation: when the chat run's abort signal fires, the walk stops
 * immediately with an AbortError instead of scanning the rest of the tree.
 */
const SKIPPED_DIRECTORIES = new Set([
  "node_modules",
  "target",
  "dist",
  "build",
  "out",
  "__pycache__",
]);

export async function* walkFiles(
  rootPath: string,
  signal?: AbortSignal,
  skipped?: () => void,
): AsyncGenerator<{ path: string; name: string }> {
  const stack: string[] = [rootPath];

  while (stack.length > 0) {
    throwIfAborted(signal);

    const directory = stack.pop() as string;

    let entries: Awaited<ReturnType<typeof readDir>>;
    try {
      entries = await readDir(directory);
    } catch (error) {
      throwIfAborted(signal);
      if (directory === rootPath) throw error;
      skipped?.();
      continue;
    }

    for (const entry of entries) {
      throwIfAborted(signal);

      const entryPath = `${directory.replace(/[\\/]+$/, "")}/${entry.name}`;

      if (entry.isSymlink) {
        continue;
      }

      if (entry.isDirectory) {
        if (
          entry.name.startsWith(".") ||
          SKIPPED_DIRECTORIES.has(entry.name)
        ) {
          continue;
        }
        stack.push(entryPath);
        continue;
      }

      if (entry.isFile) {
        yield { path: entryPath, name: entry.name };
      }
    }
  }
}
