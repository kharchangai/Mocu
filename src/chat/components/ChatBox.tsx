import { serverChatContext } from '../../runtime/sync/chat-context';
import { confirm } from '@tauri-apps/plugin-dialog';
import { usePendingRemote } from '../../runtime/desktop/remote-outbox';
import type { ChatResources } from '../../runtime/desktop/dispatch';
import { pairedConnection, enqueueRemote, deliveryFailure, receivedRemote, remoteChatRoutes, syncRemote } from '../../runtime/desktop/remote-sync';
import { cancelServerRun,useServerStatus,refreshServerStatus } from '../../runtime/desktop/server-status';
import {isActiveServerRun} from '../../runtime/contracts/server-status';

import { visualFollowupContext } from "../services/visualFollowupContext";
import { useProjectTasks } from './ProjectTasks';
import { chatSystems, systemSelection } from './chatSystems';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import {
  ChatMessageList,
  ChatMessageListHeader,
  ChatMessageListFooter,
} from './ChatMessageList';
import { ActivityPanel, ConversationTrace, isDelegate } from "./ProjectActivity";
import { Users } from 'lucide-react';

import {
  AIMessage,
  BaseMessage,
  HumanMessage,
  ToolMessage,
  mapChatMessagesToStoredMessages,
  mapStoredMessagesToChatMessages,
} from '@langchain/core/messages';
import { ChatInput } from './ChatInput';
import { ServerChatActivity, ServerChatReplyLabel, type ServerChatProgress } from './ServerChatActivity';
import type { EnsureChatResult } from '../hooks/useChatHistory';
import { notifyChatRun } from '../services/chatRunNotices';
import {
  getPendingAskUserQuestion,
  resolveAskUserAnswer,
  subscribeToAskUserQuestions,
} from '../../services/ai/tools/ask-user-tool';
import { resolveFileMentions, type SelectedFileReference } from './fileMentionReferences';
import { buildHumanMessageWithImages } from '../../services/ai/agent/image-content';
import { UserMessage } from './UserMessage';
import { ChatStatusBubble } from './ChatStatusBubble';
import { AssistantMessage } from './AssistantMessage';
import { MemorySaveIndicator } from './MemorySaveIndicator';

import {
  respondToExtensionInteraction,
  useExtensionInteraction,
} from '../../extensions/services/extension-interaction-store';

import { callChatAgent } from '../../services/ai/chat-agent';
import {
  callProjectAgent,
  PROJECT_AGENT_PARTIAL_PROGRESS_MARKER,
  ProjectAgentModelError,
} from '../../services/ai/project-agent';
import { isAbortError } from '../../services/aiService';

import {
  beginGuardedRun,
  endGuardedRun,
} from '../../services/devReloadGuard';

import {
  beginChatRun,
  endChatRun,
  abortChatRun,
  isChatRunActive,
  useIsChatRunActive,
} from '../services/chatRuns';

import {
  CHAT_ID_CONFIG_KEY,
  type AgentToolActivity,
} from '../services/toolActivity';

import {
  finishToolActivities,
  getLiveAgentAnswer,
  getPendingToolActivities,
  useToolActivity,
} from '../hooks/useToolActivity';

import {
  buildCancelledRunMessage,
  parseCancelledRunMessage,
  type CancelledRunData,
} from '../services/cancelledRun';
import { CancelledRunCard } from './CancelledRunCard';
import { routeMessageAfterCancelledRun } from '../services/cancelledRunRouting';
import {
  clearProjectAgentRunSnapshot,
  getProjectAgentRunSnapshot,
  type ProjectAgentResumeSnapshot,
} from '../../services/ai/projectAgentResume';
import { useMemorySaveStatus } from '../hooks/useMemorySaveStatus';
import { useMentionResources } from './useMentionResources';
import type { MentionResourceNames } from './SlashMentionText';
import {
  migrateNewChatResourceSelection,
  NEW_CHAT_RESOURCE_KEY,
  useChatResourceSelection,
} from '../services/chatResourceToggles';

import {
  loadShortTermMemory,
  saveShortTermMemory,
} from '../services/shortTermMemory';

import type { ChatMessage } from '../types/chat';
import { getGeneratedImages, subscribeGeneratedImages, takeGeneratedImages } from '../services/generatedImages';
import { getGeneratedVideos, subscribeGeneratedVideos, takeGeneratedVideos } from '../services/generatedVideos';
import { getGeneratedAudio, subscribeGeneratedAudio, takeGeneratedAudio } from '../services/generatedAudio';
import { ImageGenerationProgress } from './ImageGenerationProgress';
import { VideoGenerationProgress } from './VideoGenerationProgress';

import type { SelectedSkill } from './skillTypes';
import type { SelectedExtension } from './extensionTypes';
import type { SelectedAgent } from './agentTypes';
import type { SelectedMcpServer } from './mcpTypes';
import { isReasoningEffort, type GatewayReasoningEffort } from '../../services/ai/model-catalog';

import { attachDesktopComposer } from '../../automation/desktop-workspace';
import { readFile, stat } from '@tauri-apps/plugin-fs';
import { imageFileFromBytes, prepareImageAttachments } from '../services/imageAttachments';
import './ChatBox.css';
import './Conversation.css';

/*
 * Per-message wrapper around UserMessage. The memoized UserMessage
 * needs stable props; creating the edit callback inline (per render)
 * would break memoization, so the callback is built here with
 * useCallback and the message row only re-renders when its own content
 * changes.
 */
const EditableUserMessage = memo(function EditableUserMessage({
  message,
  resourceNames,
  onEdit,
  canRerun,
  rerunDisabled,
  currentModel,
  currentReasoningEffort,
  onRerun,
}: {
  message: ChatMessage;
  resourceNames: MentionResourceNames;
  onEdit: (message: ChatMessage) => void;
  canRerun: boolean;
  rerunDisabled: boolean;
  currentModel: string | null;
  currentReasoningEffort: GatewayReasoningEffort | null;
  onRerun: (
    message: ChatMessage,
    model: string | null,
    reasoningEffort: GatewayReasoningEffort | null,
  ) => void;
}) {
  const handleEdit = useCallback(
    () => onEdit(message),
    [onEdit, message],
  );
  const handleRerun = useCallback(
    (model: string | null, reasoningEffort: GatewayReasoningEffort | null) =>
      onRerun(message, model, reasoningEffort),
    [message, onRerun],
  );

  return (
    <UserMessage
      content={message.content}
      attachments={message.attachments}
      resourceNames={resourceNames}
      onEdit={handleEdit}
      canRerun={canRerun}
      rerunDisabled={rerunDisabled}
      currentModel={currentModel}
      currentReasoningEffort={currentReasoningEffort}
      onRerun={handleRerun}
    />
  );
});

const MESSAGE_WINDOW_SIZE = 80;
const MESSAGE_PAGE_SIZE = 50;
const VIRTUOSO_INDEX_BASE = 1_000_000;





/*
 * The folder payload ChatInput attaches to a send. ChatBox uses it to
 * create the first chat with the folder selected by the user.
 */
type SendOptions = {
  projectPath?: string | null;
  selectedSkills?: SelectedSkill[];
  selectedExtensions?: SelectedExtension[];
  selectedMcpServers?: SelectedMcpServer[];
  selectedBuildSystems?: string[];
  selectedAgent?: SelectedAgent | null;
  selectedAgentNames?: string[];
  selectedModel?: string | null;
  selectedReasoningEffort?: GatewayReasoningEffort | null;
  fileReferences?: SelectedFileReference[];
  imageAttachments?: ChatMessage['attachments'];
  /** Internal: resume the most recent cancelled Project Agent execution. */
  resumeCancelledRun?: boolean;
};

type ProjectAgentFailureDetails = {
  summary: string;
  progress: string;
};

function getProjectAgentFailureDetails(
  content: string,
): ProjectAgentFailureDetails | undefined {
  // The progress marker may appear in a normal answer. It denotes a failure
  // only when paired with the failure envelope emitted by ProjectAgentModelError.
  const failureHeader = /^The model request failed after \d+ attempts?\.\r?\nModel error: /;
  if (!failureHeader.test(content)) {
    return undefined;
  }

  const markerIndex = content.indexOf(
    PROJECT_AGENT_PARTIAL_PROGRESS_MARKER,
  );

  if (markerIndex < 0) {
    return undefined;
  }

  return {
    summary: content.slice(0, markerIndex).trim(),
    progress: content
      .slice(markerIndex + PROJECT_AGENT_PARTIAL_PROGRESS_MARKER.length)
      .trim(),
  };
}

