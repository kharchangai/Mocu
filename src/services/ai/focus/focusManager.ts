import { desktopNotificationTool } from "../../desktop-notifications";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { prepareAgentGraphTurn } from "../../../graphStructure/agentTurn";
import type { RunnableConfig } from "@langchain/core/runnables";
import { getAsyncLLM, getMainAgentLlm, getSelectedChatModel } from "../llm";
import { terminalExecutionTool } from "../tools/terminal_execution_tool";
import { perplexitySearchTool } from "../tools/perplexity_search_tool";
import { summarizeTextTool } from "../tools/summarize-text-tool";
import { scheduleTool } from "../../../schedule/schedule-tool";
import { createAgentTool } from "../tools/create_agent_tool";
import { agentManagementTools } from "../tools/agent-management-tools";
import { readFileTool, writeFileTool, editFileTool, findFileTool } from "../tools/filesystem";
import { docTools } from "../tools/docs_tools";
import { notesTools } from "../tools/notes_tools";
import { loadExtensionAgentTools } from "../../../extensions/services/extension-agent-tools";
import { loadMcpAgentTools } from "../../../mcp/tool-adapter";
import { loadAgentTools } from "../../../chat/agent/agent-tools";

import { FocusExecutor } from "./FocusExecutor";
import { FocusStore } from "./focusStore";
export { parseFocusStartGoal } from "./focusCommand";
import type { FocusLogEntry, FocusMemory, FocusState, FocusToolLike, FocusTurnResult } from "./types";
import {
  createFindSpecialistProjectMemoryTool,
  createReadSpecialistSectionHistoryTool,
} from "../agent/specialist-memory-tools";
import { askUserTool } from "../tools/ask-user-tool";
const store = new FocusStore();
const executor = new FocusExecutor(store, {
  buildTurnLlm: (selectedModel, reasoningEffort) =>
    getMainAgentLlm(selectedModel ?? "", { reasoningEffort }, "expensive"),
  buildSummaryLlm: () => getAsyncLLM("cheap", { temperature: 0 }),
});

function references(config: RunnableConfig | undefined, key: string): string[] {
  const value = config?.configurable?.[key];
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0) : [];
}

function getChatIdFromConfig(config: RunnableConfig | undefined): string {
  const value = config?.configurable?.chatId;
  return typeof value === "string" && value.trim() ? value.trim() : "default";
}

/** Task tools for Focus, plus specialist memory tools. */
async function buildTaskTools(config: RunnableConfig, projectPath?: string): Promise<FocusToolLike[]> {
  const tools: FocusToolLike[] = [
    terminalExecutionTool(projectPath ? { projectPath } : {}) as FocusToolLike,
    perplexitySearchTool as FocusToolLike,
    summarizeTextTool as FocusToolLike,
    scheduleTool as FocusToolLike,
    desktopNotificationTool as FocusToolLike,
    createAgentTool as FocusToolLike,
    ...(agentManagementTools as unknown as FocusToolLike[]),
    readFileTool as FocusToolLike,
    writeFileTool as FocusToolLike,
    editFileTool as FocusToolLike,
    findFileTool as FocusToolLike,
    ...(docTools as unknown as FocusToolLike[]),
    ...(notesTools as unknown as FocusToolLike[]),
    createFindSpecialistProjectMemoryTool(projectPath || "") as unknown as FocusToolLike,
    createReadSpecialistSectionHistoryTool(getChatIdFromConfig(config)) as unknown as FocusToolLike,
    askUserTool as unknown as FocusToolLike,
  ];
  const extensionIds = references(config, "selectedExtensions");
  try {
    const extensions = await loadExtensionAgentTools(extensionIds);
    tools.push(...extensions.tools as FocusToolLike[]);
  } catch (error) {
    console.warn("[Focus] Could not load selected extension tools:", error);
  }
  const serverIds = references(config, "selectedMcpServers");
  try {
    const mcp = await loadMcpAgentTools(serverIds.map((serverId) => ({ serverId })));
    tools.push(...mcp.tools as FocusToolLike[]);
  } catch (error) {
    console.warn("[Focus] Could not load selected MCP tools:", error);
  }
  const agentNames = references(config, "selectedAgent");
  try {
    const agents = await loadAgentTools(agentNames, projectPath || "", config);
    tools.push(...agents.tools as FocusToolLike[]);
  } catch (error) {
    console.warn("[Focus] Could not load selected agent tools:", error);
  }
  return tools;
}

export async function hasActiveFocusSession(chatId: string): Promise<boolean> {
  const id = await store.getChatFocus(chatId);
  if (!id) return false;
  try {
    const state = await store.load(id);
    return state.chatId === chatId && state.status === "active";
  } catch {
    await store.setChatFocus(chatId, null);
    return false;
  }
}

