import { beforeEach, describe, expect, it, vi } from "vitest";

const { parseAgentDefinition, selectAgentTools } = vi.hoisted(() => ({
  parseAgentDefinition: vi.fn(),
  selectAgentTools: vi.fn(),
}));

vi.mock("../../../chat/agent/agent-definition-parser", () => ({
  parseAgentDefinition,
}));
vi.mock("../../../chat/agent/agent-tool-selector", () => ({
  selectAgentTools,
}));

import { createAgentTool } from "./create_agent_tool";

const definition = {
  agentName: "Project Test Specialist",
  description: "Runs project tests and verifies fixes.",
  mainInstruction: "Inspect the project, run relevant tests, and report verified results.",
  agents: [],
  skills: [],
  tools: ["terminal_executor"],
  toolSelectionConfigured: true,
  extensions: [],
  llm: null,
};

describe("createAgentTool", () => {
  beforeEach(() => {
    parseAgentDefinition.mockReset().mockResolvedValue(definition);
    selectAgentTools.mockReset().mockResolvedValue([
      { name: "terminal_executor", relevance: 0.97 },
    ]);
  });

  it("uses the assistant-authored specification for both capability selection and definition generation", async () => {
    const agentSpecification = [
      "Name: Project Test Specialist.",
      "Role: inspect a software project, run its test suite, diagnose failures, and make relevant fixes.",
      "Workflow: identify the project's test command, run the tests, inspect failures, fix only relevant issues, rerun affected tests, and report verified results.",
      "Capability: use terminal commands to inspect the project and run tests.",
      "Constraints: do not claim tests passed unless their results confirm it.",
    ].join("\n");

    const result = await createAgentTool.invoke({ agentSpecification });

    expect(selectAgentTools).toHaveBeenCalledWith(
      agentSpecification,
      expect.objectContaining({ signal: undefined }),
    );
    expect(parseAgentDefinition).toHaveBeenCalledWith(agentSpecification, {
      selectedTools: ["terminal_executor"],
    });
    expect(result).toContain("Agent created successfully.");
    expect(result).toContain("Name: Project Test Specialist");
  });
});