type ChatBoxProps = {
  chatId: string | null;
  initialDraft?: string;
  onInitialDraftUsed?: () => void;
  messages: ChatMessage[];
  agentName?: string;
  projectPath?: string;
  projectChat?: boolean;
  projectDescription?: string;
  onOpenServer: ()=>void;

  onEnsureChat: (
    firstMessage: string,
    projectPath: string,
    initialHistory?: ChatMessage[],
    attachments?: ChatMessage['attachments'],
    originChatId?: string | null,
  ) => Promise<EnsureChatResult>;

  onAppendMessage: (
    chatId: string,
    role: 'user' | 'assistant',
    content: string,
    attachments?: ChatMessage['attachments'],
    generatedImages?: ChatMessage['generatedImages'],
    generatedAudio?: ChatMessage['generatedAudio'],
    generatedVideos?: ChatMessage['generatedVideos'],
    postResponseWarnings?: ChatMessage['postResponseWarnings'],
    visuals?: ChatMessage['visuals'],
    messageId?: string,
  ) => ChatMessage;
  onUpdateMessageToolActivities: (
    chatId: string,
    messageId: string,
    activities: ChatMessage['toolActivities'],
  ) => void;
  onUpdateMessagePostResponseWarnings: (
    chatId: string,
    messageId: string,
    warnings: string[],
  ) => void;
  onReplaceMessage: (
    chatId: string,
    messageId: string,
    content: string,
    visuals?: ChatMessage['visuals'],
  ) => void;
};

function convertToLangChainMessages(
  messages: ChatMessage[],
): BaseMessage[] {
  return messages.map((message) => {
    const fields = {
      content: message.content,
      additional_kwargs: { createdAt: message.createdAt },
    };
    return message.role === 'user'
      ? new HumanMessage(fields)
      : new AIMessage(fields);
  });
}