export async function getActiveFocusSession(chatId: string): Promise<FocusState | null> {
  if (!(await hasActiveFocusSession(chatId))) return null;
  const id = await store.getChatFocus(chatId);
  return id ? store.load(id) : null;
}

export async function startFocusSession(input: {
  chatId: string;
  goal?: string;
  title?: string;
  selectedModel?: string;
  projectPath?: string;
}): Promise<FocusState> {
  if (await hasActiveFocusSession(input.chatId)) throw new Error("Focus is already active in this chat.");
  return executor.start(input);
}

export async function cancelFocusSession(chatId: string): Promise<void> {
  await executor.cancel(chatId);
}

/** Reactivates a saved Focus session so the user can continue its goal. */
export async function resumeFocusSession(chatId: string, focusId?: string): Promise<void> {
  if (await hasActiveFocusSession(chatId)) {
    throw new Error("A Focus session is already active in this chat.");
  }

  const ids = focusId ? [focusId] : await store.getChatSessionIds(chatId);
  const candidates = await Promise.all(ids.map(async (id) => {
    try { return await store.load(id); } catch { return null; }
  }));
  const state = candidates
    .filter((candidate): candidate is FocusState => candidate !== null && candidate.chatId === chatId)
    .sort((first, second) => second.createdAt.localeCompare(first.createdAt))[0];

  if (!state) throw new Error("There is no saved Focus session to resume.");

  const previousStatus = state.status;
  state.status = "active";
  await store.save(state);
  await store.append(state.id, state.currentSectionNumber, "transition", {
    action: "focus_resumed",
    previousStatus,
  });
  await store.setChatFocus(chatId, state.id);
}

export async function handleFocusMessage(
  chatId: string,
  message: string,
  config: RunnableConfig,
  options: { projectPath?: string; sourceMessage?: BaseMessage } = {},
): Promise<FocusTurnResult> {
  const id = await store.getChatFocus(chatId);
  if (!id) throw new Error("There is no active Focus session in this chat.");
  const state = await store.load(id);
  if (state.chatId !== chatId || state.status !== "active") {
    await store.setChatFocus(chatId, null);
    throw new Error("The Focus session is no longer active.");
  }
  const configurable = config.configurable;
  const hasExplicitModel = configurable !== undefined && Object.prototype.hasOwnProperty.call(configurable, "selectedModel");
  const selectedModel = hasExplicitModel ? getSelectedChatModel(config) : state.selectedModel ?? "";
  const projectPath = state.projectPath || options.projectPath?.trim() || "";
  const tools = await buildTaskTools(config, projectPath || undefined);
  const graphTurn = await prepareAgentGraphTurn({
    agentKind: "focus",
    chatId,
    projectPath,
    userMessage: message,
    sourceMessage: options.sourceMessage,
  });
  const graphTools = [graphTurn.digestTool, graphTurn.toolLogTool] as unknown as FocusToolLike[];
  for (const graphTool of graphTools) {
    if (graphTool && !tools.some((item) => item.name === graphTool.name)) {
      tools.push(graphTool);
    }
  }
  return executor.send(id, message, {
    config: config as unknown as Record<string, unknown>,
    tools,
    selectedModel: selectedModel || undefined,
    graphTurn,
    sourceMessage: options.sourceMessage,
  });
}
export async function startFocusFromRequest(input: {
  chatId: string;
  userMessage: string;
  goal: string;
  config: RunnableConfig;
  projectPath?: string;
  sourceMessage?: BaseMessage;
}): Promise<BaseMessage> {
  const selectedModel = getSelectedChatModel(input.config);
  await startFocusSession({
    chatId: input.chatId,
    goal: input.goal,
    selectedModel,
    projectPath: input.projectPath,
  });
  const result = await handleFocusMessage(input.chatId, input.userMessage, input.config, {
    projectPath: input.projectPath,
    sourceMessage: input.sourceMessage,
  });
  return new AIMessage({ content: result.reply, additional_kwargs: { mocuFocus: true } });
}

/** Starts a titled Focus session and waits for the user's next message. */
export async function startFocusSessionFromCommand(input: {
  chatId: string;
  title: string;
  config: RunnableConfig;
  projectPath?: string;
}): Promise<BaseMessage> {
  const title = input.title.trim();
  if (!title) throw new Error("A title is required to start Focus.");
  const selectedModel = getSelectedChatModel(input.config);
  await startFocusSession({
    chatId: input.chatId,
    title,
    selectedModel,
    projectPath: input.projectPath,
  });
  return new AIMessage({
    content: `Focus session “${title}” started. Send your next message with the task you want to work on.`,
    additional_kwargs: { mocuFocus: true },
  });
}

