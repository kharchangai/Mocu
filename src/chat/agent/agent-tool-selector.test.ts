import { beforeEach, describe, expect, it, vi } from "vitest";

const { getJevDecision } = vi.hoisted(() => ({
  getJevDecision: vi.fn(),
}));

vi.mock("../../services/ai/tools/decision/Jev_model", () => ({
  getJevDecision,
}));

import {
  AGENT_TOOL_CATALOG,
} from "./agent-tool-catalog";
import {
  probabilityOfToolRelevance,
  selectAgentTools,
} from "./agent-tool-selector";

describe("agent-tool-selector", () => {
  beforeEach(() => {
    getJevDecision.mockReset();
  });

  it("sends the agent specification and full tool catalog to Jev, then returns exact matching names", async () => {
    getJevDecision.mockResolvedValue({
      answers: {
        terminal_executor: { noul: 0.94 },
        perplexity_search: { noul: 0.08 },
        load_skill: { noul: 0.4 },
        schedule_action: { noul: 0.01 },
      },
    });

    const selected = await selectAgentTools(
      "Role: project test specialist. Inspect the project, run its tests, diagnose failures, and make relevant fixes.",
    );

    expect(getJevDecision).toHaveBeenCalledWith(expect.objectContaining({
      state: {
        agent_specification:
          "Role: project test specialist. Inspect the project, run its tests, diagnose failures, and make relevant fixes.",
        available_tools: AGENT_TOOL_CATALOG,
      },
      questions: expect.objectContaining({
        terminal_executor: expect.objectContaining({ type: "noul" }),
        perplexity_search: expect.objectContaining({ type: "noul" }),
      }),
    }));
    expect(selected).toEqual([
      { name: "terminal_executor", relevance: 0.94 },
      { name: "find_relevant_skills", relevance: 1 },
    ]);
  });

  it("selects the summarization tool when summary work is explicitly requested", async () => {
    getJevDecision.mockResolvedValue({
      answers: Object.fromEntries(
        AGENT_TOOL_CATALOG.map(({ name }) => [name, { noul: 0.01 }]),
      ),
    });

    const selected = await selectAgentTools(
      "Create an agent that summarizes long reports into concise bullet points.",
    );

    expect(selected.map(({ name }) => name)).toContain("summarize_text");
  });

  it("selects the entity extraction tool when entity extraction is requested", async () => {
    getJevDecision.mockResolvedValue({
      answers: Object.fromEntries(
        AGENT_TOOL_CATALOG.map(({ name }) => [name, { noul: 0.01 }]),
      ),
    });

    const selected = await selectAgentTools(
      "Create an agent that extracts named entities like invoice numbers, vendors, and totals from documents.",
    );

    expect(selected.map(({ name }) => name)).toContain("extract_entities");
  });

  it("selects typed extraction for structured fields and Clairic requests", async () => {
    getJevDecision.mockResolvedValue({
      answers: Object.fromEntries(
        AGENT_TOOL_CATALOG.map(({ name }) => [name, { noul: 0.01 }]),
      ),
    });

    const selected = await selectAgentTools(
      "Create an agent that uses Clairic to extract typed fields, dates and estimates from documents.",
    );

    expect(selected.map(({ name }) => name)).toContain("extract_typed_fields");
  });
  it("honors explicitly requested tool categories in Persian even when Jev scores them low", async () => {
    getJevDecision.mockResolvedValue({
      answers: Object.fromEntries(
        AGENT_TOOL_CATALOG.map(({ name }) => [name, { noul: 0.01 }]),
      ),
    });

    const selected = await selectAgentTools(
      "یک ایجنت با ابزار ترمینال و فایل سیستم و داکویمنت و نوت بساز",
    );

    expect(selected.map(({ name }) => name)).toEqual([
      "terminal_executor",
      "filesystem",
      "documents",
      "notes",
      "find_relevant_skills",
    ]);
  });
  it("explicitly selects the interactive JavaScript preview tool for requested demos", async () => {
    getJevDecision.mockResolvedValue({
      answers: Object.fromEntries(AGENT_TOOL_CATALOG.map(({ name }) => [name, { noul: 0.01 }])),
    });

    const selected = await selectAgentTools(
      "Create an agent that explains the slope with an interactive JavaScript demo and runs it inline.",
    );

    expect(selected.map(({ name }) => name)).toContain("run_javascript_demo");
  });

  it("does not infer interactive execution from a plain code example request", async () => {
    getJevDecision.mockResolvedValue({
      answers: Object.fromEntries(AGENT_TOOL_CATALOG.map(({ name }) => [name, { noul: 0.01 }])),
    });

    const selected = await selectAgentTools(
      "Create an agent that explains slope and provides a JavaScript code example without running it.",
    );

    expect(selected.map(({ name }) => name)).not.toContain("run_javascript_demo");
  });

  it("recognizes Persian interactive JavaScript requests and code-only constraints", async () => {
    getJevDecision.mockResolvedValue({
      answers: Object.fromEntries(AGENT_TOOL_CATALOG.map(({ name }) => [name, { noul: 0.01 }])),
    });
    const interactive = await selectAgentTools("\u06cc\u06a9 \u0627\u06cc\u062c\u0646\u062a \u06a9\u0647 \u06a9\u062f \u062c\u0627\u0648\u0627\u0627\u0633\u06a9\u0631\u06cc\u067e\u062a \u062a\u0639\u0627\u0645\u0644\u06cc \u0627\u062c\u0631\u0627 \u06a9\u0646\u062f");
    const codeOnly = await selectAgentTools("\u06cc\u06a9 \u0627\u06cc\u062c\u0646\u062a \u06a9\u0647 \u06a9\u062f \u062c\u0627\u0648\u0627\u0627\u0633\u06a9\u0631\u06cc\u067e\u062a \u0628\u062f\u0647 \u0648\u0644\u06cc \u0628\u062f\u0648\u0646 \u0627\u062c\u0631\u0627");
    expect(interactive.map(({ name }) => name)).toContain("run_javascript_demo");
    expect(codeOnly.map(({ name }) => name)).not.toContain("run_javascript_demo");
  });

  it("selects full-monitor vision for a screen-coordinate agent even if Jev scores it low", async () => {
    getJevDecision.mockResolvedValue({
      answers: Object.fromEntries(AGENT_TOOL_CATALOG.map(({ name }) => [name, { noul: 0.01 }])),
    });

    const selected = await selectAgentTools("Create an agent that looks at the monitor and identifies visible controls and coordinates.");
    expect(selected.map(({ name }) => name)).toContain("desktop_vision_action");
  });

  it("uses explicitly named tools if Jev is unavailable", async () => {
    getJevDecision.mockRejectedValue(new Error("Decision API unavailable"));

    const selected = await selectAgentTools("Create an agent with terminal and filesystem tools.");

    expect(selected.map(({ name }) => name)).toEqual([
      "terminal_executor",
      "filesystem",
      "find_relevant_skills",
    ]);
  });

  it("accepts supported Jev answer shapes and clamps probabilities", () => {
    expect(probabilityOfToolRelevance({ noul: 1.4 })).toBe(1);
    expect(probabilityOfToolRelevance({ probabilities: { true: 0.72 } })).toBe(0.72);
    expect(probabilityOfToolRelevance({ value: true })).toBe(1);
    expect(probabilityOfToolRelevance(undefined)).toBe(0);
  });

  it("includes the skill finder by default for every new agent", async () => {
    getJevDecision.mockResolvedValue({ answers: {} });

    const selected = await selectAgentTools("Role: general helper. Answer everyday questions and assist with simple tasks.");

    expect(selected).toEqual([{ name: "find_relevant_skills", relevance: 1 }]);
  });

  it("rejects an empty specification and forwards the cancellation signal", async () => {
    await expect(selectAgentTools("  ")).rejects.toThrow("non-empty agent specification");

    const controller = new AbortController();
    getJevDecision.mockResolvedValue({ answers: {} });
    await selectAgentTools("Role: helper agent. Assist with everyday questions.", { signal: controller.signal });
    expect(getJevDecision).toHaveBeenCalledWith(expect.objectContaining({
      signal: controller.signal,
    }));
  });
});
