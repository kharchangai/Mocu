import { expect, it, vi } from "vitest";
import { loadInstallableExtensions } from "./extension-catalog";

vi.mock("@tauri-apps/api/path", () => ({
  appDataDir: async () => "/app",
  join: async (...parts: string[]) => parts.join("/"),
}));
vi.mock("@tauri-apps/plugin-fs", () => ({
  BaseDirectory: { AppData: 1 },
  readDir: async (folder: string) => {
    const names = folder === "extensions-default" ? ["finance", "bridge"] : ["news"];
    return names.map(name => ({ name, isDirectory: true, isSymlink: false }));
  },
  exists: async (p: string) => !p.endsWith("finance/manifest.json"),
  readTextFile: async (p: string) => JSON.stringify({
    id: p, name: p, description: "Example", version: "0.1", runtime: "node", entry: "index.js",
  }),
}));

it("finds categorized defaults without descending into packaged extensions", async () => {
  const entries = await loadInstallableExtensions();
  expect(entries.map(entry => entry.sourcePath).sort()).toEqual([
    "/app/extensions-default/bridge",
    "/app/extensions-default/finance/news",
  ]);
});
