import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  exists: vi.fn(),
  readTextFile: vi.fn(),
  writeTextFile: vi.fn(),
  writeFile: vi.fn(),
  readBytes: vi.fn(),
  mkdir: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: mocks.exists,
  mkdir: mocks.mkdir,
  readDir: vi.fn(),
  lstat: async () => ({isFile:true,size:100}),
  readFile: async (path:string) => (await mocks.readBytes(path)) ?? new TextEncoder().encode(await mocks.readTextFile(path)),
  writeTextFile: mocks.writeTextFile,
  writeFile: mocks.writeFile,
}));

vi.mock("@tauri-apps/api/path", () => ({
  dirname: async (path: string) => path.replace(/[\\/][^\\/]+$/, ""),
  isAbsolute: async () => true,
  normalize: async (path: string) => path,
}));

import { editFileTool } from "./edit-file-tool";

describe("edit_file line-ending preservation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readBytes.mockReset();
    mocks.exists.mockResolvedValue(true);
    mocks.writeTextFile.mockResolvedValue(undefined);
  });

  it("preserves the UTF-8 BOM when replacing the first line", async () => {
    mocks.readTextFile.mockResolvedValue("\uFEFFfirst\r\nsecond");
    await editFileTool.invoke({path:"/test.txt", edits:[{startLine:1,endLine:1,text:"سلام"}]});
    expect(mocks.writeTextFile).toHaveBeenCalledWith("/test.txt","\uFEFFسلام\r\nsecond", { create: false });
  });

  it("preserves UTF-16BE and mixed line endings when editing", async () => {
    mocks.readBytes.mockResolvedValue(Uint8Array.of(254, 255, 0, 97, 0, 13, 0, 10, 0, 98, 0, 10, 0, 99));
    const result = await editFileTool.invoke({
      path: "/test.txt",
      edits: [{ startLine: 2, endLine: 2, expectedText: "b", text: "X" }],
    });
    expect(result).toContain("Edited file");
    expect(mocks.writeFile).toHaveBeenCalledWith(
      "/test.txt", Uint8Array.of(254, 255, 0, 97, 0, 13, 0, 10, 0, 88, 0, 10, 0, 99), { create: false },
    );
  });

  it("rejects stale source text before writing any part of the batch", async () => {
    mocks.readTextFile.mockResolvedValue("shifted\noriginal");
    const result = await editFileTool.invoke({
      path: "/test.txt",
      edits: [{ startLine: 1, endLine: 1, expectedText: "original", text: "new" }],
    });
    expect(result).toContain("Original text differs at line 1");
    expect(mocks.writeTextFile).not.toHaveBeenCalled();
  });

  it("does not overwrite a concurrent change", async () => {
    mocks.readTextFile.mockResolvedValueOnce("old").mockResolvedValueOnce("other writer");
    const result = await editFileTool.invoke({path:"/test.txt", edits:[{startLine:1,endLine:1,text:"new"}]});
    expect(result).toContain("File changed");
    expect(mocks.writeTextFile).not.toHaveBeenCalled();
  });

  it("preserves CRLF endings when editing a Windows source file", async () => {
    mocks.readTextFile.mockResolvedValue("const first = 1;\r\nconst second = 2;\r\n");

    await editFileTool.invoke(
      {
        path: "E:\\project\\example.ts",
        edits: [{ startLine: 2, endLine: 2, text: "const second = 3;" }],
      },
      {},
    );

    expect(mocks.writeTextFile).toHaveBeenCalledWith(
      "E:\\project\\example.ts",
      "const first = 1;\r\nconst second = 3;\r\n",
      { create: false },
    );
  });

  it("uses the existing line ending for inserted replacement lines", async () => {
    mocks.readTextFile.mockResolvedValue("first\r\nlast\r\n");

    await editFileTool.invoke(
      {
        path: "E:\\project\\example.ts",
        edits: [{ startLine: 2, endLine: 1, text: "middle one\nmiddle two" }],
      },
      {},
    );

    expect(mocks.writeTextFile).toHaveBeenCalledWith(
      "E:\\project\\example.ts",
      "first\r\nmiddle one\r\nmiddle two\r\nlast\r\n",
      { create: false },
    );
  });
  it("reports an unchanged edit without writing the file again", async () => {
    mocks.readTextFile.mockResolvedValue("first\r\nsecond\r\n");
    const result = await editFileTool.invoke({
      path: "E:\\project\\example.ts",
      edits: [{ startLine: 2, endLine: 2, text: "second" }],
    }, {});
    expect(result).toContain("No changes needed");
    expect(result).toContain("Do not repeat");
    expect(mocks.writeTextFile).not.toHaveBeenCalled();
  });

  it("validates the entire batch before writing and preserves the error reason", async () => {
    mocks.readTextFile.mockResolvedValue("first\nsecond\nthird\n");
    const result = await editFileTool.invoke({
      path: "E:\\project\\example.ts",
      edits: [
        { startLine: 1, endLine: 2, text: "one" },
        { startLine: 2, endLine: 3, text: "two" },
      ],
    }, {});
    expect(result).toContain("Error: Overlapping edits");
    expect(mocks.writeTextFile).not.toHaveBeenCalled();
  });

  it("reminds the model to use fresh AFTER numbers for the next edit", async () => {
    mocks.readTextFile.mockResolvedValue("first\nsecond\n");
    const result = await editFileTool.invoke({
      path: "E:\\project\\example.ts",
      edits: [{ startLine: 1, endLine: 0, text: "inserted" }],
    }, {});
    expect(result).toContain("use the AFTER line numbers");
    expect(result).toContain("   2 | first");
  });
});
