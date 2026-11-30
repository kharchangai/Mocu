import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const fixture = fileURLToPath(new URL("./fixtures/sample.pdf", import.meta.url));
const outputRoot = await mkdtemp(path.join(os.tmpdir(), "pdf-reader-agent-output-"));
const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
const command = manifest.commands.find((item) => item.id === "convertPdfToMarkdown");
assert.ok(command, "the standalone PDF-to-Markdown agent command is declared");
assert.match(command.description, /Agent tool only/);

const child = spawn(process.execPath, ["--experimental-loader", "./tests/package-loader.mjs", "./index.js"], {
  cwd: root,
  env: { ...process.env, MOCU_EXTENSION_ROOT: root },
});
const lines = createInterface({ input: child.stdout });
const messages = [];
const waitFor = async (predicate) => {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const index = messages.findIndex(predicate);
    if (index >= 0) return messages.splice(index, 1)[0];
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for PDF conversion command.");
};
lines.on("line", (line) => {
  try { messages.push(JSON.parse(line)); } catch { /* Ignore non-JSON diagnostics. */ }
});

async function invoke(id) {
  child.stdin.write(JSON.stringify({
    jsonrpc: "2.0",
    id,
    method: "extension.execute",
    params: {
      command: "convertPdfToMarkdown",
      input: { pdfPath: fixture, outputDirectory: outputRoot },
      config: {},
    },
  }) + "\n");
  return waitFor((message) => message.id === id);
}

try {
  const first = await invoke(1);
  assert.equal(first.result.success, true, first.result.error);
  const result = first.result.output;
  assert.match(result.pdfId, /^sha256-[a-f0-9]{64}$/);
  assert.equal(result.pageCount, 1);
  assert.equal(result.complete, true);
  assert.deepEqual(result.savedPages, [1]);
  assert.deepEqual(result.reusedPages, []);
  assert.equal(result.folderPath, path.join(outputRoot, result.pdfId));
  assert.match(await readFile(path.join(result.folderPath, "1.md"), "utf8"), /PDF\.js browser integration test/);

  const second = await invoke(2);
  assert.equal(second.result.success, true, second.result.error);
  assert.deepEqual(second.result.output.savedPages, []);
  assert.deepEqual(second.result.output.reusedPages, [1], "intact page Markdown is reused on repeat conversion");

  child.stdin.write(JSON.stringify({
    jsonrpc: "2.0", id: 3, method: "extension.execute",
    params: { command: "convertPdfToMarkdown", input: { pdfPath: fixture, outputDirectory: "relative-output" }, config: {} },
  }) + "\n");
  const invalidPath = await waitFor((message) => message.id === 3);
  assert.equal(invalidPath.result.success, false);
  assert.match(invalidPath.result.error, /absolute local path/);
} finally {
  child.kill();
  lines.close();
  await rm(outputRoot, { recursive: true, force: true });
}

console.log("Agent PDF-to-Markdown smoke test passed: separate command, local extraction, per-page output, cache reuse, and path validation.");
