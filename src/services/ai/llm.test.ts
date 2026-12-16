import { beforeEach, describe, expect, it, vi } from "vitest";
import { getMainAgentLlm, getSavedAgentLlm } from "./llm";

const { status } = vi.hoisted(() => ({ status: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("./chatgpt-account", () => ({
  chatGptResponseFetch: vi.fn(),
  getChatGptStatus: status,
}));
vi.mock("../../store", () => ({
  readSettings: async () => ({
    apiKey: "gateway-key",
    mediumBaseUrl: "https://gateway.example/v1",
    expensiveBaseUrl: "https://gateway.example/v1",
    expensiveModel: "anthropic/claude-default",
  }),
}));

describe("saved agent model routing", () => {
  beforeEach(() => {
    status.mockResolvedValue({
      model: "gpt-default",
      models: [{ slug: "gpt-default" }, { slug: "gpt-luna" }],
    });
  });

  it.each(["gpt-luna", "openai/gpt-luna"])("uses the account for %s", async (model) => {
    expect(await getSavedAgentLlm(model)).toMatchObject({
      model: "gpt-luna",
      useResponsesApi: true,
    });
  });

  it("uses the account default when the agent has no saved model", async () => {
    expect(await getSavedAgentLlm(null)).toMatchObject({
      model: "gpt-default",
      useResponsesApi: true,
    });
  });

  it.each(["anthropic/claude-example", "openai/gpt-oss-20b"])("keeps %s on the API gateway", async (model) => {
    expect(await getSavedAgentLlm(model)).toMatchObject({ model, apiKey: "gateway-key" });
  });

  it("reports unavailable ChatGPT models without sending them to the gateway", async () => {
    await expect(getSavedAgentLlm("openai/gpt-unavailable")).rejects.toThrow(
      "unavailable for your ChatGPT account",
    );
  });

  it("uses API settings when the gateway is selected", async () => {
    status.mockResolvedValue({ model: null, models: [{ slug: "gpt-luna" }] });
    expect(await getSavedAgentLlm("openai/gpt-luna")).toMatchObject({
      model: "openai/gpt-luna",
      apiKey: "gateway-key",
    });
    expect(await getSavedAgentLlm()).toMatchObject({
      model: "anthropic/claude-default",
      apiKey: "gateway-key",
    });
  });
});

describe("main chat reasoning controls", () => {
  it("omits a saved gateway effort in ChatGPT mode", async () => {
    status.mockResolvedValue({
      model: "gpt-default",
      models: [{ slug: "gpt-default" }],
    });
    const model = await getMainAgentLlm("", { reasoningEffort: "high" });
    expect(model.invocationParams()).not.toHaveProperty("reasoning");
  });

  it("keeps the selected effort in API mode", async () => {
    status.mockResolvedValue({ model: null, models: [] });
    const model = await getMainAgentLlm("example", {
      baseUrl: "https://gateway.example/v1",
      reasoningEffort: "high",
    });
    expect(model.invocationParams()).toMatchObject({ reasoning: { effort: "high" } });
  });
});
