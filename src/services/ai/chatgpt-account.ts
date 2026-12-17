import { invoke } from "@tauri-apps/api/core";
import { fetch } from "@tauri-apps/plugin-http";

export const CHATGPT_CONNECTION_CHANGED = "mocu-chatgpt-connection-changed";

const responsesUrl = "https://api.openai.com/v1/responses";

export interface ChatGptModel {
  slug: string;
  display_name: string;
  supported_reasoning_levels?: Array<string | { effort: string }>;
}

export interface ChatGptStatus {
  connected: boolean;
  email: string | null;
  model: string | null;
  models: ChatGptModel[];
}

export const getChatGptStatus = () => invoke<ChatGptStatus>("chatgpt_status");
export const signInToChatGpt = () => invoke<ChatGptStatus>("chatgpt_sign_in");
export const signOutOfChatGpt = () => invoke<ChatGptStatus>("chatgpt_sign_out");
export const selectChatGptModel = (model: string | null) =>
  invoke<ChatGptStatus>("chatgpt_select_model", { model });

export const chatGptResponseFetch = (model: string): typeof globalThis.fetch =>
  async (requestInput, init) => {
    const request = new Request(requestInput, init);
    if (request.url !== responsesUrl || request.method !== "POST") {
      throw new Error("ChatGPT plan usage requires the OpenAI Responses endpoint.");
    }
    const {
      input,
      tools,
      ...body
    } = await request.json();
    // The ChatGPT plan endpoint accepts stateless requests and a subset of Responses options.
    for (const field of [
      "background", "conversation", "max_output_tokens", "max_tool_calls",
      "metadata", "moderation", "multi_agent", "previous_response_id", "prompt",
      "prompt_cache_retention", "safety_identifier", "temperature", "top_logprobs",
      "top_p", "truncation", "user",
    ]) {
      delete body[field];
    }
    if (!Array.isArray(input)) {
      throw new Error("ChatGPT requests need a message history.");
    }
    const messages = input.map((item) => {
      if (item.role === "system") return { ...item, role: "developer" };
      if (item.type === "function_call" || item.type === "custom_tool_call") {
        return { ...item, namespace: "mocu" };
      }
      return item;
    });
    const localTools = tools?.filter((tool: { type: string }) =>
      tool.type === "function" || tool.type === "custom",
    ) ?? [];
    const hostedTools = tools?.filter((tool: { type: string }) =>
      tool.type !== "function" && tool.type !== "custom",
    ) ?? [];
    const responseTools = localTools.length
      ? [...hostedTools, {
          type: "namespace",
          name: "mocu",
          description: "Tools called by Mocu",
          tools: localTools,
        }]
      : hostedTools;
    const accessToken = await invoke<string>("chatgpt_access_token", { model });
    // Build the headers here to keep credentials out of LangChain configuration and traces.
    return fetch(responsesUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...body,
        input: messages,
        tools: responseTools.length ? responseTools : undefined,
        model,
        store: false,
        stream: true,
      }),
      redirect: "error",
      maxRedirections: 0,
      signal: request.signal,
    });
  };
