import { lstat, mkdtemp, readFile, rmdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { editFileTool } from "./edit-file-tool";
import { readFileTool } from "./read-file-tool";
import { writeFileTool } from "./write-file-tool";

vi.mock("@tauri-apps/api/path", async () => {
  const path = await import("node:path");
  return { dirname: path.dirname, isAbsolute: path.isAbsolute, normalize: path.normalize };
});

vi.mock("@tauri-apps/plugin-fs", async () => {
  const fs = await import("node:fs/promises");
  return {
    exists: async (path: string) => fs.lstat(path).then(() => true, () => false),
    mkdir: fs.mkdir,
    lstat: async (path: string) => {
      const stat = await fs.lstat(path);
      return { size: stat.size, isFile: stat.isFile(), isSymlink: stat.isSymbolicLink() };
    },
    readFile: fs.readFile,
    writeTextFile: (path: string, content: string, options?: { create?: boolean; createNew?: boolean }) =>
      fs.writeFile(path, content, { flag: options?.createNew ? "wx" : "w" }),
  };
});

it("creates, reads and edits source without altering unrelated bytes", async () => {
  const directory = await mkdtemp(join(process.cwd(), ".mocu-code-test-"));
  const path = join(directory, "sample code.ts");
  const original = "\uFEFFexport function label() {\r\n\treturn \"سلام 😀\";\r\n}\r\n";
  try {
    expect(await writeFileTool.invoke({ path, content: original })).toContain("Created file");
    expect(await readFileTool.invoke({ path, offset: 2, limit: 1 })).toContain('   2 | \treturn "سلام 😀";');
    expect(await editFileTool.invoke({
      path,
      edits: [{ startLine: 2, endLine: 2, expectedText: '\treturn "سلام 😀";', text: '\treturn "updated";' }],
    })).toContain("Edited file");
    expect(await writeFileTool.invoke({ path, content: "unexpected replacement" })).toContain("File already exists");
    expect(await readFileTool.invoke({ path })).toContain('   2 | \treturn "updated";');
    expect(await readFile(path)).toEqual(Buffer.from(original.replace("سلام 😀", "updated")));
    expect((await lstat(path)).isFile()).toBe(true);
  } finally {
    await unlink(path).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
    await rmdir(directory);
  }
});
