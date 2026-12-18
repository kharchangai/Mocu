import { beforeEach, describe, expect, it, vi } from "vitest";
import { getMainAgentLlm, getSavedAgentLlm } from "./llm";
import { getChatGptReasoningEfforts } from "./model-catalog";

const { status, fetch } = vi.hoisted(() => ({ status: vi.fn(), fetch: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: async (command: string) => {
    if (command === "chatgpt_status") return status();
    if (command === "chatgpt_access_token") return "test-account-token";
    throw new Error(`Unexpected command: ${command}`);
  },
}));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch }));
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

  it("applies supported per-agent effort for both account model forms and default", async () => {
    status.mockResolvedValue({model:"gpt-6.2-sol",models:[{slug:"gpt-6.2-sol"}]});
    for (const id of [null,"openai/gpt-6.2-sol","gpt-6.2-sol"]) {
      expect(await getSavedAgentLlm(id,"high")).toMatchObject({modelKwargs:{reasoning:{effort:"high"}}});
      expect((await getSavedAgentLlm(id,"minimal")).modelKwargs?.reasoning).toBeUndefined();
    }
  });

  it("passes reasoning to explicit and default API models without leaking across agents", async () => {
    status.mockResolvedValue({model:null,models:[]});
    for (const id of [null,"vendor/model"]) {
      expect(await getSavedAgentLlm(id,"medium")).toMatchObject({modelKwargs:{reasoning:{effort:"medium"}}});
      expect((await getSavedAgentLlm(id)).modelKwargs?.reasoning).toBeUndefined();
    }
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
  it("uses documented levels for a restored GPT-6.2 Sol session without capability metadata", () => {
    expect(getChatGptReasoningEfforts({ slug: "gpt-6.2-sol", display_name: "GPT-6.2 Sol" }))
      .toEqual(["low", "medium", "high", "xhigh", "max"]);
  });

  it("uses the account catalog's supported subset and excludes incompatible values", async () => {
    const sol = {
      slug: "gpt-6.2-sol",
      display_name: "GPT-6.2 Sol",
      supported_reasoning_levels: ["high", { effort: "medium" }, "none", "high", "unknown"],
    };
    status.mockResolvedValue({ model: sol.slug, models: [sol] });
    expect(getChatGptReasoningEfforts(sol)).toEqual(["medium", "high"]);
    expect((await getMainAgentLlm("", { reasoningEffort: "max" })).invocationParams())
      .not.toHaveProperty("reasoning");
  });

  it("sends the chosen level in the outbound account Responses request after binding tools", async () => {
    status.mockResolvedValue({ model: "gpt-6.2-sol", models: [{ slug: "gpt-6.2-sol" }] });
    fetch.mockResolvedValueOnce(Response.json({ error: { message: "End of mocked transport" } }, { status: 400 }));
    const model = await getMainAgentLlm("", { reasoningEffort: "max" });
    const withTools = model.bindTools([{ type: "function", function: { name: "test_tool", parameters: { type: "object" } } }]);
    await expect(withTools.invoke("Test")).rejects.toThrow("End of mocked transport");
    const [url, request] = fetch.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(request.headers.Authorization).toBe("Bearer test-account-token");
    expect(JSON.parse(request.body)).toMatchObject({
      model: "gpt-6.2-sol",
      reasoning: { effort: "max" },
      tools: [{ type: "namespace", name: "mocu" }],
    });
  });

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