export async function runFocusTurn(
  chatId: string,
  userMessage: string,
  config: RunnableConfig,
  options: { projectPath?: string; sourceMessage?: BaseMessage } = {},
): Promise<BaseMessage> {
  const result = await handleFocusMessage(chatId, userMessage, config, options);
  return new AIMessage({ content: result.reply, additional_kwargs: { mocuFocus: true } });
}

export interface FocusChatTurn {
  focusId: string;
  sectionNumber: number;
  time: string;
  message: string;
}

export interface FocusOverview {
  id: string;
  /** Display label for the session; falls back to the goal for older sessions. */
  title: string;
  goal: string;
  status: FocusState["status"];
  currentSectionNumber: number;
  createdAt: string;
  sections: Array<{ sectionNumber: number; memory: FocusMemory | null; isCurrent: boolean }>;
}

function toFocusOverview(state: FocusState): FocusOverview {
  const lastSection = Math.max(state.currentSectionNumber, ...Object.keys(state.memories).map(Number), 1);
  return {
    id: state.id,
    title: state.title?.trim() || state.goal,
    goal: state.goal,
    status: state.status,
    currentSectionNumber: state.currentSectionNumber,
    createdAt: state.createdAt,
    sections: Array.from({ length: lastSection }, (_, index) => {
      const sectionNumber = index + 1;
      return { sectionNumber, memory: state.memories[String(sectionNumber)] ?? null, isCurrent: state.status === "active" && sectionNumber === state.currentSectionNumber };
    }),
  };
}

/** All saved Focus sessions for a chat, newest first. */
export async function getFocusOverviews(chatId: string): Promise<FocusOverview[]> {
  const candidates = await Promise.all((await store.getChatSessionIds(chatId)).map(async (id) => {
    try { return await store.load(id); } catch { return null; }
  }));
  return candidates
    .filter((item): item is FocusState => item !== null && item.chatId === chatId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(toFocusOverview);
}

export async function getFocusOverview(chatId: string): Promise<FocusOverview | null> {
  const active = await getActiveFocusSession(chatId);
  if (active) return toFocusOverview(active);
  return (await getFocusOverviews(chatId))[0] ?? null;
}

export async function getFocusSectionHistory(chatId: string, focusId: string, sectionNumber: number): Promise<FocusLogEntry[]> {
  if (!(await store.getChatSessionIds(chatId)).includes(focusId)) return [];
  const state = await store.load(focusId);
  if (state.chatId !== chatId || sectionNumber < 1 || sectionNumber > state.currentSectionNumber) return [];
  return store.readSectionHistory(focusId, sectionNumber);
}

export async function getFocusHistoryEntry(
  chatId: string,
  focusId: string,
  sectionNumber: number,
  entryId: string,
  offset = 0,
  length = 6000,
): Promise<{ text: string; nextOffset: number | null }> {
  const entries = await getFocusSectionHistory(chatId, focusId, sectionNumber);
  const entry = entries.find((item) => item.id === entryId);
  if (!entry) return { text: "", nextOffset: null };

  const text = JSON.stringify(entry.data, null, 2) ?? "null";
  const start = Math.max(0, offset);
  const size = Math.min(Math.max(length, 1), 20000);
  return {
    text: text.slice(start, start + size),
    nextOffset: start + size < text.length ? start + size : null,
  };
}

/** User turns from saved Focus sessions, used to annotate their chat messages. */
export async function getFocusChatTurns(chatId: string): Promise<FocusChatTurn[]> {
  const ids = await store.getChatSessionIds(chatId);
  const turns: FocusChatTurn[] = [];

  for (const focusId of ids) {
    let state: FocusState;
    try {
      state = await store.load(focusId);
    } catch {
      continue;
    }
    if (state.chatId !== chatId) continue;

    for (let sectionNumber = 1; sectionNumber <= state.currentSectionNumber; sectionNumber += 1) {
      const entries = await store.readSectionHistory(focusId, sectionNumber);
      for (const entry of entries) {
        if (entry.kind !== "user" || !entry.data || typeof entry.data !== "object") continue;
        const message = (entry.data as { message?: unknown }).message;
        if (typeof message !== "string" || !message.trim()) continue;
        turns.push({ focusId, sectionNumber, time: entry.time, message });
      }
    }
  }

  return turns.sort((first, second) => first.time.localeCompare(second.time));
}

export async function getFocusHistoryPage(chatId: string, sectionNumber: number, offset = 0, limit = 20) {
  const id = await store.getChatFocus(chatId);
  if (!id) {
    const ids = await store.getChatSessionIds(chatId);
    const latest = await Promise.all(ids.map(async (sessionId) => {
      try { return await store.load(sessionId); } catch { return null; }
    }));
    const state = latest.filter((item): item is FocusState => item !== null && item.chatId === chatId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (!state) return { entries: [], nextOffset: null };
    return store.readHistory(state.id, sectionNumber, offset, limit);
  }
  return store.readHistory(id, sectionNumber, offset, limit);
}
