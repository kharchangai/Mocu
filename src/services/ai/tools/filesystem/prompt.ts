/*
 * System-prompt rules for the pi-style file tools (read_file, write_file,
 * edit_file, find_file). Appended to the chat agent system prompt by
 * chat-agent.ts and project-agent.ts. Kept compact on purpose: argument
 * details live in each tool's schema, so only cross-tool workflow rules
 * belong here.
 */
export const FILE_TOOLS_SYSTEM_PROMPT = `
FILE TOOLS RULES

- Use absolute paths. Search inside PROJECT PATH unless the user specifies another location; never guess paths.
- Know the file? read_file directly. Use mode=list for directories and mode=info for file metadata.
- Use find_file with literal for exact text, contentPattern for JavaScript regex, and namePattern for filenames. Omit query for exact code search; use query with short patterns for meaning.
- Text: UTF-8 or BOM-marked UTF-16, max 8 MiB. Resume with returned offset/column. Never replace partial lines. Partial scans may miss files.
- Serialize writes per file. On conflict, reread and recalculate.
- Read the target region before editing. Include expectedText with the exact original lines when replacing or deleting. Never copy the "12 |" prefixes into code.
- edit_file: replace = startLine..endLine inclusive; delete = text ""; insert before N = startLine N, endLine N-1. Example: {startLine: 8, endLine: 7, text: "new code"}.
- Batch edits use original numbers and must not overlap. Use AFTER numbers or reread before editing again.
- write_file creates files. overwrite=true replaces the entire file.
- On error, change the arguments or approach; never repeat a failed call unchanged. If needed, use terminal_executor with the host shell (PowerShell on Windows). Respect permissions and verify the diff.
- Modify only what the task authorizes. Verify changes before claiming success.
`.trim();
