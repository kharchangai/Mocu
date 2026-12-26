/*
 * Pure line-number helpers shared by the read / write / edit / find file
 * tools (the pi-style filesystem tool set).
 *
 * Line model (used consistently by every tool):
 * - Content is normalized to LF ("\n") line separators.
 * - Line numbers are 1-based and shown to the agent exactly as returned by
 *   read_file / find_file, so edit_file can target the same numbers.
 * - A line array is content.split("\n"), so a file ending with a newline
 *   has a final empty line and joinLines(splitLines(text)) === normalized text.
 */

export function normalizeContent(content: string): string {
  return content.replace(/\r\n?/g, "\n");
}

export function splitLines(content: string): string[] {
  return normalizeContent(content).split("\n");
}

export function detectLineEnding(content: string): "\n" | "\r\n" | "\r" {
  const counts = new Map<string, number>();
  let firstSeen: string | undefined;

  for (const match of content.matchAll(/\r\n|\r|\n/g)) {
    const ending = match[0];
    firstSeen ??= ending;
    counts.set(ending, (counts.get(ending) ?? 0) + 1);
  }

  if (!firstSeen) {
    return "\n";
  }

  return [...counts.entries()].reduce((mostCommon, current) =>
    current[1] > mostCommon[1] ? current : mostCommon,
  )[0] as "\n" | "\r\n" | "\r";
}

export function joinLines(lines: string[], lineEnding = "\n"): string {
  return lines.join(lineEnding);
}

/*
 * Formats lines with right-aligned line numbers:
 *
 *   12 | const answer = 42;
 *
 * startLine is the 1-based number of the first entry of `lines`.
 */
export function formatNumberedLines(
  lines: string[],
  startLine = 1,
): string {
  const lastNumber = startLine + lines.length - 1;
  const width = Math.max(4, String(lastNumber).length);

  return lines
    .map(
      (text, index) =>
        `${String(startLine + index).padStart(width)} | ${text}`,
    )
    .join("\n");
}

export type LineEdit = {
  /**
   * First line of the replaced range (1-based, inclusive).
   * For pure insertion this is the line the text is inserted before.
   */
  startLine: number;
  /**
   * Last line of the replaced range (1-based, inclusive).
   * Defaults to startLine. Use endLine = startLine - 1 for a pure
   * insertion (no line is removed).
   */
  endLine: number;
  /**
   * Replacement text. Empty string deletes the range.
   */
  text: string;
};

/**
 * True when the edit replaces the inclusive range [startLine, endLine].
 */
export function isReplacementRange(edit: LineEdit): boolean {
  return edit.endLine >= edit.startLine;
}

/**
 * Splits replacement text into lines.
 *
 * - "" (empty text) becomes an empty array, so it deletes the range.
 * - A trailing newline is treated as a line terminator, NOT as an extra
 *   blank line: "x\n" replaces with one line "x", and a lone "\n" blanks
 *   exactly one line. ("x\n\n" therefore replaces with "x" plus a blank.)
 */
export function replacementLines(text: string): string[] {
  if (text === "") {
    return [];
  }

  const lines = normalizeContent(text).split("\n");

  if (lines.length > 1 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  return lines;
}

/**
 * Net line-count change of one edit: inserted lines minus removed lines
 * (0 for a pure insertion).
 */
export function editLineDelta(edit: LineEdit): number {
  const removed = isReplacementRange(edit)
    ? edit.endLine - edit.startLine + 1
    : 0;

  return replacementLines(edit.text).length - removed;
}

/**
 * Validates one edit against a file with `totalLines` lines.
 * Throws an Error with a clear message when the range is invalid.
 */
export function validateLineEdit(
  edit: LineEdit,
  totalLines: number,
): void {
  const { startLine, endLine } = edit;

  if (!Number.isInteger(startLine) || startLine < 1) {
    throw new Error(
      `startLine must be a 1-based integer, got ${String(startLine)}.`,
    );
  }

  if (!Number.isInteger(endLine)) {
    throw new Error(
      `endLine must be a 1-based integer, got ${String(endLine)}.`,
    );
  }

  if (isReplacementRange(edit)) {
    if (startLine > totalLines) {
      throw new Error(
        `startLine ${startLine} is beyond the end of the file (${totalLines} lines).`,
      );
    }

    if (endLine > totalLines) {
      throw new Error(
        `endLine ${endLine} is beyond the end of the file (${totalLines} lines).`,
      );
    }

    return;
  }

  // Pure insertion: endLine === startLine - 1.
  if (endLine !== startLine - 1) {
    throw new Error(
      `Invalid line range ${startLine}-${endLine}: expected ` +
        `startLine <= endLine (replacement) or endLine = startLine - 1 (insertion).`,
    );
  }

  if (startLine > totalLines + 1) {
    throw new Error(
      `Cannot insert before line ${startLine}: the file has ${totalLines} lines.`,
    );
  }
}

/**
 * Applies a single edit to `lines` and returns a new array.
 * The edit must already be validated with validateLineEdit().
 */
export function applyLineEdit(
  lines: string[],
  edit: LineEdit,
): string[] {
  const inserted = replacementLines(edit.text);

  if (isReplacementRange(edit)) {
    return [
      ...lines.slice(0, edit.startLine - 1),
      ...inserted,
      ...lines.slice(edit.endLine),
    ];
  }

  // Pure insertion before startLine (startLine may be lines.length + 1).
  return [
    ...lines.slice(0, edit.startLine - 1),
    ...inserted,
    ...lines.slice(edit.startLine - 1),
  ];
}

/**
 * Applies several edits to one file in a single pass.
 *
 * Edits are validated against the original line numbering (the same
 * numbers the agent saw in read_file) and must not overlap. They are
 * applied in ascending order while copying untouched lines once.
 */
export function applyLineEdits<T = string>(
  lines: T[],
  edits: LineEdit[],
  makeReplacement: (text: string, index: number, edit: LineEdit) => T =
    (text) => text as T,
): T[] {
  for (const edit of edits) {
    validateLineEdit(edit, lines.length);
  }

  const sorted = [...edits].sort((a,b) => a.startLine - b.startLine);
  const result: T[] = [];
  let cursor = 0;
  let previous: LineEdit | undefined;
  for (const edit of sorted) {
    if (previous && edit.startLine <= Math.max(previous.startLine,previous.endLine)) {
      throw new Error("Overlapping edits: line ranges starting at " + previous.startLine + " and " + edit.startLine + " overlap.");
    }
    while (cursor < edit.startLine - 1) result.push(lines[cursor++]);
    replacementLines(edit.text).forEach((line, index) => {
      result.push(makeReplacement(line, index, edit));
    });
    cursor = edit.endLine;
    previous = edit;
  }
  while (cursor < lines.length) result.push(lines[cursor++]);
  return result;
}

export function editTextLines(content: string, edits: LineEdit[]): string {
  const endings = content.match(/\r\n|\r|\n/g) ?? [];
  const fallback = detectLineEnding(content);
  const original = splitLines(content).map((line, index) => ({ line, ending: endings[index] }));
  const updated = applyLineEdits(original, edits, (line, index, edit) => ({
    line,
    ending: isReplacementRange(edit)
      ? endings[Math.min(edit.startLine - 1 + index, edit.endLine - 1)]
      : endings[edit.startLine - 2] ?? endings[edit.startLine - 1],
  }));
  return updated.map(({ line, ending }, index) =>
    index === updated.length - 1 ? line : line + (ending ?? fallback),
  ).join("");
}
