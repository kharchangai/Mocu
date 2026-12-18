import { describe, expect, it } from "vitest";
import { projectBatchSize } from "./project-batch";

describe("project tool batching", () => {
  const agent = { name: "agent_research" };
  const extension = { name: "extension_stats" };
  const selected = new Set([agent.name, extension.name]);
  const run = (id: string) => ({ name: "build_system", args: { action: "run", id } });
  it("allows mixed independent calls and caps concurrency", () => {
    expect(projectBatchSize([agent, extension, run("a"), run("b")], 0, selected)).toBe(3);
    expect(projectBatchSize([agent, extension, run("a"), run("b")], 2, selected)).toBe(2);
  });
  it("respects barriers and repeated targets", () => {
    for (const barrier of [{ name: "terminal_executor" }, { name: "ask_user" }, { name: "build_system", args: {action:"save"} }, agent]) {
      expect(projectBatchSize([agent, barrier, extension], 0, selected)).toBe(1);
    }
    expect(projectBatchSize([run("a"), run("a")], 0, selected)).toBe(1);
  });
});
