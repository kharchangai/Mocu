/*
 * read_file tool — pi-style file reading.
 *
 * Returns the file content with line numbers so the agent can reference
 * exact lines later in edit_file. Supports offset/limit for reading a
 * specific window of a large file.
 */
import { tool } from "@langchain/core/tools";
import type { RunnableConfig } from "@langchain/core/runnables";
import { z } from "zod";

import { isAbortError, throwIfAborted } from "../../agent/abort";

import {
  formatNumberedLines,
  splitLines,
} from "./line-utils";
import {
  fileExists,
  inspectPath,
  listDirectory,
  readText,
  resolveAbsolutePath,
} from "./fs-adapter";

/**
 * Output limits, mirroring pi's read tool behaviour.
 */

const MAX_OUTPUT_LINES = 2_000;
const DEFAULT_OUTPUT_LINES = 400;
const MAX_OUTPUT_CHARS = 50_000;

export const readFileInputSchema = z.object({
  path: z
    .string()
    .min(1)
    .describe(
      "Absolute path of the file to read, e.g. 'E:\\\\project\\\\src\\\\index.ts'.",
    ),

  mode: z.enum(["text", "info", "list"]).optional().describe(
    "Default text reads numbered lines. Info returns file type and byte size without decoding. List shows entries in a directory.",
  ),

  offset: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe(
      "1-based line number to start reading from. Omit to start at line 1.",
    ),

  column: z.number().int().min(1).optional().describe("1-based UTF-16 column on the first line. Only use when a previous result requests it."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_OUTPUT_LINES)
    .optional()
    .describe(
      `Maximum number of lines to return (default ${DEFAULT_OUTPUT_LINES}, max ${MAX_OUTPUT_LINES}).`,
    ),
});

export type ReadFileInput = z.infer<typeof readFileInputSchema>;

/**
 * Renders a line window of a file with line numbers.
 * Exported for tests.
 */
export function renderNumberedWindow(
  content: string,
  offset: number,
  limit: number,
  column = 1,
): { nextColumn?:number; text: string; totalLines: number; shownFrom: number; shownTo: number } {
  const lines = splitLines(content);
  const totalLines = lines.length;

  const start = Math.min(offset, totalLines + 1) - 1;
  const end = Math.min(start + limit, totalLines);
  const window = lines.slice(start, end);

  if (window.length) {
    const first = window[0];
    if (column > first.length + 1) throw new Error("Column exceeds the requested line length.");
    const begin = column - 1;
      if (begin > 0 && /[\uD800-\uDBFF]/.test(first[begin - 1]) && /[\uDC00-\uDFFF]/.test(first[begin])) {
        throw new Error("Column splits a Unicode character. Use the previous column or the returned continuation.");
      }
    let stop = begin + MAX_OUTPUT_CHARS - 16;
    if (stop < first.length) {
      if (/[\uDC00-\uDFFF]/.test(first[stop])) stop--;
      return {text:formatNumberedLines([first.slice(begin,stop)],start+1),
        totalLines,shownFrom:start+1,shownTo:start+1,nextColumn:stop+1};
    }
    window[0] = first.slice(begin);
  }
  // Enforce the char budget without breaking the line window.
  let charBudget = MAX_OUTPUT_CHARS;
  const kept: string[] = [];

  for (const line of window) {
    charBudget -= line.length + 4 + Math.max(4,String(totalLines).length);
    if (charBudget < 0) {
      break;
    }
    kept.push(line);
  }

  return {
    text: formatNumberedLines(kept, start + 1),
    totalLines,
    shownFrom: start + 1,
    shownTo: start + kept.length,
  };
}

export const readFileTool = tool(
  async ({ path, offset, limit, column, mode }, config: RunnableConfig) => {
    const signal = config?.signal;

    try {
      throwIfAborted(signal);

      const filePath = await resolveAbsolutePath(path);

      if (!(await fileExists(filePath))) {
        return `Error: File not found: ${filePath}`;
      }

      if (mode === "info" || mode === "list") {
        const info = await inspectPath(filePath);
        throwIfAborted(signal);
        const type = info.isSymlink ? "symlink" : info.isDirectory ? "directory" : info.isFile ? "file" : "other";
        if (mode === "info") return `Path: ${filePath}\nType: ${type}\nBytes: ${info.size}`;
        if (type !== "directory") return `Error: Expected a directory: ${filePath}`;
        const entries = await listDirectory(filePath);
        throwIfAborted(signal);
        entries.sort((first, second) => first.name.localeCompare(second.name));
        const start = (offset ?? 1) - 1;
        const end = Math.min(start + (limit ?? 100), entries.length);
        const names = entries.slice(start, end).map((entry) =>
          JSON.stringify(entry.name) + (entry.isDirectory ? " (directory)" : ""),
        );
        const shown: string[] = [];
        let remaining = MAX_OUTPUT_CHARS;
        for (const name of names) {
          remaining -= name.length + 1;
          if (remaining < 0) break;
          shown.push(name);
        }
        const next = start + shown.length;
        return [`Directory: ${filePath} (${entries.length} entries)`, ...shown,
          ...(next < entries.length ? [`Continue with mode=list, offset=${next + 1}.`] : []),
        ].join("\n");
      }
      const content = await readText(filePath, signal);

      throwIfAborted(signal);

      const { nextColumn, text, totalLines, shownFrom, shownTo } = renderNumberedWindow(
        content,
        offset ?? 1,
        limit ?? DEFAULT_OUTPUT_LINES,
        column,
      );

      const header = [
        `File: ${filePath}${column && column > 1 ? " (first line starts at column " + column + ")" : ""}`,
        `Lines: ${totalLines} total, showing ${
          shownFrom > shownTo ? "none (offset is past the end)" : `${shownFrom}-${shownTo}`
        }`,
      ].join("\n");

      const footer =
        nextColumn ? `\n\n[Partial line. Continue with offset=${shownTo}, column=${nextColumn}. Do not replace a partial line.]` : shownTo < totalLines
          ? `\n\n[Output truncated. Continue with offset=${shownTo + 1} to read more.]`
          : "";

      return `${header}\n\n${text}${footer}`;
    } catch (error) {
      // A cancelled run must surface as an abort, not as a tool error.
      if (isAbortError(error) || signal?.aborted) {
        throw error;
      }

      return `Error: ${error instanceof Error ? error.message : String(error)}`;
    }
  },
  {
    name: "read_file",
    description:
      "Reads a text file and returns its content with 1-based line numbers (format: '  12 | text'). " +
      "Use offset and limit to read a specific line window. Use mode=info for file metadata, including binary files, or mode=list for directory entries. " +
      "The returned line numbers are the numbers to pass to edit_file for changing those exact lines.",
    schema: readFileInputSchema,
  },
);

export default readFileTool;
