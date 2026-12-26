/*
 * edit_file tool — pi-style line editing.
 *
 * The agent reads a file with read_file (which returns line numbers),
 * then targets exact line ranges here. Each edit replaces the inclusive
 * line range [startLine, endLine] with the given text:
 *
 *   - replace line 7:          { startLine: 7,  endLine: 7,  text: "new text" }
 *   - replace lines 10-14:     { startLine: 10, endLine: 14, text: "..." }
 *   - delete lines 3-5:        { startLine: 3,  endLine: 5,  text: "" }
 *   - blank line 7:            { startLine: 7,  endLine: 7,  text: "\n" }
 *   - insert before line 20:   { startLine: 20, endLine: 19, text: "..." }
 *
 * All line numbers refer to the file as returned by read_file (1-based,
 * LF-normalized). Multiple edits in one call must not overlap and are
 * applied in a single pass, so the numbers stay valid.
 */
import { tool } from "@langchain/core/tools";
import type { RunnableConfig } from "@langchain/core/runnables";
import { z } from "zod";

import { isAbortError, throwIfAborted } from "../../agent/abort";

import {
  editTextLines,
  editLineDelta,
  formatNumberedLines,
  isReplacementRange,
  normalizeContent,
  replacementLines,
  splitLines,
  type LineEdit,
} from "./line-utils";
import {
  fileExists,
  readTextSnapshot,
  resolveAbsolutePath,
  writeText,
} from "./fs-adapter";

/**
 * How many context lines to show around each change in the result.
 */
const CONTEXT_LINES = 3;

export const lineEditInputSchema = z.object({
  expectedText: z.string().optional().describe(
    "Exact original lines without line-number prefixes. If supplied, a mismatch stops the entire batch. For insertion, use the text of the line before which you insert.",
  ),
  startLine: z
    .number()
    .int()
    .min(1)
    .describe(
      "1-based number of the first line to replace (as shown by read_file). " +
        "For a pure insertion, the line the new text is inserted before.",
    ),

  endLine: z
    .number()
    .int()
    .min(0)
    .describe(
      "1-based number of the last line to replace (inclusive). " +
        "Use endLine = startLine - 1 to insert without removing any line.",
    ),

  text: z
    .string()
    .describe(
      "Replacement text for the range. Use '' to delete the lines. " +
        "Use '\\n' for new lines; a trailing newline is a line terminator, " +
        "not an extra blank line (a lone '\\n' blanks exactly one line).",
    ),
});

export const editFileInputSchema = z.object({
  path: z
    .string()
    .min(1)
    .describe(
      "Absolute path of the file to edit, e.g. 'E:\\\\project\\\\src\\\\index.ts'.",
    ),

  edits: z
    .array(lineEditInputSchema)
    .min(1)
    .describe(
      "One or more non-overlapping line edits. All line numbers refer to the file as returned by read_file.",
    ),
});

export type EditFileInput = z.infer<typeof editFileInputSchema>;
export type LineEditInput = z.infer<typeof lineEditInputSchema>;

/**
 * Builds the before/after context preview for one applied edit.
 *
 * `deltaBefore` is the net line-count change caused by edits that sit
 * ABOVE this one (smaller line numbers). It shifts the "after" window so
 * the preview always shows the region of the edited file where this
 * edit's change actually landed — without it, edits earlier in the call
 * would slide the "after" content and show unrelated lines.
 * Exported for tests.
 */
