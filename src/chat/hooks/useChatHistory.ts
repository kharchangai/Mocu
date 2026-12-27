import { receivedRemote } from '../../runtime/desktop/remote-sync';
import { projectChats } from '../../triggers/sources';
import { emitEvent } from '../../triggers/events';
import { subscribeTasks, readTasks, publish, syncDiscussion } from '../../services/ai/project-tasks';
import { isChatRunActive, subscribeToChatRuns } from '../services/chatRuns';
import { notifyChatRun } from '../services/chatRunNotices';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { clearLegacyChats, loadChats, loadLegacyChats, saveChats } from '../storage/chat-storage';
import { clearLegacyToolActivities, loadLegacyToolActivities } from '../storage/tool-activity-storage';
import {
  deleteProjectConversationFile,
  getProjectHistoryFilePath,
  loadProjectConversationFile,
  normalizeHistoryFilePath,
  saveProjectConversationFile,
} from '../services/projectChatHistory';
import type {
  ChatConversation,
  ChatMessage,
  ChatRole,
  RecentChat,
} from '../types/chat';

const MAX_CHAT_TITLE_LENGTH = 48;

function createId(prefix: string): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return `${prefix}_${crypto.randomUUID()}`;
  }

  return `${prefix}_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2, 11)}`;
}

function createTitle(content: string): string {
  const normalizedContent = content.replace(/\s+/g, ' ').trim();

  if (!normalizedContent) {
    return 'New conversation';
  }

  if (normalizedContent.length <= MAX_CHAT_TITLE_LENGTH) {
    return normalizedContent;
  }

  return `${normalizedContent.slice(0, MAX_CHAT_TITLE_LENGTH).trim()}...`;
}

function createMessage(
  role: ChatRole,
  content: string,
  attachments: ChatMessage['attachments'] = [],
  generatedImages: ChatMessage['generatedImages'] = [],
  generatedAudio: ChatMessage['generatedAudio'] = [],
  generatedVideos: ChatMessage['generatedVideos'] = [],
  postResponseWarnings: ChatMessage['postResponseWarnings'] = [],
  visuals: ChatMessage['visuals'] = [],
): ChatMessage {
  return {
    id: createId('message'),
    role,
    content: content.trim(),
    createdAt: new Date().toISOString(),
    ...(attachments.length ? { attachments } : {}),
    ...(generatedImages.length ? { generatedImages } : {}),
    ...(generatedAudio.length ? { generatedAudio } : {}),
    ...(generatedVideos.length ? { generatedVideos } : {}),
    ...(visuals.length ? { visuals } : {}),
    ...(postResponseWarnings.length ? { postResponseWarnings } : {}),
  };
}

function sortChats(chats: ChatConversation[]): ChatConversation[] {
  return [...chats].sort(
    (firstChat, secondChat) =>
      new Date(secondChat.updatedAt).getTime() -
      new Date(firstChat.updatedAt).getTime(),
  );
}

export type AddMessageResult = {
  chatId: string;
  message: ChatMessage;
};

export type EnsureChatResult = {
  chatId: string;
  wasCreated: boolean;
  firstMessageId?: string;
};