export function ChatBox({
  chatId,
  initialDraft = '',
  onInitialDraftUsed,
  messages,
  agentName = 'Mocu',
  projectPath = '',
  projectChat = false,
  projectDescription = '',
  onOpenServer,
  onEnsureChat,
  onAppendMessage,
  onReplaceMessage,
  onUpdateMessageToolActivities,
  onUpdateMessagePostResponseWarnings,
}: ChatBoxProps) {
  const isProjectChat = projectChat || projectPath.trim().length > 0;

  /*
   * True only while a send is creating/resuming its conversation (before
   * a chat id exists that the run store can track). Once the run starts,
   * the busy flag comes from the per-chat run store instead.
   */
  const [isPreparingChat, setIsPreparingChat] = useState(false);

  const askUserQuestion = useSyncExternalStore(subscribeToAskUserQuestions, () => getPendingAskUserQuestion(chatId));

  const [draftMessage, setDraftMessage] = useState(initialDraft);
  useEffect(() => {
    if (initialDraft) onInitialDraftUsed?.();
  }, [initialDraft, onInitialDraftUsed]);
  const [rerunModelByMessageId, setRerunModelByMessageId] = useState<
    Record<string, { model: string | null; reasoningEffort: GatewayReasoningEffort | null }>
  >({});
  /*
   * Busy state of THIS chat. The run store lives outside React, so a
   * running request keeps going when the user navigates to another page
   * or switches chats, and this flag picks the state back up when the
   * view returns.
   */
  const isChatBusy = useIsChatRunActive(chatId);

  const isLoading = isChatBusy || isPreparingChat;
  const extensionInteraction = useExtensionInteraction(chatId);
  const chatResourceSelection = useChatResourceSelection(
    chatId ?? NEW_CHAT_RESOURCE_KEY,
  );

  const handleAskUserAnswer = useCallback(
    (toolCallId: string, answer: string): void => {
      resolveAskUserAnswer(toolCallId, answer, chatId ?? undefined);
    },
    [chatId],
  );

  const handleExtensionAction = async (actionId: string): Promise<void> => {
    if (!chatId) {
      return;
    }
    await respondToExtensionInteraction(chatId, { actionId });
  };

  const handleExtensionText = async (text: string): Promise<void> => {
    if (!chatId) {
      throw new Error('The active chat is not available.');
    }
    await respondToExtensionInteraction(chatId, {
      actionId: '__input__',
      input: text,
    });
    onAppendMessage(chatId, 'user', text);
  };

  /*
   * Per-turn tool activity store, scoped to THIS chat: accumulates the
   * tool boxes of this chat's running request and attaches them to the
   * assistant message that answers it, so they stay visible above each
   * response. Parallel conversations never share activities.
   */
  const toolActivity = useToolActivity(chatId);
  const [activityView, setActivityView] = useState<{ chatId: string | null; message?: string; run?: string; closed?: boolean }>();
  const view = activityView?.chatId === chatId ? activityView : undefined;
  const generatedImages = useSyncExternalStore(
    subscribeGeneratedImages,
    () => getGeneratedImages(chatId),
    () => [],
  );
  const generatedAudio = useSyncExternalStore(
    subscribeGeneratedAudio,
    () => getGeneratedAudio(chatId),
    () => [],
  );
  const generatedVideos = useSyncExternalStore(
    subscribeGeneratedVideos,
    () => getGeneratedVideos(chatId),
    () => [],
  );
  /*
   * Names of every available skill, extension, and agent, so sent user
   * messages highlight exactly the selected resource names.
   */
  const mentionResourceNames = useMentionResources();

  /*
   * Background project-memory save status of THIS chat. The status is
   * scoped to the chat id, so a save running in another conversation
   * never shows its mind icon here.
   */
  const memorySaveStatus =
    useMemorySaveStatus(chatId);

  /*
   * Messages loaded from the selected project's persisted memory.
   */
  const [
    projectMemoryMessages,
    setProjectMemoryMessages,
  ] = useState<ChatMessage[]>([]);

  const virtuosoRef = useRef<VirtuosoHandle | null>(null);
  const [historyWindow, setHistoryWindow] = useState({
    viewKey: `${chatId ?? 'new'}:all`,
    start: Math.max(0, messages.length - MESSAGE_WINDOW_SIZE),
    end: messages.length,
  });
  const historyLengthRef = useRef({
    viewKey: `${chatId ?? 'new'}:all`,
    length: messages.length,
  });

  /*
   * NOTE: the running request no longer lives in this component. Abort
   * controllers and loading state are owned by the per-chat run store
   * (chatRuns.ts). Navigating to another page unmounts ChatBox, but that
   * must never abort the agent — the run simply continues and the view
   * re-attaches when the user comes back. The stop button aborts only
   * the run of the chat it is displayed for.
   */

  const messagesRef = useRef<BaseMessage[]>(
    convertToLangChainMessages(messages),
  );

  /*
   * LangChain representation of the selected project's memory.
   */
  const projectMemoryRef =
    useRef<BaseMessage[]>([]);

  /*
   * Visible representation of the selected project's memory.
   */
  const projectMemoryMessagesRef =
    useRef<ChatMessage[]>([]);

  /*
   * Tracks which project folder has already been loaded.
   */
  const projectMemoryLoadStateRef =
    useRef<string>('');

  /*
   * Loads the persisted memory for a project folder.
   */
  const loadProjectMemoryForFolder = useCallback(
    async (path: string): Promise<void> => {
      const normalizedPath = path.trim();

      if (!normalizedPath) {
        projectMemoryRef.current = [];
        projectMemoryMessagesRef.current = [];
        projectMemoryLoadStateRef.current = '';
        setProjectMemoryMessages([]);

        return;
      }

      try {
        const memory = await loadShortTermMemory({
          projectPath: normalizedPath,
        });

        const baseMessages =
          memory.exchanges.flatMap(
            (exchange) => [
              new HumanMessage(
                exchange.userMessage,
              ),
              new AIMessage(
                exchange.agentResponse,
              ),
            ],
          );

        const chatMessages: ChatMessage[] =
          memory.exchanges.flatMap(
            (exchange) => [
              {
                id: `memo-${exchange.id}-user`,
                role: 'user',
                content:
                  exchange.userMessage,
                createdAt:
                  exchange.createdAt,
              },
              {
                id: `memo-${exchange.id}-assistant`,
                role: 'assistant',
                content:
                  exchange.agentResponse,
                createdAt:
                  exchange.createdAt,
              },
            ],
          );

        projectMemoryRef.current =
          baseMessages;

        projectMemoryMessagesRef.current =
          chatMessages;

        projectMemoryLoadStateRef.current =
          normalizedPath;

        setProjectMemoryMessages(
          chatMessages,
        );
      } catch (memoryError) {
        console.error(
          '[Chat Memory] Failed to load project memory:',
          memoryError,
        );

        projectMemoryRef.current = [];
        projectMemoryMessagesRef.current = [];

        /*
         * Mark the folder as loaded even when no memory exists or
         * loading fails, preventing repeated reads on every message.
         */
        projectMemoryLoadStateRef.current =
          normalizedPath;

        setProjectMemoryMessages([]);
      }
    },
    [],
  );

  useEffect(() => {
    messagesRef.current =
      convertToLangChainMessages(messages);
  }, [chatId, messages]);

  /*
   * Reload project memory whenever the selected project changes.
   */
  useEffect(() => {
    projectMemoryRef.current = [];
    projectMemoryMessagesRef.current = [];
    projectMemoryLoadStateRef.current = '';

    setProjectMemoryMessages([]);

    const normalizedProjectPath =
      projectPath.trim();

    if (normalizedProjectPath) {
      void loadProjectMemoryForFolder(
        normalizedProjectPath,
      );
    }
  }, [
    projectPath,
    loadProjectMemoryForFolder,
  ]);

  useEffect(() => {
    /*
     * Clear transient view state whenever the displayed conversation
     * changes. The agent run of the previous chat is intentionally left
     * alone: it keeps running in the background.
     */
    setDraftMessage('');
    setRerunModelByMessageId({});
    projectMemoryRef.current = [];
  }, [chatId]);

  const liveServer=useServerStatus();
  const backupKey=JSON.stringify(['mocu-project-live-v1',liveServer.profile?.id,liveServer.profile?.url,projectPath]);
  const destinationKey=JSON.stringify(['mocu-chat-destination-v1',liveServer.profile?.id,liveServer.profile?.url,projectPath]);
  const [selectedServerKey, setSelectedServerKey] = useState(() => sessionStorage.getItem(destinationKey) === 'server' ? destinationKey : '');
  const remoteSelected = selectedServerKey === destinationKey;
  const [backup,setBackup]=useState('');
  useEffect(()=>{
    setBackup(projectPath&&localStorage.getItem(backupKey)==='true'?backupKey:'');
  },[backupKey,projectPath]);
  useEffect(() => {
    setSelectedServerKey(sessionStorage.getItem(destinationKey) === 'server' ? destinationKey : '');
  }, [destinationKey]);
  const liveProject=backup===backupKey;
  const [remotePreparation, setRemotePreparation] = useState<{ chatId: string | null; live?: boolean }>();
  const pendingEntries = usePendingRemote();
  const serverProfile = liveServer.profile;
  const preparingRemote = remotePreparation?.chatId === chatId ? remotePreparation : undefined;
  type ChatRunProgress = ServerChatProgress & { id: string; runId?: string };
  const remoteProgress = new Map<string, ChatRunProgress>();
  const unplacedProgress: ChatRunProgress[] = [];
  if (chatId && serverProfile) {
    const messageIds = new Set(messages.map(message => message.id));
    const receipts = new Map(receivedRemote().map(run => [run.id, run]));
    const summaries = new Map(liveServer.status?.runs.map(run => [run.id, run]));
    const routes = remoteChatRoutes(chatId, serverProfile);
    const routedSubmissions = new Set(routes.map(([, route]) => route.submissionId));
    const place = (userMessageId: string | undefined, progress: ChatRunProgress) => {
      if (userMessageId && messageIds.has(userMessageId)) remoteProgress.set(userMessageId, progress);
      else unplacedProgress.push(progress);
    };
    for (const [runId, route] of routes) {
      const run = summaries.get(runId);
      const receipt = receipts.get(runId);
      const fresh = liveServer.connection === 'connected';
      const phase = (fresh ? run?.status : undefined) ?? receipt?.status ?? run?.status ?? 'submitted';
      if ((phase === 'succeeded' || phase === 'submitted') && messageIds.has('remote-' + runId)) continue;
      if (!route.userMessageId && messageIds.has('remote-' + runId) && phase !== 'needs_review') continue;
      place(route.userMessageId, {
        id: route.submissionId ?? runId, runId, run, phase, live: route.live,
        desktop: liveServer.status?.workers.some(worker => worker.id === run?.worker && worker.kind === 'desktop'),
        stale: !fresh && !receipt && Boolean(run),
      });
    }
    for (const entry of pendingEntries) {
      if (entry.target?.chatId !== chatId || entry.connectionId !== serverProfile.id || entry.url !== serverProfile.url || routedSubmissions.has(entry.id)) continue;
      const failure = deliveryFailure(entry.id);
      const phase = failure?.blocked ? 'delivery_failed' : failure ? 'retrying'
        : liveServer.connection === 'unreachable' ? 'delivery' : 'sending';
      place(entry.target.userMessageId, { id: entry.id, phase, live: entry.live });
    }
  }
  const renderRemoteProgress = (progress: ChatRunProgress) => {
    const runId = progress.runId;
    return <ServerChatActivity key={progress.id} progress={progress} onOpen={onOpenServer}
      onStop={runId && serverProfile && liveServer.connection === 'connected' && isActiveServerRun(progress.phase)
        ? () => cancelServerRun(serverProfile, runId) : undefined} />;
  };
  const sendRemoteText = async (text:string,resources:ChatResources) => {
    const profile=pairedConnection();
    if(!profile)throw new Error('The personal server is disconnected.');
    if(!text.trim()||isLoading)return;
    setRemotePreparation({ chatId, live: resources.live });
    setIsPreparingChat(true);
    try{
      const {prepareChat,resolveAgent}=await import('../../runtime/desktop/chat-dispatch');
      const workers=liveServer.connection==='connected'?liveServer.status?.workers:undefined;
      const {taskPlacement}=await import('../../runtime/desktop/live-run');
      const placement=taskPlacement(profile,liveServer,resources.live);
      const agent=await resolveAgent(text,resources.agent);
      const id=crypto.randomUUID();
      const {graph,dependencies,snapshotId,project}=await prepareChat(profile,projectPath,id,text,{...resources,agent},workers);
      const history=[...messages.map(message=>({role:message.role,content:message.content})),{role:'user',content:text}];
      const input=serverChatContext(history);
      const result=await onEnsureChat(text,projectPath,[],[],chatId);
      setRemotePreparation({ chatId: result.chatId, live: resources.live });
      const userMessageId = result.firstMessageId ?? `server-user-${id}`;
      await enqueueRemote({id,connectionId:profile.id,url:profile.url,graph,dependencies,input,placement,live:resources.live||undefined,snapshotId,snapshotMode:snapshotId?'workspace':undefined,policyContext:project?{project,override:false}:undefined,target:{chatId:result.chatId,projectPath:projectPath.trim(),userMessageId,live:resources.live||undefined}});
      if(result.wasCreated)migrateNewChatResourceSelection(result.chatId);
      if(!result.wasCreated)onAppendMessage(result.chatId,'user',text,undefined,undefined,undefined,undefined,undefined,undefined,userMessageId);
      setDraftMessage('');
      void syncRemote().then(()=>refreshServerStatus());
    }finally{
      setRemotePreparation(undefined);
      setIsPreparingChat(false);
    }
  };

  const handleSendMessage = async (
    text: string,
    options?: SendOptions,
  ): Promise<void> => {
    const normalizedText = text.trim();
    const imageAttachments = options?.imageAttachments ?? [];
    const latestAssistantMessage = [...messages].reverse().find((message) => message.role === 'assistant');
    const cancelledCheckpoint = latestAssistantMessage
      ? parseCancelledRunMessage(latestAssistantMessage.content)
      : null;
    let resumeSnapshot: ProjectAgentResumeSnapshot | null =
      cancelledCheckpoint?.resumeSnapshot ?? null;
    const isResumeOnly = Boolean(options?.resumeCancelledRun);
    /*
     * Block a second send only while THIS conversation is busy: its own
     * agent run is active, or its conversation is still being created.
     * Other chats keep running in the background and are untouched.
     */
    if ((!normalizedText && imageAttachments.length === 0 && !isResumeOnly) || isLoading) {
      return;
    }

    /*
     * Prefer the path sent directly by ChatInput. This handles the case
     * where the projectPath prop has not been updated by React yet.
     */
    const effectiveProjectPath =
      resumeSnapshot?.projectPath.trim() ||
      options?.projectPath?.trim() ||
      projectPath.trim() ||
      '';

    /*
     * This value determines which agent should process the request.
     */
    const hasSelectedProject =
      effectiveProjectPath.length > 0;

    /* Lock the composer before the routing decision to avoid duplicate sends. */
    setIsPreparingChat(true);
    let discardedCancelledTask = false;
    if (cancelledCheckpoint && !isResumeOnly && (normalizedText || imageAttachments.length > 0)) {
      try {
        const route = await routeMessageAfterCancelledRun({
          cancelledRun: cancelledCheckpoint!,
          newUserMessage: normalizedText || '[User sent image attachment(s)]',
        });
        if (route === 'start_new_task') {
          resumeSnapshot = null;
          discardedCancelledTask = true;
        }
      } catch (error) {
        setIsPreparingChat(false);
        throw error;
      }
    }
    // A follow-up can select a different delegate without losing the previous tool exchanges.
    if (resumeSnapshot && !isResumeOnly && options) {
      const agents = options.selectedAgentNames?.length ? options.selectedAgentNames :
        options.selectedAgent ? [options.selectedAgent.name] : [];
      resumeSnapshot = { ...resumeSnapshot, configurable: {
        ...resumeSnapshot.configurable,
        ...(agents.length ? { selectedAgentNames: agents, selectedAgent: agents[0] } : {}),
        ...(options.selectedExtensions?.length ? { selectedExtensions: options.selectedExtensions.map(item => item.id) } : {}),
        ...(options.selectedMcpServers?.length ? { selectedMcpServers: options.selectedMcpServers.map(item => item.id) } : {}),
        ...(options.selectedBuildSystems?.length ? { selectedBuildSystems: options.selectedBuildSystems } : {}),
      }};
    }
    const isResumingCancelledRun = Boolean(resumeSnapshot);

    let requestChatId: string;
    let wasCreated: boolean;

    try {
      /*
       * Load project memory before creating the chat only for normal turns.
       */
      if (
        hasSelectedProject &&
        projectMemoryLoadStateRef.current !==
          effectiveProjectPath
      ) {
        await loadProjectMemoryForFolder(
          effectiveProjectPath,
        );
      }

      /*
       * Only project conversations should receive project history.
       */
      const initialHistory =
        hasSelectedProject
          ? projectMemoryMessagesRef.current
          : [];

      const result = await onEnsureChat(
        normalizedText,
        effectiveProjectPath,
        initialHistory,
        imageAttachments,
        chatId,
      );

      requestChatId = result.chatId;
      wasCreated = result.wasCreated;

      // Leave ongoing memory saves untouched while a new chat turn begins.
      /*
       * A brand-new chat keeps its pinned resources under the reserved
       * "new chat" key until the first message creates it. Hand the
       * selection over to the real chat id so the toggled resources
       * stay active for the conversation that was just created.
       */
      if (wasCreated) {
        migrateNewChatResourceSelection(requestChatId);
      }
    } catch (error) {
      console.error(
        '[Chat Box] Failed to create or resume the conversation:',
        error,
      );

      setIsPreparingChat(false);

      /*
       * Let ChatInput restore the draft and selected resources. Swallowing this
       * error makes a failed project resume look like a successful send and
       * leaves the user on an empty New chat page with no explanation.
       */
      throw error;
    }

    const controller = beginChatRun(requestChatId);
    if (!controller) {
      setIsPreparingChat(false);
      throw new Error("This chat already has a running task.");
    }

    /*
     * A newly created chat already contains its first user message.
     */
    try {
      if (!wasCreated) {
        onAppendMessage(
          requestChatId,
          'user',
          isResumeOnly ? 'Continue task' : normalizedText,
          isResumeOnly ? undefined : imageAttachments,
        );
      }
    } catch (error) {
      endChatRun(requestChatId, controller);
      setIsPreparingChat(false);
      notifyChatRun(requestChatId, 'error');
      throw error;
    }
    setDraftMessage('');

    setIsPreparingChat(false);

    /*
     * While a request runs, dev-server full reloads (triggered by files
     * the agent edits) must not kill it — the guard blocks them until
     * the request finishes.
     */
    beginGuardedRun();

    /*
     * The tool boxes of this request start empty; other chats' boxes are
     * untouched.
     */
    toolActivity.beginRequest(requestChatId);
    takeGeneratedImages(requestChatId);
    takeGeneratedAudio(requestChatId);
    takeGeneratedVideos(requestChatId);

    /*
     * Use the messages belonging to the selected chat directly. The ref may
     * still hold the previous chat for a render while switching conversations.
     */
    const discardedMessageIds = new Set<string>();
    if (discardedCancelledTask && cancelledCheckpoint) {
      const originalPrompt = cancelledCheckpoint.resumeSnapshot?.originalUserPrompt ?? cancelledCheckpoint.userPrompt;
      messages.forEach((message, index) => {
        if (message.role !== 'assistant') return;
        const checkpoint = parseCancelledRunMessage(message.content);
        const checkpointOriginalPrompt = checkpoint?.resumeSnapshot?.originalUserPrompt ?? checkpoint?.userPrompt;
        if (!checkpoint || checkpointOriginalPrompt !== originalPrompt) return;
        discardedMessageIds.add(message.id);
        for (let priorIndex = index - 1; priorIndex >= 0; priorIndex -= 1) {
          if (messages[priorIndex].role === 'user') {
            discardedMessageIds.add(messages[priorIndex].id);
            break;
          }
        }
      });
    }
    const currentHistory =
      chatId === requestChatId
        ? convertToLangChainMessages(messages.filter((message) => !discardedMessageIds.has(message.id)))
        : [];

    const existingUserTexts =
      new Set<string>(
        currentHistory
          .filter(
            (message) =>
              message.getType() ===
              'human',
          )
          .map((message) =>
            String(
              message.content,
            ).trim(),
          ),
      );

    /*
     * Project memory is included only when a project folder is selected.
     */
    const memoryHistory =
      hasSelectedProject && !discardedCancelledTask
        ? projectMemoryRef.current.filter(
            (message) => {
              if (
                message.getType() !==
                'human'
              ) {
                return true;
              }

              return !existingUserTexts.has(
                String(
                  message.content,
                ).trim(),
              );
            },
          )
        : [];

    const resolvedUserText = resolveFileMentions(normalizedText, options?.fileReferences ?? []);
    const newAgentUserMessage = buildHumanMessageWithImages(
      resolvedUserText,
      imageAttachments,
    );
    const hasNewContinuation = Boolean(isResumingCancelledRun && !isResumeOnly);
    const restoredResumeMessages = isResumingCancelledRun && resumeSnapshot
      ? mapStoredMessagesToChatMessages(resumeSnapshot.messages)
      : null;
    const previousResumeUserMessage = restoredResumeMessages
      ? [...restoredResumeMessages].reverse().find((message) => message.getType() === 'human')
      : null;
    const agentUserMessage = hasNewContinuation
      ? newAgentUserMessage
      : previousResumeUserMessage ?? newAgentUserMessage;
    const nextMessages: BaseMessage[] = restoredResumeMessages
      ? [
          ...restoredResumeMessages,
          // callProjectAgent requires the triggering state message to be human.
          // Resume-only sends use the saved latest user turn here, but the
          // Project Agent deliberately does not append this UI trigger again
          // to the already-exact model prompt.
          agentUserMessage,
        ]
      : [
          ...memoryHistory,
          ...currentHistory,
          agentUserMessage,
        ];

    let completedResponseContent: string | null = null;
    let completedAssistantMessage: ChatMessage | null = null;
    let completedPostResponseWarnings: string[] = [];
    let cancelledRunRecorded = false;
    const recordCancelledRun = (): void => {
      if (cancelledRunRecorded) {
        return;
      }
      cancelledRunRecorded = true;

      const partialAnswer = getLiveAgentAnswer(requestChatId).replace(/^\s*(?:Preparing visualization…|در حال آماده‌سازی نمایش…)\s*$/gm, "").trim();
      const activeSnapshot = getProjectAgentRunSnapshot(requestChatId);
      const activities = getPendingToolActivities(requestChatId);
      const checkpointUserPrompt =
        normalizedText || resumeSnapshot?.latestUserPrompt || resumeSnapshot?.originalUserPrompt || '';
      if (activeSnapshot) {
        activeSnapshot.latestUserPrompt = checkpointUserPrompt;
        const snapshotMessages = mapStoredMessagesToChatMessages(activeSnapshot.messages);
        const completedToolCallIds = new Set(
          snapshotMessages
            .filter((message) => message.getType() === 'tool')
            .map((message) => (message as ToolMessage).tool_call_id),
        );
        const pendingToolCalls = snapshotMessages
          .filter((message) => message.getType() === 'ai')
          .flatMap((message) => (message as AIMessage).tool_calls ?? [])
          .filter((toolCall) => toolCall.id && !completedToolCallIds.has(toolCall.id));
        for (const toolCall of pendingToolCalls) {
          const activity = activities.find((item) => item.id === toolCall.id);
          const result = activity?.result?.trim() || (
            activity
              ? 'Tool execution was interrupted. Inspect the current project state before retrying; side effects may be partial.'
              : 'This tool call had not started when the run was cancelled.'
          );
          snapshotMessages.push(new ToolMessage({
            content: result,
            tool_call_id: toolCall.id!,
            name: toolCall.name,
          }));
        }
        if (partialAnswer.trim()) {
          snapshotMessages.push(new AIMessage(partialAnswer.trim()));
        }
        activeSnapshot.messages = mapChatMessagesToStoredMessages(snapshotMessages);
      }
      const cancellationMessage = buildCancelledRunMessage({
        userPrompt: checkpointUserPrompt,
        partialAnswer,
        activities,
        resumeSnapshot: activeSnapshot,
      });
      const langChainMessage = new AIMessage(cancellationMessage);
      messagesRef.current = [...nextMessages, langChainMessage];

      const assistantMessage = onAppendMessage(
        requestChatId,
        'assistant',
        cancellationMessage,
      );

      /*
       * Persist this interrupted turn's tool trace with the cancellation
       * message. Do not save it to short-term memory: it is not a completed
       * user/assistant exchange.
       */
      const toolActivities = toolActivity.commit(
        requestChatId,
        assistantMessage.id,
        true,
      );
      onUpdateMessageToolActivities(requestChatId, assistantMessage.id, toolActivities);
    };

    try {
      const agentState = {
        messages: nextMessages,
        memoryContext: '',
      };

      const agentConfig = {
        signal: controller.signal,
        configurable: {
          /*
           * Each conversation uses its own LangGraph thread.
           */
          thread_id: requestChatId,
          /*
           * The id of the conversation that owns this run. Every tool
           * activity event the agents dispatch is scoped to it, so
           * parallel chats each see only their own tool boxes.
           */
          [CHAT_ID_CONFIG_KEY]: requestChatId,
          projectPath: effectiveProjectPath,
          interactiveVisuals: import.meta.env.VITE_INLINE_VISUALS !== "false",
          visualContext: visualFollowupContext(normalizedText, messages),
          /*
           * Skills selected with the /skill command are resolved inside
           * the agent into their SKILL.md system-prompt content.
           */
          selectedSkills:
            resumeSnapshot?.configurable.selectedSkills ??
            options?.selectedSkills?.map(
              (skill) => skill.name,
            ) ?? [],
          /*
           * Extensions selected with the /extension command are run
           * inside the agent and their output is added to the system
           * prompt.
           */
          selectedExtensions:
            resumeSnapshot?.configurable.selectedExtensions ??
            options?.selectedExtensions?.map(
              (extension) => extension.id,
            ) ?? [],
          /*
           * MCP servers selected with the /mcp command expose their
           * discovered tools to the agent as callable tools.
           */
          selectedMcpServers:
            resumeSnapshot?.configurable.selectedMcpServers ??
            options?.selectedMcpServers?.map(
              (server) => server.id,
            ) ?? [],
          selectedBuildSystems: resumeSnapshot ? resumeSnapshot.configurable.selectedBuildSystems : options?.selectedBuildSystems,
          selectedAgent:
            resumeSnapshot && !hasNewContinuation
              ? resumeSnapshot.configurable.selectedAgentNames ?? resumeSnapshot.configurable.selectedAgent
              : options?.selectedAgentNames?.length ? options.selectedAgentNames : options?.selectedAgent?.name ?? null,
          projectDescription: resumeSnapshot?.configurable.projectDescription ?? projectDescription,
          /*
           * Model override chosen in the composer model picker. Only the
           * main agents (chat agent and project agent) read this key;
           * every other agent keeps its own configured model.
           */
          selectedModel:
            resumeSnapshot?.modelId || options?.selectedModel?.trim() || null,
          reasoningEffort:
            resumeSnapshot
              ? (isReasoningEffort(resumeSnapshot.configurable.reasoningEffort) ? resumeSnapshot.configurable.reasoningEffort : null)
              : options?.selectedReasoningEffort ?? null,
          ...(resumeSnapshot
            ? {
                projectAgentResumeSnapshot: resumeSnapshot,
                projectAgentResumeHasNewMessage: hasNewContinuation,
              }
            : {}),
          // The resume button's synthetic triggering turn is not a new user
          // request; avoid duplicating it in project/personal/graph memories.
          ...(isResumeOnly ? { suppressMemorySave: true } : {}),
        },
      };

      /*
       * Slash commands are dispatched inside the agents, ensuring they never
       * fall through to the main model as ordinary user prompts.
       */
      const agentResult = hasSelectedProject
        ? await callProjectAgent(
            agentState,
            effectiveProjectPath,
            agentConfig,
          )
        : await callChatAgent(
            agentState,
            agentConfig,
          );

      // Once the agent has resolved successfully, its final response wins
      // over a stop click that raced with post-response bookkeeping.
      const lastAssistantMessage =
        agentResult.messages[
          agentResult.messages.length - 1
        ];

      if (!lastAssistantMessage) {
        throw new Error(
          hasSelectedProject
            ? 'The project agent returned no assistant message.'
            : 'The chat agent returned no assistant message.',
        );
      }

      const response =
        typeof lastAssistantMessage.content ===
        'string'
          ? lastAssistantMessage.content.trim()
          : '';

      if (!response) {
        throw new Error(
          hasSelectedProject
            ? 'The project agent returned an empty response.'
            : 'The chat agent returned an empty response.',
        );
      }
      completedResponseContent = response;

      messagesRef.current = [
        ...nextMessages,
        lastAssistantMessage,
      ];

      const completedImages = takeGeneratedImages(requestChatId);
      const completedAudio = takeGeneratedAudio(requestChatId);
      const completedVideos = takeGeneratedVideos(requestChatId);
      const rawPostResponseWarnings = lastAssistantMessage.additional_kwargs?.mocuPostResponseWarnings;
      const postResponseWarnings = Array.isArray(rawPostResponseWarnings)
        ? rawPostResponseWarnings.filter((warning): warning is string => typeof warning === 'string')
        : [];
      completedPostResponseWarnings = postResponseWarnings;
      const assistantMessage = onAppendMessage(
        requestChatId,
        'assistant',
        response,
        undefined,
        completedImages,
        completedAudio,
        completedVideos,
        postResponseWarnings,
        "visuals" in agentResult ? agentResult.visuals : undefined,
      );
      completedAssistantMessage = assistantMessage;

      /*
       * Persist tool cards on the assistant message as part of chat history.
       */
      const toolActivities = toolActivity.commit(
        requestChatId,
        assistantMessage.id,
      );
      onUpdateMessageToolActivities(requestChatId, assistantMessage.id, toolActivities);

      try {
        const saveResult = await saveShortTermMemory({
          userMessage: normalizedText,
          agentResponse: response,
          projectPath: effectiveProjectPath,
        });

        console.log(
          `[Short Memory] Saved for chat ${requestChatId}:`,
          saveResult,
        );
      } catch (memoryError) {
        console.error(
          `[Short Memory] Failed for chat ${requestChatId}:`,
          memoryError,
        );
        completedPostResponseWarnings = [
          ...completedPostResponseWarnings,
          "The answer is complete, but saving short-term memory failed.",
        ];
        if (completedAssistantMessage) {
          try {
            onUpdateMessagePostResponseWarnings(
              requestChatId,
              completedAssistantMessage.id,
              completedPostResponseWarnings,
            );
          } catch (warningError) {
            console.error('[Chat Box] Could not display the short-term-memory warning:', warningError);
          }
        }
      }
      notifyChatRun(requestChatId, completedPostResponseWarnings.length ? 'error' : 'completed',
        completedPostResponseWarnings.length ? 'The reply is ready, with a follow-up warning.' : undefined);
    } catch (error) {
      if (
        controller.signal.aborted ||
        isAbortError(error)
      ) {
        recordCancelledRun();
        return;
      }

      notifyChatRun(requestChatId, 'error');

      const activeAgentName =
        hasSelectedProject
          ? 'Project Agent'
          : 'Chat Agent';

      console.error(
        `[${activeAgentName}] Request failed for chat ${requestChatId}:`,
        error,
      );

      if (completedResponseContent) {
        const failureDetail = (error instanceof Error ? error.message : String(error)).trim();
        const conciseFailureDetail = failureDetail
          ? `${failureDetail.slice(0, 240)}${failureDetail.length > 240 ? '…' : ''}`
          : 'Unknown follow-up error';
        const followUpWarning = `The answer is complete, but a follow-up step failed: ${conciseFailureDetail}`;
        let savedAssistantMessage = completedAssistantMessage;
        if (!savedAssistantMessage) {
          try {
            savedAssistantMessage = onAppendMessage(
              requestChatId,
              'assistant',
              completedResponseContent,
              undefined,
              takeGeneratedImages(requestChatId),
              takeGeneratedAudio(requestChatId),
              takeGeneratedVideos(requestChatId),
              completedPostResponseWarnings,
            );
            completedAssistantMessage = savedAssistantMessage;
          } catch (appendError) {
            console.error('[Chat Box] Could not preserve the completed answer after a follow-up failure:', appendError);
          }
        }
        if (savedAssistantMessage) {
          try {
            onUpdateMessagePostResponseWarnings(
              requestChatId,
              savedAssistantMessage.id,
              [...completedPostResponseWarnings, followUpWarning],
            );
          } catch (warningError) {
            console.error('[Chat Box] Could not display the post-response warning:', warningError);
          }
        }
        return;
      }

      const failureContent =
        error instanceof ProjectAgentModelError
          ? [
              `The model request failed after ${error.attempts} attempt${error.attempts === 1 ? '' : 's'}.`,
              `Model error: ${error.originalError instanceof Error ? error.originalError.message : String(error.originalError)}`,
              '',
              PROJECT_AGENT_PARTIAL_PROGRESS_MARKER,
              error.progressSummary.length > 0
                ? error.progressSummary.join('\n\n')
                : 'No project tool actions completed before the model error.',
            ].join('\n')
            : 'Sorry, I encountered an error while processing that request.';
      const failedImages = takeGeneratedImages(requestChatId);
      const failedAudio = takeGeneratedAudio(requestChatId);
      const failedVideos = takeGeneratedVideos(requestChatId);
      const errorMessage = onAppendMessage(
        requestChatId,
        'assistant',
        failureContent,
        undefined,
        failedImages,
        failedAudio,
        failedVideos,
      );

      /* Keep completed activities on the error response in chat history. */
      const toolActivities = toolActivity.commit(
        requestChatId,
        errorMessage.id,
      );
      onUpdateMessageToolActivities(requestChatId, errorMessage.id, toolActivities);
    } finally {
      /*
       * Keep the trace of a stopped / failed request visible: only the
       * spinners stop, the entries stay until the next request.
       */
      finishToolActivities(requestChatId);
      takeGeneratedImages(requestChatId);
      takeGeneratedAudio(requestChatId);
      takeGeneratedVideos(requestChatId);

      /*
       * End this chat's run (other chats keep theirs), then release the
       * dev-reload guard and the recovery routing only when no chat is
       * running anymore.
       */
      clearProjectAgentRunSnapshot(requestChatId);
      endChatRun(requestChatId, controller);

      endGuardedRun();

    }
  };

  const handleRerunMessage = async (
    userMessage: ChatMessage,
    model: string | null,
    reasoningEffort: GatewayReasoningEffort | null,
  ): Promise<void> => {
    if (!chatId || isLoading || isChatRunActive(chatId)) return;

    const userIndex = messages.findIndex((message) => message.id === userMessage.id);
    const assistantMessage = messages[userIndex + 1];

    // Replace only the assistant reply paired with this user turn. Never
    // append another user message or create a duplicate turn in the history.
    if (
      userIndex < 0 ||
      assistantMessage?.role !== 'assistant'
    ) {
      return;
    }

    const effectiveProjectPath = projectPath.trim();
    const hasSelectedProject = effectiveProjectPath.length > 0;
    const previousMessages = convertToLangChainMessages(
      messages.slice(0, userIndex),
    );
    const previousUserTexts = new Set(
      previousMessages
        .filter((message) => message.getType() === 'human')
        .map((message) => String(message.content).trim()),
    );
    // Project memory may already contain the turn being compared. Exclude
    // that whole memory exchange (not just its user message), otherwise the
    // old answer could be shown to the model as prior context.
    const excludedMemoryTurnTexts = new Set(previousUserTexts);
    excludedMemoryTurnTexts.add(userMessage.content.trim());
    const memoryHistory = hasSelectedProject
      ? projectMemoryRef.current.filter((message, index, history) => {
          if (message.getType() === 'human') {
            return !excludedMemoryTurnTexts.has(String(message.content).trim());
          }
          if (message.getType() === 'ai') {
            const previousMemoryMessage = history[index - 1];
            return previousMemoryMessage?.getType() !== 'human' ||
              !excludedMemoryTurnTexts.has(String(previousMemoryMessage.content).trim());
          }
          return true;
        })
      : [];
    const agentMessages: BaseMessage[] = [
      ...memoryHistory,
      ...previousMessages,
      buildHumanMessageWithImages(userMessage.content, userMessage.attachments ?? []),
    ];

    const controller = beginChatRun(chatId);
    if (!controller) return;
    beginGuardedRun();
    toolActivity.beginRequest(chatId);

    try {
      const agentConfig = {
        signal: controller.signal,
        configurable: {
          thread_id: chatId,
          [CHAT_ID_CONFIG_KEY]: chatId,
          projectPath: effectiveProjectPath,
          interactiveVisuals: import.meta.env.VITE_INLINE_VISUALS !== "false",
          visualContext: visualFollowupContext(userMessage.content, messages.slice(0,userIndex)),
          selectedSkills: chatResourceSelection.skills.map((skill) => skill.name),
          selectedExtensions: chatResourceSelection.extensions.map((extension) => extension.id),
          selectedMcpServers: chatResourceSelection.mcpServers.map((server) => server.id),
          selectedBuildSystems: systemSelection(userMessage.content, chatSystems(), chatResourceSelection.systems),
          selectedAgent: chatResourceSelection.agent?.name ?? null,
          projectDescription,
          selectedModel: model?.trim() || null,
          reasoningEffort,
          // A comparison is not a new conversation turn; do not write a
          // second copy of it into long-term memory from either agent.
          suppressMemorySave: true,
        },
      };

      const agentState = { messages: agentMessages, memoryContext: '' };
      const agentResult = hasSelectedProject
        ? await callProjectAgent(agentState, effectiveProjectPath, agentConfig)
        : await callChatAgent(agentState, agentConfig);

      if (controller.signal.aborted) {
        toolActivity.discard(chatId);
        return;
      }

      const responseMessage = agentResult.messages[agentResult.messages.length - 1];
      const response = typeof responseMessage?.content === 'string'
        ? responseMessage.content.trim()
        : '';
      if (!responseMessage || !response) {
        throw new Error('The agent returned an empty response.');
      }

      messagesRef.current = convertToLangChainMessages(
        messages.map((message) =>
          message.id === assistantMessage.id
            ? { ...message, content: response }
            : message,
        ),
      );
      setRerunModelByMessageId((current) => ({
        ...current,
        [assistantMessage.id]: { model, reasoningEffort },
      }));
      onReplaceMessage(chatId, assistantMessage.id, response, "visuals" in agentResult ? agentResult.visuals : undefined);
      const toolActivities = toolActivity.commit(chatId, assistantMessage.id);
      onUpdateMessageToolActivities(chatId, assistantMessage.id, toolActivities);
      notifyChatRun(chatId, 'completed');
    } catch (error) {
      toolActivity.discard(chatId);
      if (!controller.signal.aborted && !isAbortError(error)) {
        console.error('[Chat Box] Model comparison failed:', error);
        notifyChatRun(chatId, 'error', 'Could not regenerate this reply.');
      }
    } finally {
      finishToolActivities(chatId);
      endChatRun(chatId, controller);
      endGuardedRun();
    }
  };

  const rerunMessageHandlerRef = useRef(handleRerunMessage);
  rerunMessageHandlerRef.current = handleRerunMessage;
  const handleRerunFromMessage = useCallback((
    message: ChatMessage,
    model: string | null,
    reasoningEffort: GatewayReasoningEffort | null,
  ) => {
    void rerunMessageHandlerRef.current(message, model, reasoningEffort);
  }, []);

  useEffect(() => attachDesktopComposer({
    id: chatId ?? null,
    send: async ({ text, images, fileReferences, ...options }) => {
      if (isLoading) throw new Error('This conversation is busy');
      const files = [];
      for (const path of images ?? []) {
        const info = await stat(path);
        if (!info.isFile || info.size > 24 * 1024 * 1024) throw new Error('Choose an image file of at most 24 MiB');
        files.push(imageFileFromBytes(path, await readFile(path)));
      }
      const imageAttachments = files.length ? await prepareImageAttachments(files, 0) : undefined;
      return handleSendMessage(resolveFileMentions(text, fileReferences ?? []), { ...options, imageAttachments, fileReferences });
    },
    regenerate: async ({ messageId, model, reasoning }) => {
      if (isLoading || isChatRunActive(chatId)) throw new Error('This conversation is busy');
      const index = messages.findIndex(message => message.id === messageId && message.role === 'user');
      if (index < 0 || messages[index + 1]?.role !== 'assistant') throw new Error('Choose a user message with an assistant reply');
      await handleRerunMessage(messages[index], model ?? null, reasoning ?? null);
    },
    edit: messageId => {
      const message = messages.find(item => item.id === messageId && item.role === 'user');
      if (!message) throw new Error('User message not found');
      setDraftMessage(message.content);
    },
    stop: () => abortChatRun(chatId ?? null),
  }));

  const handleStopGeneration = (): void => {
    /*
     * Stop only THIS chat's run. Every other conversation keeps working.
     */
    abortChatRun(chatId);
  };

  const handleEditMessage = useCallback(
    (message: ChatMessage): void => {
      setDraftMessage(message.content);
    },
    [],
  );

  const hasMessages =
    messages.length > 0 ||
    projectMemoryMessages.length > 0;

  /*
   * Stable element identity for the memory-save footer of the last
   * assistant message. Without useMemo a new element would be created
   * on every keystroke, re-rendering the last response each time.
   */
  const memoryFooter = useMemo(
    () => <MemorySaveIndicator status={memorySaveStatus} />,
    [memorySaveStatus],
  );

  /*
   * Show project memory for a new project chat. Once the conversation
   * has its own messages, display those messages instead.
   */
  const displayMessages =
    messages.length > 0
      ? messages
      : projectMemoryMessages;
  const uniqueMessageKeys = useMemo(() => {
    const occurrences = new Map<string, number>();
    return displayMessages.map((message) => {
      const occurrence = occurrences.get(message.id) ?? 0;
      occurrences.set(message.id, occurrence + 1);
      return occurrence === 0 ? message.id : `${message.id}:duplicate:${occurrence}`;
    });
  }, [displayMessages]);
  const activityTurns = new Map<string, AgentToolActivity[]>();
  for (const message of displayMessages) {
    if (message.role === 'assistant') {
      const entries = message.toolActivities ?? toolActivity.getForMessage(message.id);
      if (entries.some(isDelegate)) activityTurns.set(message.id, entries);
    }
  }

  /*
   * Attach live trace/status to the latest unanswered user turn instead of
   * leaving it in the virtualizer footer. Once the assistant reply is appended,
   * it disappears from the live row and the committed trace sits above the reply.
   */
  let lastAssistantIndex = -1;
  let lastUserIndex = -1;

  for (let index = displayMessages.length - 1; index >= 0; index -= 1) {
    if (lastAssistantIndex < 0 && displayMessages[index].role === 'assistant') {
      lastAssistantIndex = index;
    }
    if (lastUserIndex < 0 && displayMessages[index].role === 'user') {
      lastUserIndex = index;
    }
    if (lastAssistantIndex >= 0 && lastUserIndex >= 0) break;
  }

  const latestAssistantIsCancelled = lastAssistantIndex >= 0 &&
    Boolean(parseCancelledRunMessage(displayMessages[lastAssistantIndex]?.content ?? '')?.resumeSnapshot);
  const liveRequestUserMessageId = isLoading && !preparingRemote && lastUserIndex > lastAssistantIndex
    ? displayMessages[lastUserIndex]?.id
    : undefined;

  const retryFromAssistantMessage = (messageIndex: number): void => {
    for (let index = messageIndex - 1; index >= 0; index -= 1) {
      const previousMessage = displayMessages[index];
      if (previousMessage.role === 'user') {
        void handleSendMessage(previousMessage.content, {
          selectedAgent: chatResourceSelection.agent,
          selectedExtensions: chatResourceSelection.extensions,
          selectedMcpServers: chatResourceSelection.mcpServers,
          selectedSkills: chatResourceSelection.skills,
          selectedBuildSystems: systemSelection(previousMessage.content, chatSystems(), chatResourceSelection.systems),
        });
        return;
      }
    }
  };

  /*
   * Checkpoints written when a run was cancelled. Parsed once per message
   * list instead of on every render, then used to swap the plain assistant
   * bubble for the compact cancelled-run card.
   */
  const cancelledRunByIndex = useMemo(() => {
    const byIndex = new Map<number, CancelledRunData>();

    displayMessages.forEach((message, index) => {
      if (message.role !== 'assistant') {
        return;
      }

      const data = parseCancelledRunMessage(message.content);
      if (data) {
        byIndex.set(index, data);
      }
    });

    return byIndex;
  }, [displayMessages]);

  /*
   * Resends the user message that started a cancelled run. The cancelled
   * checkpoint stays in the history, so the agent resumes with the work it
   * had already done.
   */
  const continueFromUserMessage = (userIndex: number): void => {
    const target = displayMessages[userIndex];

    if (target?.role === 'user') {
      void handleSendMessage('', { resumeCancelledRun: true });
    }
  };

  const visibleMessageIndexes = useMemo(() => displayMessages.map((_, index) => index), [displayMessages]);
  const historyViewKey = chatId ?? 'new';
  const messageWindow = historyWindow.viewKey === historyViewKey
    ? historyWindow
    : {
        viewKey: historyViewKey,
        start: Math.max(0, visibleMessageIndexes.length - MESSAGE_WINDOW_SIZE),
        end: visibleMessageIndexes.length,
      };
  const messageWindowStart = Math.max(
    0,
    Math.min(messageWindow.start, Math.max(0, visibleMessageIndexes.length - 1)),
  );
  const windowedMessageIndexes = visibleMessageIndexes.slice(
    messageWindowStart,
    messageWindow.end,
  );
  const virtuosoComponents = useMemo(() => ({
    List: ChatMessageList,
    Header: ChatMessageListHeader,
    Footer: ChatMessageListFooter,
  }), []);

  useEffect(() => {
    setHistoryWindow({
      viewKey: historyViewKey,
      start: Math.max(0, visibleMessageIndexes.length - MESSAGE_WINDOW_SIZE),
      end: visibleMessageIndexes.length,
    });
    historyLengthRef.current = {
      viewKey: historyViewKey,
      length: visibleMessageIndexes.length,
    };
  }, [historyViewKey]);

  useEffect(() => {
    const previous = historyLengthRef.current;
    const addedCount = visibleMessageIndexes.length - previous.length;
    if (previous.viewKey === historyViewKey && addedCount > 0) {
      setHistoryWindow((current) => ({
        viewKey: historyViewKey,
        start: current.viewKey === historyViewKey
          ? current.start
          : Math.max(0, visibleMessageIndexes.length - addedCount - MESSAGE_WINDOW_SIZE),
        end: Math.min(
          visibleMessageIndexes.length,
          (current.viewKey === historyViewKey ? current.end : visibleMessageIndexes.length - addedCount) + addedCount,
        ),
      }));
    }
    historyLengthRef.current = {
      viewKey: historyViewKey,
      length: visibleMessageIndexes.length,
    };
  }, [historyViewKey, visibleMessageIndexes.length]);


  const live = toolActivity.pendingActivities;
  const lastTurn = [...activityTurns.keys()].pop();
  const liveAgents = live.filter(isDelegate);
  const latest = liveAgents.length ? undefined : lastTurn;
  const selected = view?.message && activityTurns.has(view.message) ? view.message : latest;
  const activities = selected ? activityTurns.get(selected) ?? [] : live;
  const tasks = useProjectTasks(projectPath,chatId);
  const activeTasks = tasks.filter(t=>t.reporting || t.jobs.some(j=>j.status==="running")).length;
  const hasAgents = Boolean(tasks.length || liveAgents.length || lastTurn);
  const showActivity = hasAgents && (view ? !view.closed : window.innerWidth > 1100 && (liveAgents.length > 0 || activeTasks > 0));
  const renderFeed = (entries: AgentToolActivity[], message?: string) =>
    <ConversationTrace activities={entries} open={run => setActivityView({ chatId, message, run })}/>;
  return (
    <section
      className={showActivity ? "chat-box pa-open" : "chat-box"}
      aria-label={`Chat with ${agentName}`}
    >
      {showActivity && <ActivityPanel tasks={tasks} key={chatId + '/' + selected}
        activities={activities} selected={view?.run}
        select={run => setActivityView({chatId, message: selected, run})}
        close={() => setActivityView({ chatId, closed: true })}
        latest={selected !== latest ? () => setActivityView({ chatId }) : undefined}/>}
      {hasAgents && !showActivity && (
      <div className="chat-box-thread-controls">
        <button type="button" className="chat-box-thread-control" title="Tasks and agents" aria-label="Tasks and agents" aria-expanded={showActivity} onClick={() => setActivityView({ chatId, closed: showActivity })}><Users size={17}/>{activeTasks ? <span>{activeTasks}</span> : null}</button>
      </div>
      )}
      {hasMessages ? (
        <Virtuoso
          key={chatId ?? 'new'}
          ref={virtuosoRef}
          className="chat-box-messages"
          aria-live="polite"
          data={windowedMessageIndexes}
          firstItemIndex={VIRTUOSO_INDEX_BASE + messageWindowStart}
          initialTopMostItemIndex={windowedMessageIndexes.length - 1}
          computeItemKey={(_index, messageIndex) => uniqueMessageKeys[messageIndex] ?? messageIndex}
          increaseViewportBy={{ top: 360, bottom: 720 }}
          minOverscanItemCount={{ top: 2, bottom: 4 }}
          followOutput={(atBottom) => atBottom ? 'smooth' : false}
          startReached={() => {
            if (messageWindowStart > 0) {
              setHistoryWindow((current) => {
                if (current.viewKey !== historyViewKey || current.start !== messageWindow.start) {
                  return current;
                }
                return {
                  viewKey: historyViewKey,
                  start: Math.max(0, current.start - MESSAGE_PAGE_SIZE),
                  end: current.end,
                };
              });
            }
          }}
          itemContent={(_virtualIndex, messageIndex) => {
              const message = displayMessages[messageIndex];
              const serverProgress = remoteProgress.get(message.id);
              const cancelledRun = cancelledRunByIndex.get(messageIndex);
              const rerunAssistantId = displayMessages[messageIndex + 1]?.id;
              const rerunModelChoice = rerunAssistantId
                ? rerunModelByMessageId[rerunAssistantId]
                : undefined;
              /*
               * The refresh button belongs to a run that is still waiting to
               * be resumed: it shows while the cancellation checkpoint is the
               * last thing in the conversation and disappears as soon as the
               * agent has answered again.
               */
              const cancelledRunFollows =
                message.role === 'user' &&
                messageIndex + 1 === displayMessages.length - 1 &&
                Boolean(cancelledRunByIndex.get(messageIndex + 1)?.resumeSnapshot);

              return (
                <div
                  className="chat-thread-row"
                  key={uniqueMessageKeys[messageIndex] ?? message.id}
                >
                  {message.role === 'user' ? (
                    <>
                      <EditableUserMessage
                        message={message}
                        resourceNames={mentionResourceNames}
                        onEdit={handleEditMessage}
                        canRerun={Boolean(
                          chatId &&
                          displayMessages[messageIndex + 1]?.role === 'assistant'
                        )}
                        rerunDisabled={isLoading}
                        currentModel={rerunModelChoice
                          ? rerunModelChoice.model
                          : chatResourceSelection.model}
                        currentReasoningEffort={rerunModelChoice
                          ? rerunModelChoice.reasoningEffort
                          : chatResourceSelection.reasoningEffort ?? null}
                        onRerun={handleRerunFromMessage}
                      />
                      {serverProgress && renderRemoteProgress(serverProgress)}
                      {cancelledRunFollows ? (
                        <div className="user-message-continue-row">
                          <button
                            type="button"
                            className="user-message-continue"
                            onClick={() => continueFromUserMessage(messageIndex)}
                            disabled={isLoading}
                            title="Continue this task from where it stopped"
                          >
                            <svg
                              viewBox="0 0 24 24"
                              width="13"
                              height="13"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M20 11a8 8 0 1 0-2.34 5.66" />
                              <path d="M20 4v7h-7" />
                            </svg>
                            <span>Continue task</span>
                          </button>
                        </div>
                      ) : null}
                      {message.id === liveRequestUserMessageId ? (
                        <>
                          {renderFeed(live)}
                          <ImageGenerationProgress active={toolActivity.pendingActivities.some((activity) => activity.tool === 'generate_image' && activity.status === 'running')} />
                          <VideoGenerationProgress active={toolActivity.pendingActivities.some((activity) => activity.tool === 'generate_video' && activity.status === 'running')} />
                          {toolActivity.liveAnswer ? (
                            <AssistantMessage content={toolActivity.liveAnswer} streaming generatedImages={generatedImages} generatedAudio={generatedAudio} generatedVideos={generatedVideos} projectPath={projectPath ?? ""} />
                          ) : null}
                          {(!toolActivity.liveAnswer || isProjectChat) && (
                            <ChatStatusBubble
                              agentName={agentName}
                              isLoading
                              projectChatId={isProjectChat ? chatId ?? undefined : undefined}
                              activeTool={toolActivity.pendingActivities.find((activity) =>
                                !activity.ownerRunId && activity.status === 'running' && activity.kind !== 'thought',
                              )?.tool}
                              showFallback={!toolActivity.liveAnswer}
                            />
                          )}
                        </>
                      ) : null}
                    </>
                  ) : (
                    <>
                      {message.id.startsWith('remote-') && <ServerChatReplyLabel />}
                      {renderFeed(message.toolActivities ?? toolActivity.getForMessage(message.id), message.id)}
                      {cancelledRun ? (
                        <CancelledRunCard
                          data={cancelledRun}
                          isResuming={Boolean(isLoading && lastUserIndex > lastAssistantIndex && latestAssistantIsCancelled && messageIndex === lastAssistantIndex)}
                          toolCount={(message.toolActivities ?? toolActivity.getForMessage(message.id))
                            .filter((activity) => (activity.kind ?? 'tool') === 'tool').length}
                        />
                      ) : (
                        <>
                          <AssistantMessage
                            content={message.content}
                            projectPath={projectPath ?? ""}
                            generatedImages={message.generatedImages}
                            generatedAudio={message.generatedAudio}
                            generatedVideos={message.generatedVideos}
                            visuals={message.visuals}
                            onVisualContinue={draft => setDraftMessage(previous => previous.trim() ? previous + "\n\n" + draft : draft)}
                            postResponseWarnings={message.postResponseWarnings}
                            footer={messageIndex === lastAssistantIndex ? memoryFooter : undefined}
                            failureDetails={getProjectAgentFailureDetails(message.content)}
                            onRegenerate={message.content.includes(PROJECT_AGENT_PARTIAL_PROGRESS_MARKER)
                              ? () => retryFromAssistantMessage(messageIndex)
                              : undefined}
                          />
                        </>
                      )}
                    </>
                  )}
                </div>
              );
          }}
          components={virtuosoComponents}
        />
      ) : (
        <div className="chat-box-empty">
          <div
            className="chat-box-empty-icon"
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 24 24"
              width="27"
              height="27"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.55"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 3a8.5 8.5 0 0 0-7.25 12.95L4 20l4.05-.75A8.5 8.5 0 1 0 12 3Z" />
              <path d="M8.5 10.2h.01" />
              <path d="M12 10.2h.01" />
              <path d="M15.5 10.2h.01" />
            </svg>
          </div>

          <h2 className="chat-box-empty-title">
            What can I help you with?
          </h2>

          <p className="chat-box-empty-description">
            Ask questions, plan your work, or start
            building something with {agentName}.
          </p>
        </div>
      )}

      {(preparingRemote || unplacedProgress.length > 0) && (
        <div className="server-chat-standalone">
          {unplacedProgress.slice(-1).map(renderRemoteProgress)}
          {preparingRemote && <ServerChatActivity progress={{ phase: 'preparing', live: preparingRemote.live }} onOpen={onOpenServer} />}
        </div>
      )}
      <ChatInput
        key={`chat-input-${chatId ?? 'new-chat'}`}
        chatId={chatId}
        value={draftMessage}
        autoFocus={Boolean(initialDraft)}
        askUserQuestion={askUserQuestion}
        onAskUserAnswer={handleAskUserAnswer}
        onValueChange={setDraftMessage}
        onSend={handleSendMessage}
        remoteExecution={liveServer.profile?{
          selected:remoteSelected,live:liveProject,
          connection:liveServer.connection,
          managed:Boolean(liveServer.profile.managed),
          status:liveServer.status,
          serverWorkerReady:liveServer.status?.workers.some(worker => worker.kind === 'server' && worker.state === 'ready') ?? false,
          preparing:Boolean(preparingRemote),
          onSelect:async (selected,live)=>{
            if(live&&!liveProject&&!await confirm('Enable backup for this project? New messages, conversation context, selected resources, approved files and progress will be stored on your paired server. It can take over if this PC disconnects.'))return;
            localStorage.setItem(backupKey,String(Boolean(live)));
            setBackup(live?backupKey:'');
            if (selected) sessionStorage.setItem(destinationKey, 'server');
            else sessionStorage.removeItem(destinationKey);
            setSelectedServerKey(selected ? destinationKey : '');
          },onSend:sendRemoteText,onOpenStatus:onOpenServer,
        }:undefined}
        onStop={handleStopGeneration}
        isLoading={isLoading}
        interactionActive={Boolean(extensionInteraction)}
        interactionInputEnabled={
          Boolean(extensionInteraction?.inputEnabled) &&
          !extensionInteraction?.isResponding
        }
        interactionInputPlaceholder={extensionInteraction?.inputPlaceholder}
        onInteractionSend={handleExtensionText}
        interaction={extensionInteraction}
        onInteractionChoose={(actionId) => {
          void handleExtensionAction(actionId).catch((error) =>
            console.error('[Extension Interaction] Reply failed:', error),
          );
        }}
        agentName={agentName}
        projectPath={projectPath}
      />
    </section>
  );
}