export function formatEditPreview(
  before: string[],
  after: string[],
  edit: LineEdit,
  deltaBefore = 0,
): string {
  const wasInsertion = !isReplacementRange(edit);
  const removedCount = wasInsertion ? 0 : edit.endLine - edit.startLine + 1;
  const insertedCount = replacementLines(edit.text).length;
  const delta = insertedCount - removedCount;

  const beforeStart = Math.max(0, edit.startLine - 1 - CONTEXT_LINES);
  const beforeEnd = Math.min(
    before.length,
    (wasInsertion ? edit.startLine - 1 : edit.endLine) + CONTEXT_LINES,
  );

  // The same logical region in the fully-edited file: shifted by the
  // line-count changes of edits above this one and by this edit's own
  // delta, so the change itself is always inside the window.
  const afterStart = Math.min(
    Math.max(0, beforeStart + deltaBefore),
    after.length,
  );
  const afterEnd = Math.min(
    Math.max(afterStart, beforeEnd + deltaBefore + delta),
    after.length,
  );

  const shiftNote =
    deltaBefore === 0
      ? ""
      : ` -> now at line ${edit.startLine + deltaBefore}`;

  return [
    `--- ${removedCount === 0 ? "inserted before" : "replaced"} line ${edit.startLine}` +
      (removedCount > 1 ? `-${edit.endLine}` : "") +
      ` (${removedCount} line(s) removed, ${insertedCount} inserted)${shiftNote}`,
    formatNumberedLines(before.slice(beforeStart, beforeEnd), beforeStart + 1),
    "+++ after",
    formatNumberedLines(after.slice(afterStart, afterEnd), afterStart + 1),
  ].join("\n");
}

export const editFileTool = tool(
  async ({ path, edits }, config: RunnableConfig) => {
    const signal = config?.signal;

    try {
      throwIfAborted(signal);

      const filePath = await resolveAbsolutePath(path);

      if (!(await fileExists(filePath))) {
        return `Error: File not found: ${filePath}`;
      }

      const original = await readTextSnapshot(filePath, signal);
      const bom = original.text.startsWith("\uFEFF") ? "\uFEFF" : "";
      const content = original.text.slice(bom.length);
      const before = splitLines(content);

      const parsed: LineEdit[] = edits;
      for (const { startLine, endLine, expectedText } of edits) {
        if (expectedText === undefined) continue;
        const current = before.slice(startLine - 1, Math.max(startLine, endLine)).join("\n");
        if (current !== normalizeContent(expectedText)) {
          throw new Error(`Original text differs at line ${startLine}. Read the latest lines before editing.`);
        }
      }
      const updated = editTextLines(content, parsed);
      const after = splitLines(updated);
      if (updated === content) {
        return `No changes needed: ${filePath}. The requested text already matches. Do not repeat this edit; verify or continue.`;
      }
      throwIfAborted(signal);
      await writeText(filePath, bom + updated, signal, original);

      throwIfAborted(signal);

      // Preview in ascending line order, tracking how many lines earlier
      // edits added or removed so each "after" window lands on the exact
      // lines of the edited file where the change ended up.
      const ordered = [...parsed].sort(
        (a, b) => a.startLine - b.startLine || a.endLine - b.endLine,
      );
      let deltaBefore = 0;
      const previews: string[] = [];
      let budget = 12000;
      for (const edit of ordered) {
        const preview = formatEditPreview(before, after, edit, deltaBefore);
        deltaBefore += editLineDelta(edit);
        previews.push(preview.slice(0,budget));
        budget -= preview.length;
        if (budget <= 0) { previews.push("[Preview truncated. Verify with read_file.]"); break; }
      }

      return [
        `Edited file: ${filePath}`,
        `Applied ${parsed.length} edit(s): ${before.length} -> ${after.length} lines.`,
        "Next edit: use the AFTER line numbers below, or read_file again; old numbers may have shifted.",
        "",
        previews.join("\n\n"),
      ].join("\n");
    } catch (error) {
      // A cancelled run must surface as an abort, not as a tool error.
      if (isAbortError(error) || signal?.aborted) {
        throw error;
      }

      return `Error: ${error instanceof Error ? error.message : String(error)}`;
    }
  },
  {
    name: "edit_file",
    description:
      "Edit existing files using CURRENT read_file line numbers. " +
      "Replace startLine..endLine inclusive; text='' deletes; endLine=startLine-1 inserts before startLine. " +
      "Batch edits use the same original numbering and must not overlap. " +
      "Returns BEFORE/AFTER lines: verify AFTER and refresh numbers before another edit. " +
      "On failure change arguments/approach, or use terminal_executor if available; never repeat unchanged failed calls.",
    schema: editFileInputSchema,
  },
);

export default editFileTool;
