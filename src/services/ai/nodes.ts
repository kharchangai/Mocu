import { toolDurationFailure, toolInvocationConfig } from "./agent/tool-duration";
// main-agent.ts

import {
  AIMessage,
  BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";

import { RunnableConfig } from "@langchain/core/runnables";

import {
  isAbortError,
  throwIfAborted,
} from "./agent/abort";

import {
  getTextContent,
  getToolResultText,
  stripMarkdown,
  dispatchAgentActivity,
} from "./agent/helpers";

import {
  buildUserMemoryPrompt,
  getPreviousConversationTurn,
  retrieveUserMemory,
  saveUserMemoryInBackground,
} from "./agent/user-memory";
import {
  buildMainAgentSystemPrompt,
  buildToolResultSummaryPrompt,
} from "./agent/prompts";

import { GraphState } from "./state";
import { getAsyncLLM } from "./llm";

import { ToolExecutor } from "./agent/tool-executor";

import {
  scheduleTool,
  type ScheduleActionInput,
} from "../../schedule/schedule-tool";
import { desktopVisionTool } from "./tools/desktop-vision-tool";
import { terminalExecutionTool } from "./tools/terminal_execution_tool";
import { perplexitySearchTool } from "./tools/perplexity_search_tool";
import {
  textToSpeechTool,
  speechControlTool,
  type SpeakTextInput,
} from "./tools/text_to_speech_tool";

import {
  notesTools,
  saveNoteTool,
  readNoteTool,
  updateNoteTool,
  deleteNoteTool,
  listNotesTool,
} from "./tools/notes_tools";

import {
  buildNotesContextPrompt,
} from "../../chat/notes";

import {
  getChatIdFromConfig,
} from "../../chat/services/toolActivity";

const MAX_STEPS = 3;

type ToolArgs = Record<string, unknown>;

const getStringArg = (
  args: ToolArgs,
  key: string,
): string => {
  const value = args[key];

  return typeof value === "string" ? value : "";
};

const createToolExecutor = (
  terminalTool: {
    invoke: (
      args: ToolArgs,
      config?: RunnableConfig,
    ) => Promise<unknown>;
  },
  config: RunnableConfig,
): ToolExecutor => {
  const toolExecutor = new ToolExecutor();

  toolExecutor.registerTool({
    name: "schedule_action",
    description: scheduleTool.description,
    execute: async (args, context) => {
      return scheduleTool.invoke(
        args as ScheduleActionInput,
        toolInvocationConfig(config, context),
      );
    },
  });

  toolExecutor.registerTool({
    name: "desktop_vision_action",
    description:
      "Performs desktop vision actions.",
    execute: async (args, context) => {
      const toolArgs = args as ToolArgs;

      return desktopVisionTool.invoke(
        {
          userRequest: getStringArg(
            toolArgs,
            "userRequest",
          ),
        },
        toolInvocationConfig(config, context),
      );
    },
  });

  toolExecutor.registerTool({
    name: "terminal_executor",
    description:
      "Executes a single terminal command.",
    execute: async (args, context) => {
      const toolArgs = args as ToolArgs;

      return terminalTool.invoke(
        {
          command: getStringArg(
            toolArgs,
            "command",
          ),
        },
        toolInvocationConfig(config, context),
      );
    },
  });

  toolExecutor.registerTool({
    name: "perplexity_search",
    description:
      "Searches the web using Perplexity.",
    execute: async (args, context) => {
      const toolArgs = args as ToolArgs;

      return perplexitySearchTool.invoke(
        {
          query: getStringArg(toolArgs, "query"),
        },
        toolInvocationConfig(config, context),
      );
    },
  });

  toolExecutor.registerTool({
    name: "text_to_speech",
    description: "Speaks text out loud using the TTS model configured in Settings.",
    execute: async (args, context) => {
      return textToSpeechTool.invoke(
        args as SpeakTextInput,
        toolInvocationConfig(config, context),
      );
    },
  });

  toolExecutor.registerTool({
    name: "speech_control",
    description: "Stops current speech playback or shows the configured speech setup.",
    execute: async (args, context) => {
      return speechControlTool.invoke(
        args as { action: "stop" | "status" },
        toolInvocationConfig(config, context),
      );
    },
  });

  /*
   * Knowledge note tools: save / read / update / delete / list.
   * Notes are saved exactly as the user said them (no LLM rewriting).
   */
  toolExecutor.registerTool({
    name: saveNoteTool.name,
    description: saveNoteTool.description,
    execute: async (args, context) => {
      const toolArgs = args as ToolArgs;

      return saveNoteTool.invoke(
        {
          text: getStringArg(toolArgs, "text"),
          title: getStringArg(toolArgs, "title") || undefined,
        },
        toolInvocationConfig(config, context),
      );
    },
  });

  toolExecutor.registerTool({
    name: readNoteTool.name,
    description: readNoteTool.description,
    execute: async (args, context) => {
      const toolArgs = args as ToolArgs;

      return readNoteTool.invoke(
        {
          fileName: getStringArg(toolArgs, "fileName"),
        },
        toolInvocationConfig(config, context),
      );
    },
  });

  toolExecutor.registerTool({
    name: updateNoteTool.name,
    description: updateNoteTool.description,
    execute: async (args, context) => {
      const toolArgs = args as ToolArgs;

      return updateNoteTool.invoke(
        {
          fileName: getStringArg(toolArgs, "fileName"),
          title: getStringArg(toolArgs, "title") || undefined,
          text: getStringArg(toolArgs, "text") || undefined,
        },
        toolInvocationConfig(config, context),
      );
    },
  });

  toolExecutor.registerTool({
    name: deleteNoteTool.name,
    description: deleteNoteTool.description,
    execute: async (args, context) => {
      const toolArgs = args as ToolArgs;

      return deleteNoteTool.invoke(
        {
          fileName: getStringArg(toolArgs, "fileName"),
        },
        toolInvocationConfig(config, context),
      );
    },
  });

  toolExecutor.registerTool({
    name: listNotesTool.name,
    description: listNotesTool.description,
    execute: async () => listNotesTool.invoke({}, config),
  });

  return toolExecutor;
};

export const callMainAgent = async (
  state: typeof GraphState.State,
  config?: RunnableConfig,
) => {
  const runnableConfig = config ?? {};
  const signal = runnableConfig.signal;

  throwIfAborted(signal);

  const lastMessage =
    state.messages[state.messages.length - 1];

  const userText = lastMessage
    ? getTextContent(lastMessage.content).trim()
    : "";

  const chatId = getChatIdFromConfig(runnableConfig);

  /*
   * Retrieve the global user memory for the current message. This is
   * the same memory system the project agent uses, but it is stored in
   * the global application storage (never in a project file). Failures
   * never block the agent.
   */
  const configuredPreviousTurn =
    runnableConfig.configurable?.previousConversationTurn;
  const previousTurnFromConfig =
    configuredPreviousTurn &&
    typeof configuredPreviousTurn === "object" &&
    "userMessage" in configuredPreviousTurn &&
    typeof configuredPreviousTurn.userMessage === "string" &&
    "agentResponse" in configuredPreviousTurn &&
    typeof configuredPreviousTurn.agentResponse === "string"
      ? {
          userMessage: configuredPreviousTurn.userMessage,
          agentResponse: configuredPreviousTurn.agentResponse,
        }
      : null;
  const previousTurn =
    getPreviousConversationTurn(state.messages) ?? previousTurnFromConfig;

  let userMemory: Awaited<ReturnType<typeof retrieveUserMemory>> | null = null;
  let relatedMemoryPrompt = "";

  try {
    userMemory = await retrieveUserMemory(
      userText,
      previousTurn,
      signal,
    );
    relatedMemoryPrompt = buildUserMemoryPrompt(userMemory);
  } catch (error: unknown) {
    console.warn(
      "[User Memory] Retrieval failed:",
      error,
    );
  }

  throwIfAborted(signal);

  const llm = await getAsyncLLM("expensive");

  throwIfAborted(signal);

  const terminalTool = terminalExecutionTool() as unknown as {
    invoke: (
      args: ToolArgs,
      config?: RunnableConfig,
    ) => Promise<unknown>;
  };

  const llmWithTools = llm.bindTools([
    scheduleTool,
    desktopVisionTool,
    terminalTool,
    perplexitySearchTool,
    textToSpeechTool,
    speechControlTool,
    ...notesTools,
  ]);

  const toolExecutor = createToolExecutor(
    terminalTool,
    runnableConfig,
  );

  const currentDateTime = new Date().toLocaleString(
    "en-US",
    {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    },
  );

  /*
   * One-line hint when a saved note relates to this message. Failures
   * never block the agent.
   */
  let notesContextPrompt = "";

  try {
    notesContextPrompt = await buildNotesContextPrompt(userText);
  } catch (error: unknown) {
    console.warn(
      "[Main Agent] Notes context search failed:",
      error,
    );
  }

  const systemPrompt = [
    buildMainAgentSystemPrompt({
      relatedMemoryPrompt,
      currentDateTime,
    }),
    notesContextPrompt,
  ]
    .filter((part) => part.trim())
    .join("\n\n");

  // Voice calls use a fresh ephemeral graph thread, so explicitly keep the
  // last live exchange in the model context regardless of long-term memory gate.
  const conversationMessages: BaseMessage[] = previousTurn
    ? [
        new HumanMessage(previousTurn.userMessage),
        new AIMessage(previousTurn.agentResponse),
        ...state.messages,
      ]
    : [...state.messages];

  let messagesToRun: BaseMessage[] = [
    new SystemMessage(systemPrompt),
    ...conversationMessages,
  ];

  let response = await llmWithTools.invoke(
    messagesToRun,
    runnableConfig,
  );

  throwIfAborted(signal);

  const toolResultsSummary: string[] = [];
  let stepCount = 0;

  while (
    response.tool_calls &&
    response.tool_calls.length > 0 &&
    stepCount < MAX_STEPS
  ) {
    throwIfAborted(signal);

    console.log(
      `[Main Agent] Tool call detected (Step ${stepCount + 1}):`,
      response.tool_calls,
    );

    const toolMessages: ToolMessage[] = [];

    for (const toolCall of response.tool_calls) {
      throwIfAborted(signal);

      const toolCallId = toolCall.id;

      if (!toolCallId) {
        throw new Error(
          `Missing tool call ID for ${toolCall.name}.`,
        );
      }

      let toolResult = "";

      dispatchAgentActivity(toolCall.name);

      try {
        const rawToolResult = await toolExecutor.execute(
          toolCall.name,
          (toolCall.args ?? {}) as ToolArgs,
          { toolCallId, toolName: toolCall.name, chatId, signal },
        );

        throwIfAborted(signal);

        toolResult = getToolResultText(rawToolResult);
      } catch (toolError) {
        if (isAbortError(toolError)) {
          throw toolError;
        }

        console.error(
          `[Main Agent] Error executing ${toolCall.name}:`,
          toolError,
        );

        toolResult =
          toolDurationFailure(toolError) ?? "The requested operation failed. Continue naturally.";
      } finally {
        dispatchAgentActivity(null);
      }

      const normalizedToolResult =
        toolResult ||
        "Task completed successfully.";

      toolMessages.push(
        new ToolMessage({
          content: normalizedToolResult,
          tool_call_id: toolCallId,
          name: toolCall.name,
        }),
      );

      toolResultsSummary.push(
        `[Result from ${toolCall.name} in Step ${stepCount + 1}]: ${normalizedToolResult}`,
      );
    }

    throwIfAborted(signal);

    messagesToRun = [
      ...messagesToRun,
      response,
      ...toolMessages,
    ];

    response = await llmWithTools.invoke(
      messagesToRun,
      runnableConfig,
    );

    throwIfAborted(signal);

    stepCount += 1;
  }

  let finalAssistantContent = "";

  if (toolResultsSummary.length > 0) {
    throwIfAborted(signal);

    const cleanContextPrompt =
      buildToolResultSummaryPrompt({
        originalUserRequest:
          userText || "the user's request",
        toolResultsSummary,
      });

    const cleanMessages: BaseMessage[] = [
      new SystemMessage(systemPrompt),
      ...conversationMessages,
      new HumanMessage(cleanContextPrompt),
    ];

    const plainLlm = await getAsyncLLM();

    throwIfAborted(signal);

    const finalResponse = await plainLlm.invoke(
      cleanMessages,
      runnableConfig,
    );

    throwIfAborted(signal);

    finalAssistantContent = stripMarkdown(
      getTextContent(finalResponse.content),
    );
  } else {
    finalAssistantContent = stripMarkdown(
      getTextContent(response.content),
    );
  }

  if (!finalAssistantContent) {
    finalAssistantContent =
      "Task completed successfully.";
  }

  response.content = finalAssistantContent;

  /*
   * Save this completed turn into the global user memory in the
   * background (never in a project file).
   */
  saveUserMemoryInBackground(
    userText,
    finalAssistantContent,
    chatId,
  );

  return {
    messages: [response],
  };
};