export function useChatHistory() {
  const [chats, setChats] = useState<ChatConversation[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const activeChatIdRef = useRef<string | null>(activeChatId);
  const chatsRef = useRef(chats);
  chatsRef.current = chats;
  useEffect(()=>{
    projectChats.clear();
    for(const c of chats)if(c.projectPath)projectChats.set(c.id,c.projectPath);
  },[chats]);

  const setActiveChat = useCallback((chatId: string | null) => {
    activeChatIdRef.current = chatId;
    setActiveChatId(chatId);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [diskChats, legacyChats] = await Promise.all([loadChats(), Promise.resolve(loadLegacyChats())]);
      const legacyActivities = loadLegacyToolActivities();
      const migrated = new Map(diskChats.map((chat) => [chat.id, chat]));
      for (const oldChat of legacyChats) {
        let chat = oldChat;
        if (oldChat.projectPath) {
          const fromProjectFile = await loadProjectConversationFile(oldChat.projectPath);
          chat = fromProjectFile ?? {
            ...oldChat,
            historyFilePath: oldChat.historyFilePath || getProjectHistoryFilePath(oldChat.projectPath),
          };
        }
        chat = {
          ...chat,
          messages: chat.messages.map((message) =>
            message.toolActivities?.length || !legacyActivities[message.id]?.length
              ? message
              : { ...message, toolActivities: legacyActivities[message.id] },
          ),
        };
        if (!migrated.has(chat.id)) migrated.set(chat.id, chat);
      }
      const restored = [...migrated.values()];
      const projectSaveResults = await Promise.all(
        restored.filter((chat) => Boolean(chat.historyFilePath)).map((chat) => saveProjectConversationFile(chat)),
      );
      const globalSaveSucceeded = await saveChats(restored);
      if (globalSaveSucceeded && projectSaveResults.every(Boolean)) {
        clearLegacyChats();
        clearLegacyToolActivities();
      }
      if (!cancelled) {
        setChats(restored);
        setHistoryLoaded(true);
      }
    })().catch((error) => {
      console.error('[Chat History] Failed to initialize file-based chat history:', error);
      if (!cancelled) setHistoryLoaded(true);
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (historyLoaded) void saveChats(chats);
  }, [chats, historyLoaded]);

  const activeChat = useMemo(() => {
    if (!activeChatId) {
      return null;
    }

    return chats.find((chat) => chat.id === activeChatId) ?? null;
  }, [activeChatId, chats]);

  const recentChats = useMemo<RecentChat[]>(
    () =>
      sortChats(chats).map((chat) => ({
        id: chat.id,
        title: chat.title,
      })),
    [chats],
  );

  const startNewChat = useCallback(() => {
    setActiveChat(null);
  }, [setActiveChat]);

  const selectChat = useCallback(
    (chatId: string) => {
      const chatExists = chats.some((chat) => chat.id === chatId);

      if (!chatExists) {
        console.warn(`[Chat History] Chat not found: ${chatId}`);
        return;
      }

      setActiveChat(chatId);
    },
    [chats, setActiveChat],
  );

  const createChat = useCallback(
    (
      firstUserMessage: string,
      projectPath = '',
      initialMessages: ChatMessage[] = [],
      attachments: ChatMessage['attachments'] = [],
      activate = true,
    ): AddMessageResult => {
      const normalizedMessage = firstUserMessage.trim();

      if (!normalizedMessage && attachments.length === 0) {
        throw new Error('The first message cannot be empty.');
      }

      const now = new Date().toISOString();
      const chatId = createId('chat');
      const message = createMessage('user', normalizedMessage, attachments);
      const normalizedProjectPath = projectPath.trim();

      /*
       * A project chat owns a persistent history file so every new
       * message is appended to the same file on disk.
       */
      const isProjectChat = normalizedProjectPath.length > 0;

      const historyFilePath = isProjectChat
        ? getProjectHistoryFilePath(normalizedProjectPath)
        : '';

      /*
       * A new chat may be seeded with the project's persisted memory
       * history so past messages stay part of the conversation.
       */
      const newChat: ChatConversation = {
        id: chatId,
        title: createTitle(normalizedMessage),
        messages: [...initialMessages, message],
        projectPath: normalizedProjectPath,
        historyFilePath,
        createdAt: now,
        updatedAt: now,
      };

      if (isProjectChat) emitEvent('chat.message.user',message.content,{id:message.id,path:normalizedProjectPath,chat:chatId});
      chatsRef.current = [newChat, ...chatsRef.current];
      setChats((currentChats) => [newChat, ...currentChats]);
      if (activate) setActiveChat(chatId);

      if (isProjectChat) {
        void saveProjectConversationFile(newChat);
      }

      return {
        chatId,
        message,
      };
    },
    [setActiveChat],
  );

  const addMessage = useCallback(
    (
      chatId: string,
      role: ChatRole,
      content: string,
      attachments: ChatMessage['attachments'] = [],
      generatedImages: ChatMessage['generatedImages'] = [],
      generatedAudio: ChatMessage['generatedAudio'] = [],
      generatedVideos: ChatMessage['generatedVideos'] = [],
      postResponseWarnings: ChatMessage['postResponseWarnings'] = [],
      generatedByTrigger = false,
      visuals: ChatMessage['visuals'] = [],
      messageId?: string,
    ): ChatMessage => {
      const normalizedContent = content.trim();

      if (!normalizedContent && attachments.length === 0 && generatedImages.length === 0 && generatedAudio.length === 0 && generatedVideos.length === 0) {
        throw new Error('The message cannot be empty.');
      }

      const message = createMessage(
        role,
        normalizedContent,
        attachments,
        generatedImages,
        generatedAudio,
        generatedVideos,
        postResponseWarnings,
        visuals,
      );
      if (messageId) message.id = messageId;
      const updatedAt = new Date().toISOString();
      /*
       * Resolve the target conversation from the latest chats state
       * inside the updater. Looking it up from the closure could miss
       * a conversation that was just created or loaded in the same
       * async flow, silently dropping the message ("Chat not found").
       */
      setChats((currentChats) => {
        const existingChat = currentChats.find(
          (chat) => chat.id === chatId,
        );
        if (!existingChat) {
          console.error(
            `[Chat History] Chat not found: ${chatId}`,
          );

          return currentChats;
        }

        const updatedChat: ChatConversation = {
          ...existingChat,
          messages: [...existingChat.messages, message],
          updatedAt,
        };

        /*
         * Persist the exchange to the conversation's own history file
         * instead of creating a new file, keeping the same chat ID,
         * thread ID, and project path. The write is idempotent, so
         * StrictMode re-running this updater cannot corrupt anything.
         */
        if (updatedChat.historyFilePath) {
          void saveProjectConversationFile(updatedChat);
        }

        return sortChats(
          currentChats.map((chat) =>
            chat.id === chatId ? updatedChat : chat,
          ),
        );
      });

      const owner=chatsRef.current.find(c=>c.id===chatId);
      const path=owner?.projectPath?.trim();
      if(path && !generatedByTrigger){
        const chat={path,chat:chatId};
        emitEvent(role==='user'?'chat.message.user':'chat.message.assistant',message.content,{...chat,id:message.id});
        if(role==='assistant'){
          const user=owner?.messages.slice().reverse().find(m=>m.role==='user');
          if(user)emitEvent('chat.turn.completed','User: '+user.content+'\nAssistant: '+message.content,
            {...chat,id:'turn:'+message.id,data:{user:user.content,assistant:message.content}});
        }
      }
      return message;
    },
    [],
  );

  const sendUserMessage = useCallback(
    (content: string): AddMessageResult => {
      const normalizedContent = content.trim();

      if (!normalizedContent) {
        throw new Error('The message cannot be empty.');
      }

      const currentActiveChatId = activeChatIdRef.current;

      if (!currentActiveChatId) {
        return createChat(normalizedContent);
      }

      const message = addMessage(
        currentActiveChatId,
        'user',
        normalizedContent,
      );

      return {
        chatId: currentActiveChatId,
        message,
      };
    },
    [addMessage, createChat],
  );

  const replaceMessage = useCallback(
    (chatId: string, messageId: string, content: string, visuals: ChatMessage['visuals'] = []): void => {
      const normalizedContent = content.trim();

      if (!normalizedContent) {
        throw new Error('The message cannot be empty.');
      }

      const updatedAt = new Date().toISOString();

      setChats((currentChats) => {
        const existingChat = currentChats.find((chat) => chat.id === chatId);
        if (!existingChat) {
          console.error(`[Chat History] Chat not found: ${chatId}`);
          return currentChats;
        }

        let didReplace = false;
        const updatedChat: ChatConversation = {
          ...existingChat,
          messages: existingChat.messages.map((message) => {
            if (message.id !== messageId) return message;
            didReplace = true;
            return { ...message, content: normalizedContent, visuals: visuals.length ? visuals : undefined };
          }),
          updatedAt,
        };

        if (!didReplace) {
          console.error(`[Chat History] Message not found: ${messageId}`);
          return currentChats;
        }

        if (updatedChat.historyFilePath) {
          void saveProjectConversationFile(updatedChat);
        }

        return sortChats(
          currentChats.map((chat) => chat.id === chatId ? updatedChat : chat),
        );
      });
    },
    [],
  );

  const addAssistantMessage = useCallback(
    (chatId: string, content: string): ChatMessage => {
      return addMessage(chatId, 'assistant', content);
    },
    [addMessage],
  );

  const renameChat = useCallback((chatId: string, title: string) => {
    const normalizedTitle = title.replace(/\s+/g, ' ').trim();

    if (!normalizedTitle) {
      return;
    }

    setChats((currentChats) => currentChats.map((chat) => {
      if (chat.id !== chatId) return chat;
      const updated = { ...chat, title: normalizedTitle, updatedAt: new Date().toISOString() };
      if (updated.historyFilePath) void saveProjectConversationFile(updated);
      return updated;
    }));
  }, []);

  /*
   * Loads the persisted project conversation for a folder and registers
   * it in the chat state without adding duplicates.
   */
  const loadProjectConversation = useCallback(
    async (projectPath: string, shouldActivate: () => boolean = () => true): Promise<ChatConversation | null> => {
      const normalizedProjectPath = projectPath.trim();

      if (!normalizedProjectPath) {
        return null;
      }

      /*
       * A conversation can already be present in memory even when
       * its project file is temporarily unavailable (for example while a
       * project folder is being switched or its .mocu directory is being
       * created). Prefer that in-memory conversation over silently opening
       * a new chat and losing the user's next message.
       */
      const normalizedRequestedPath = normalizeHistoryFilePath(
        normalizedProjectPath,
      );

      const findLocal = () => chatsRef.current.find(
        (chat) =>
          chat.projectPath &&
          normalizeHistoryFilePath(chat.projectPath) ===
            normalizedRequestedPath,
      );

      const existing = findLocal();
      const loaded = existing ? null : await loadProjectConversationFile(normalizedProjectPath);
      const localConversation = existing ?? findLocal();

      if (localConversation) {
        if (shouldActivate()) setActiveChat(localConversation.id);
        return localConversation;
      }

      if (!loaded) {
        return null;
      }

      const normalizedLoadedHistoryPath = normalizeHistoryFilePath(
        loaded.historyFilePath,
      );

      /*
       * Register the conversation idempotently: every existing copy
       * with the same chat ID or the same normalized history file is
       * replaced by the loaded data. Concurrent loads of the same
       * folder (for example the folder picker and ensureChat running
       * at the same time) can therefore never leave duplicate
       * conversations in the list.
       */
      const register = (currentChats: ChatConversation[]) => {
        const withoutExisting = currentChats.filter(
          (chat) =>
            chat.id !== loaded.id &&
            !(
              chat.historyFilePath &&
              normalizeHistoryFilePath(chat.historyFilePath) ===
                normalizedLoadedHistoryPath
            ),
        );

        return sortChats([loaded, ...withoutExisting]);
      };
      chatsRef.current = register(chatsRef.current);
      setChats(register);
      if (shouldActivate()) setActiveChat(loaded.id);

      return loaded;
    },
    [setActiveChat],
  );

  const ensureChat = useCallback(
    async (
      firstUserMessage: string,
      projectPath = '',
      initialHistory: ChatMessage[] = [],
      attachments: ChatMessage['attachments'] = [],
      originChatId: string | null = null,
      isOriginVisible: () => boolean = () => true,
    ): Promise<EnsureChatResult> => {
      const normalizedMessage = firstUserMessage.trim();

      /*
       * Use the conversation captured when Send was pressed. The visible
       * conversation may have changed during asynchronous preparation.
       */
      if (originChatId) {
        const origin = chatsRef.current.find((chat) => chat.id === originChatId);
        if (!origin || normalizeHistoryFilePath(origin.projectPath) !== normalizeHistoryFilePath(projectPath)) {
          throw new Error('The originating conversation is no longer available.');
        }
        return {
          chatId: originChatId,
          wasCreated: false,
        };
      }

      const shouldActivate = () => activeChatIdRef.current === null && isOriginVisible();
      const normalizedProjectPath = projectPath.trim();

      /*
       * A selected project folder may already hold a persisted
       * conversation: resume it instead of creating a duplicate.
       */
      if (normalizedProjectPath) {
        const loadedConversation = await loadProjectConversation(
          normalizedProjectPath,
          shouldActivate,
        );

        if (loadedConversation) {
          return {
            chatId: loadedConversation.id,
            wasCreated: false,
          };
        }
      }

      /*
       * Empty trigger messages are valid when reusing an existing chat
       * or loading its persisted project conversation. Reject them only
       * when this call would actually create a brand-new conversation.
       */
      if (!normalizedMessage && attachments.length === 0) {
        throw new Error('The first message cannot be empty.');
      }

      /*
       * No active chat and no persisted project history: create a new
       * conversation (and its history file for project chats).
       */
      const { chatId, message } = createChat(
        normalizedMessage,
        normalizedProjectPath,
        initialHistory,
        attachments,
        shouldActivate(),
      );
      return {
        chatId,
        wasCreated: true,
        firstMessageId: message.id,
      };
    },
    [createChat, loadProjectConversation],
  );

  const updateMessageToolActivities = useCallback(
    (chatId: string, messageId: string, toolActivities: ChatMessage['toolActivities']): void => {
      setChats((currentChats) => {
        let updatedChat: ChatConversation | undefined;
        const next = currentChats.map((chat) => {
          if (chat.id !== chatId) return chat;
          let found = false;
          const messages = chat.messages.map((message) => {
            if (message.id !== messageId) return message;
            found = true;
            return { ...message, toolActivities };
          });
          if (!found) return chat;
          updatedChat = { ...chat, messages, updatedAt: new Date().toISOString() };
          if (updatedChat.historyFilePath) void saveProjectConversationFile(updatedChat);
          return updatedChat;
        });
        return updatedChat ? sortChats(next) : currentChats;
      });
    },
    [],
  );


  const updateMessagePostResponseWarnings = useCallback(
    (chatId: string, messageId: string, warnings: string[]): void => {
      const normalizedWarnings = [...new Set(warnings.map((warning) => warning.trim()).filter(Boolean))];
      setChats((currentChats) => {
        let updatedChat: ChatConversation | undefined;
        const next = currentChats.map((chat) => {
          if (chat.id !== chatId) return chat;
          let found = false;
          const messages = chat.messages.map((message) => {
            if (message.id !== messageId) return message;
            found = true;
            const { postResponseWarnings: _oldWarnings, ...rest } = message;
            return normalizedWarnings.length > 0
              ? { ...rest, postResponseWarnings: normalizedWarnings }
              : rest;
          });
          if (!found) return chat;
          updatedChat = { ...chat, messages, updatedAt: new Date().toISOString() };
          if (updatedChat.historyFilePath) void saveProjectConversationFile(updatedChat);
          return updatedChat;
        });
        return updatedChat ? sortChats(next) : currentChats;
      });
    },
    [],
  );

  useEffect(() => {
    function deliver() {
      let changed = false;
      for (const t of readTasks()) {
        const owner = chats.find(c => c.id === t.chat && c.projectPath?.trim() === t.path);
        if (!owner) continue;
        const busy = isChatRunActive(t.chat);
        syncDiscussion(t, owner.messages, busy);
        if (busy) continue;
        for (const report of t.reports) {
          if (report.delivered) continue;
          report.delivered = true;
          addMessage(t.chat, 'assistant', '**' + t.title + '**\n\n' + report.text,[],[],[],[],[],!!t.trigger);
          notifyChatRun(t.chat,'completed',t.title);
          changed = true;
        }
        if (!t.trigger && !t.notified && !t.cancelled && !t.jobs.some(j => j.status === 'running')) {
          const failed = t.jobs.some(j => j.status !== 'done');
          if (failed || t.policy === 'none') notifyChatRun(t.chat, failed ? 'error' : 'completed', t.title);
          t.notified = true;
          changed = true;
        }
      }
      if (changed) publish();
    }
    const unsubscribe = subscribeTasks(deliver);
    const runs = subscribeToChatRuns(deliver);
    deliver();
    return () => { unsubscribe(); runs(); };
  },[chats,addMessage]);

  useEffect(()=>{
    function deliverRemote(){
      const inbox=receivedRemote().filter(run=>run.target);
      setChats(current=>{
        let changed=false;
        const next=current.map(chat=>{
          if(isChatRunActive(chat.id))return chat;
          const matching=inbox.filter(run=>run.target?.chatId===chat.id&&run.target.projectPath===chat.projectPath.trim()&&!chat.messages.some(message=>message.id==='remote-'+run.id));
          if(!matching.length)return chat;
          changed=true;
          const updated={...chat,updatedAt:new Date().toISOString(),messages:[...chat.messages,...matching.map(run=>({
            id:'remote-'+run.id,role:'assistant' as const,createdAt:new Date().toISOString(),
            content:run.status==='succeeded'?(typeof run.result?.output==='string'?run.result.output:JSON.stringify(run.result?.output??null)):'Remote execution: '+run.status+(run.error?' — '+run.error:''),
          }))]};
          if(updated.historyFilePath)void saveProjectConversationFile(updated);
          return updated;
        });
        return changed?sortChats(next):current;
      });
    }
    const timer=setInterval(deliverRemote,5000);
    deliverRemote();
    return ()=>clearInterval(timer);
  },[]);

  const appendMessage = useCallback(
    (
      chatId: string,
      role: ChatRole,
      content: string,
      attachments?: ChatMessage['attachments'],
      generatedImages?: ChatMessage['generatedImages'],
      generatedAudio?: ChatMessage['generatedAudio'],
      generatedVideos?: ChatMessage['generatedVideos'],
      postResponseWarnings?: ChatMessage['postResponseWarnings'],
      visuals?: ChatMessage['visuals'],
      messageId?: string,
    ): ChatMessage => addMessage(chatId, role, content, attachments, generatedImages, generatedAudio, generatedVideos, postResponseWarnings, false, visuals, messageId),
    [addMessage],
  );

  const updateChatProjectPath = useCallback(
    (chatId: string, projectPath: string) => {
      const normalizedPath = projectPath.trim();
      setChats((currentChats) => currentChats.map((chat) => {
        if (chat.id !== chatId) return chat;
        const updated = {
          ...chat,
          projectPath: normalizedPath,
          historyFilePath: normalizedPath ? getProjectHistoryFilePath(normalizedPath) : '',
        };
        if (updated.historyFilePath) void saveProjectConversationFile(updated);
        return updated;
      }));
    },
    [],
  );

  const deleteChat = useCallback(
    (chatId: string) => {
      /*
       * Resolve the conversation before removing it from state so a
       * project chat can also delete its persisted history file.
       */
      const deletedChat = chats.find((chat) => chat.id === chatId);

      setChats((currentChats) =>
        currentChats.filter((chat) => chat.id !== chatId),
      );

      /*
       * A project chat owns a persisted conversation file in the
       * project's .mocu/memory directory. Deleting the chat must
       * remove that file too, otherwise the conversation would be
       * loaded back the next time the project is opened.
       */
      if (deletedChat?.projectPath) {
        void deleteProjectConversationFile(deletedChat.projectPath);
      }

      if (activeChatIdRef.current === chatId) {
        setActiveChat(null);
      }
    },
    [chats, setActiveChat],
  );

  const clearAllChats = useCallback(() => {
    setChats([]);
    setActiveChat(null);
  }, [setActiveChat]);

  return {
    chats,
    activeChat,
    activeChatId,
    recentChats,
    startNewChat,
    selectChat,
    createChat,
    ensureChat,
    loadProjectConversation,
    appendMessage,
    updateMessageToolActivities,
    updateMessagePostResponseWarnings,
    replaceMessage,
    sendUserMessage,
    addMessage,
    addAssistantMessage,
    renameChat,
    updateChatProjectPath,
    deleteChat,
    clearAllChats,
  };
}
