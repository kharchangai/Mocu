import {Triggers} from '../triggers/Triggers';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { listen } from '@tauri-apps/api/event';
import { isTauri } from '@tauri-apps/api/core';
import { exists, remove, stat } from '@tauri-apps/plugin-fs';
import { BellRing, Bot, X } from 'lucide-react';

import {
  ChatSidebar,
  type ChatSidebarItemId,
} from './components/ChatSidebar';

import {
  ChatBox,
} from './components/ChatBox';

import {
  SkillsPage,
} from './components/skills/SkillsPage';

import {
  DocsPage,
} from './components/docs/DocsPage';

import {
  NotesPage,
} from './components/notes/NotesPage';

import { SchedulePage } from '../schedule/components/SchedulePage';
import {
  SCHEDULE_AGENT_COMPLETE_EVENT,
  SCHEDULE_REMINDER_EVENT,
  type ScheduleAgentCompletionPayload,
  type ScheduleReminderPayload,
} from '../schedule/scheduler';

import {
  Settings,
} from '../components/Settings';

import {
  MocuMiniCube,
} from './components/MocuMiniCube';

import {
  ExtensionsPage,
} from '../extensions/components/ExtensionsPage';

import {
  McpPage,
} from '../mcp/components/McpPage';

import { AgentsPage } from './components/agents/AgentsPage';
import { ExtensionAppsPage } from '../extensions/components/ExtensionAppsPage';
import { ProjectLanding } from './components/ProjectLanding';
import { BuildPage } from '../build/BuildPage';
import { ServerPage } from '../runtime/desktop/ServerPage';
import { ChatRunNotices } from './components/ChatRunNotices';
import { OPEN_NOTIFIED_CHAT_EVENT, useChatRunNotices } from './services/chatRunNotices';
import { isChatRunActive } from './services/chatRuns';
import { deleteProjectConversationFile } from './services/projectChatHistory';
import {
  createProjectFolder,
  getNewProjectPath,
  getProjectFolderName,
  loadProjectWorkspaces,
  normalizeProjectPath,
  saveProjectWorkspaces,
  upsertProjectWorkspace,
  type ProjectWorkspace,
} from './services/projectWorkspaces';

import {
  useChatHistory,
  type EnsureChatResult,
} from './hooks/useChatHistory';

import {
  consumeRecoveredMessages,
  startExtensionJobRecovery,
} from '../extensions/services/extension-job-recovery';

import type {
  ChatMessage,
  RecentChat,
} from './types/chat';

import { attachDesktopWorkspace } from '../automation/desktop-workspace';
import { scanInstalledExtensions } from '../extensions/services/extension-scanner';
import './ChatPage.css';
import './resource-pages.css';

type ScheduleNotice = {
  kind: 'reminder' | 'agent' | 'trigger';
  title: string;
  message: string;
  status?: 'completed' | 'failed';
};

const ACTIVE_PAGE_SESSION_KEY = 'mocu-active-page-v1';
const CHAT_PAGE_ITEMS: readonly ChatSidebarItemId[] = [
  'home',
  'new-chat',
  'chats',
  'projects',
  'skills',
  'schedule', 'triggers',
  'docs',
  'notes',
  'extensions',
  'mcp',
  'agents',
  'build',
  'server',
  'app',
  'settings',
];

function getInitialActiveItem(): ChatSidebarItemId {
  try {
    const savedItem = sessionStorage.getItem(ACTIVE_PAGE_SESSION_KEY);
    if (CHAT_PAGE_ITEMS.includes(savedItem as ChatSidebarItemId)) {
      return savedItem as ChatSidebarItemId;
    }
  } catch {
    // Fall back to Home when session storage is unavailable.
  }

  return 'home';
}

function isFilesystemRootPath(path: string): boolean {
  const normalizedPath = path
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/, '');

  return (
    !normalizedPath ||
    /^[a-z]:$/i.test(normalizedPath) ||
    /^\/\/[^/]+\/[^/]+$/.test(normalizedPath) ||
    /^\/\/\?\/(?:[a-z]:)?$/i.test(normalizedPath)
  );
}

function ChatPage() {
  const [desktopApp, setDesktopApp] = useState<{ id: string }>();
  const [
    activeItem,
    setActiveItem,
  ] = useState<ChatSidebarItemId>(getInitialActiveItem);

  useEffect(() => {
    try {
      sessionStorage.setItem(ACTIVE_PAGE_SESSION_KEY, activeItem);
    } catch {
      // Navigation remains functional when session storage is unavailable.
    }
  }, [activeItem]);

  const [projectWorkspaces, setProjectWorkspaces] = useState<ProjectWorkspace[]>(
    () => loadProjectWorkspaces(),
  );

  const [
    isChatsOpen,
    setIsChatsOpen,
  ] = useState(false);

  const [
    isProjectsOpen,
    setIsProjectsOpen,
  ] = useState(false);

  const [
    scheduleNotice, setScheduleNotice,
  ] = useState<ScheduleNotice | null>(null);

  /*
   * Bumped whenever the extension-job recovery service stores a recovered
   * result, so the consume effect below re-runs even though `chats` did
   * not change.
   */
  const [
    recoveredJobsTick,
    setRecoveredJobsTick,
  ] = useState(0);


  useEffect(() => {
    /*
     * Recover extension commands that were still running when the webview
     * reloaded or the app restarted (e.g. a long pi agent run). Each
     * finished job becomes a recovered assistant message for the
     * conversation that started it.
     */
    const dispose = startExtensionJobRecovery();

    const handleRecovered = (): void => {
      setRecoveredJobsTick((current) => current + 1);
    };

    window.addEventListener(
      'mocu_extension_jobs_recovered',
      handleRecovered,
    );

    return () => {
      dispose();

      window.removeEventListener(
        'mocu_extension_jobs_recovered',
        handleRecovered,
      );
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    let cleanups: Array<() => void> = [];

    const setupListeners = async () => {
      const [removeReminderListener, removeAgentListener] = await Promise.all([
        listen<ScheduleReminderPayload>(SCHEDULE_REMINDER_EVENT, (event) => {
          setScheduleNotice({
            kind: 'reminder',
            title: event.payload.title,
            message: event.payload.text,
          });
        }),
        listen<ScheduleAgentCompletionPayload>(SCHEDULE_AGENT_COMPLETE_EVENT, (event) => {
          setScheduleNotice({
            kind: 'agent',
            title: event.payload.title,
            message: event.payload.message,
            status: event.payload.status,
          });
        }),
      ]);

      if (disposed) {
        removeReminderListener();
        removeAgentListener();
      } else {
        cleanups = [removeReminderListener, removeAgentListener];
      }
    };

    void setupListeners().catch((error) => {
      console.error('[Chat Page] Failed to listen for schedule events:', error);
    });

    return () => {
      disposed = true;
      cleanups.forEach((cleanup) => cleanup());
    };
  }, []);

  useEffect(() => {
    if (!scheduleNotice) {
      return;
    }

    const timeout = window.setTimeout(() => {
      setScheduleNotice(null);
    }, 10000);

    return () => window.clearTimeout(timeout);
  }, [scheduleNotice]);

  /*
   * This path is used by a new chat before a chat record exists.
   */
  const [
    defaultProjectPath,
    setDefaultProjectPath,
  ] = useState('');

  useEffect(()=>{
    function notice(e:Event){
      const {title,detail}=(e as CustomEvent).detail;
      setScheduleNotice({kind:'trigger',title,message:detail});
    }
    window.addEventListener('mocu-trigger-notice',notice);
    return ()=>window.removeEventListener('mocu-trigger-notice',notice);
  },[]);
  const {
    activeChat,
    activeChatId,
    chats,
    startNewChat,
    selectChat,
    ensureChat,
    loadProjectConversation,
    appendMessage,
    replaceMessage,
    updateMessageToolActivities,
    updateMessagePostResponseWarnings,
    renameChat,
    deleteChat,
  } = useChatHistory();

  useEffect(() => {
    saveProjectWorkspaces(projectWorkspaces);
  }, [projectWorkspaces]);

  /*
   * Register project folders from older project chats, so existing
   * workspaces remain available from the new home screen.
   */
  useEffect(() => {
    const legacyProjects = chats.filter((chat) => chat.projectPath?.trim());
    if (legacyProjects.length === 0) return;

    setProjectWorkspaces((current) => {
      let next = current;
      for (const chat of legacyProjects) {
        const path = chat.projectPath?.trim() ?? '';
        if (!path || next.some((project) => normalizeProjectPath(project.path) === normalizeProjectPath(path))) {
          continue;
        }
        next = upsertProjectWorkspace(next, {
          path,
          name: getProjectFolderName(path),
          description: '',
        });
      }
      return next;
    });
  }, [chats]);

  /*
   * When an interrupted extension run has recovered, append its result to
   * the conversation that started it — but only when that conversation
   * still ends with an unanswered user message (i.e. the run really was
   * cut off; if the turn completed normally the result is discarded).
   */
  useEffect(() => {
    const consumable = consumeRecoveredMessages(chats);

    for (const message of consumable) {
      appendMessage(
        message.chatId,
        'assistant',
        message.content,
      );
    }
  }, [
    chats,
    recoveredJobsTick,
    appendMessage,
  ]);

  /*
   * Conversations without a project folder are displayed under Chats.
   */
  const recentChats = useMemo(() => {
    const seenChatIds = new Set<string>();
    return chats.filter(({ id }) => {
      if (seenChatIds.has(id)) return false;
      seenChatIds.add(id);
      return true;
    }).sort((first, second) =>
      new Date(second.updatedAt).getTime() - new Date(first.updatedAt).getTime(),
    );
  }, [chats]);
  const regularChats = useMemo<RecentChat[]>(() => recentChats
    .filter((chat) => !chat.projectPath?.trim())
    .map(({ id, title }) => ({ id, title })), [recentChats]);
  const chatTitles = useMemo(
    () => new Map(recentChats.map(({ id, title }) => [id, title])),
    [recentChats],
  );
  const { notices, dismiss: dismissNotice } = useChatRunNotices(chatTitles);
  const renameProject = useCallback((path: string, name: string) => {
    setProjectWorkspaces((current) => current.map((project) =>
      normalizeProjectPath(project.path) === normalizeProjectPath(path)
        ? { ...project, name, updatedAt: new Date().toISOString() }
        : project,
    ));
  }, []);

  /*
   * An existing chat uses its own project path.
   * A new chat uses the currently selected default project path.
   */
  const currentProjectPath =
    activeChat?.projectPath ??
    defaultProjectPath;

  const normalizedProjectPath =
    currentProjectPath.trim();
  const viewRef = useRef({ activeItem, currentProjectPath });
  viewRef.current = { activeItem, currentProjectPath };
  const projectNavigation = useRef(0);

  const hasProjectFolder =
    normalizedProjectPath !== '';

  const handleProjectFolderSelected =
    useCallback(
      async (
        folderPath: string,
      ): Promise<void> => {
        const normalizedFolderPath =
          folderPath.trim();

        if (!normalizedFolderPath) {
          return;
        }
        const navigation = ++projectNavigation.current;
        const isCurrentNavigation = () => navigation === projectNavigation.current;

        /*
         * Do not update the currently active chat's projectPath here.
         * Selecting a folder is navigation, not an edit to the existing
         * conversation. Mutating chat A to point at folder B before loading
         * B can make both chats share the same history file; the duplicate
         * cleanup then removes chat A and a later send targets the wrong
         * conversation.
         *
         * A newly selected folder becomes the default for a new chat. If it
         * already has a persisted conversation, loadProjectConversation
         * makes that conversation active below.
         */
        setDefaultProjectPath(normalizedFolderPath);

        /*
         * If this project already has a conversation stored inside
         * .mocu/memory, load it and make it active. Keep the current chat
         * visible until this read completes; otherwise a slow or failed
         * read can strand the user on a blank New chat page.
         */
        const loadedConversation =
          await loadProjectConversation(
            normalizedFolderPath,
            isCurrentNavigation,
          );

        if (!isCurrentNavigation()) return;
        if (!loadedConversation) {
          /*
           * There is no saved conversation for this folder, so future
           * messages must not be appended to the previous project.
           */
          startNewChat();
        }

        setActiveItem('new-chat');

        if (loadedConversation) {
          console.log(
            '[Chat Page] Resumed project conversation:',
            loadedConversation.id,
          );
        }
      },
      [
        loadProjectConversation,
        startNewChat,
      ],
    );

  const handleOpenProject = useCallback(
    async (path: string): Promise<void> => {
      const knownProject = projectWorkspaces.find(
        (project) => normalizeProjectPath(project.path) === normalizeProjectPath(path),
      );
      setProjectWorkspaces((current) => upsertProjectWorkspace(current, {
        path,
        name: knownProject?.name ?? getProjectFolderName(path),
        description: knownProject?.description ?? '',
      }));
      await handleProjectFolderSelected(path);
    },
    [handleProjectFolderSelected, projectWorkspaces],
  );

  const handleCreateProject = useCallback(
    async (name: string, description: string, parentPath: string): Promise<void> => {
      const path = getNewProjectPath(parentPath, name);
      await createProjectFolder(path);
      setProjectWorkspaces((current) => upsertProjectWorkspace(current, {
        path,
        name,
        description,
      }));
      await handleProjectFolderSelected(path);
    },
    [handleProjectFolderSelected],
  );

  const handleExitProject = useCallback(() => {
    projectNavigation.current += 1;
    startNewChat();
    setDefaultProjectPath('');
    setIsChatsOpen(false);
    setIsProjectsOpen(false);
    setActiveItem('home');
  }, [startNewChat]);

  const handleDeleteProject = useCallback(
    async (path: string, deleteFolder: boolean): Promise<void> => {
      const normalizedPath = normalizeProjectPath(path);
      const projectChats = chats.filter(
        (chat) =>
          chat.projectPath?.trim() &&
          normalizeProjectPath(chat.projectPath) === normalizedPath,
      );
      if (projectChats.some((chat) => isChatRunActive(chat.id))) {
        throw new Error('Stop the project chat before removing the project.');
      }

      if (deleteFolder) {
        if (isFilesystemRootPath(path)) {
          throw new Error('For safety, a filesystem root cannot be deleted as a project.');
        }

        if (await exists(path)) {
          await remove(path, { recursive: true });
        }
      } else {
        await deleteProjectConversationFile(path);
      }

      projectChats.forEach((chat) => deleteChat(chat.id));

      setProjectWorkspaces((current) =>
        current.filter(
          (project) => normalizeProjectPath(project.path) !== normalizedPath,
        ),
      );

      if (normalizeProjectPath(currentProjectPath) === normalizedPath) {
        handleExitProject();
      }
    },
    [chats, currentProjectPath, deleteChat, handleExitProject],
  );

  /*
   * Handles every sidebar navigation item.
   *
   * Chats and Projects only toggle their accordions.
   * Skills, Extensions, Packages and Settings change the main page.
   */
  const handleSidebarSelect =
    useCallback(
      (
        item: ChatSidebarItemId,
      ): void => {
        if (item !== 'chats' && item !== 'projects') projectNavigation.current += 1;
        switch (item) {
          case 'home': {
            handleExitProject();
            return;
          }

          case 'new-chat': {
            startNewChat();

            setDefaultProjectPath('');
            setIsChatsOpen(false);
            setIsProjectsOpen(false);
            setActiveItem('new-chat');

            return;
          }

          case 'chats': {
            setIsChatsOpen(
              (current) => !current,
            );

            return;
          }

          case 'projects': {
            setIsProjectsOpen(
              (current) => !current,
            );

            return;
          }

          case 'skills': {
            /*
             * This is the important part for opening Skills.
             */
            setActiveItem('skills');

            /*
             * Close conversation accordions when opening a full page.
             */
            setIsChatsOpen(false);
            setIsProjectsOpen(false);

            return;
          }

          case 'triggers':
          case 'schedule': {
            setActiveItem(item);
            setIsChatsOpen(false);
            setIsProjectsOpen(false);

            return;
          }

          case 'docs': {
            setActiveItem('docs');
            setIsChatsOpen(false);
            setIsProjectsOpen(false);

            return;
          }

          case 'notes': {
            setActiveItem('notes');
            setIsChatsOpen(false);
            setIsProjectsOpen(false);

            return;
          }

          case 'extensions': {
            setActiveItem('extensions');
            setIsChatsOpen(false);
            setIsProjectsOpen(false);

            return;
          }

          case 'mcp': {
            setActiveItem('mcp');
            setIsChatsOpen(false);
            setIsProjectsOpen(false);
            return;
          }

          case 'build':
          case 'server':
          case 'agents': {
            setActiveItem(item);
            setIsChatsOpen(false);
            setIsProjectsOpen(false);
            return;
          }

          case 'app': {
            setActiveItem('app');
            setIsChatsOpen(false);
            setIsProjectsOpen(false);
            return;
          }

          case 'settings': {
            setActiveItem('settings');
            setIsChatsOpen(false);
            setIsProjectsOpen(false);

            return;
          }

          default: {
            const exhaustiveCheck:
              never = item;

            return exhaustiveCheck;
          }
        }
      },
      [handleExitProject, startNewChat],
    );

  const handleStartNormalChat = useCallback(() => {
    projectNavigation.current += 1;
    startNewChat();
    setDefaultProjectPath('');
    setIsChatsOpen(false);
    setIsProjectsOpen(false);
    setActiveItem('new-chat');
  }, [startNewChat]);

  const [pluginChatDraft, setPluginChatDraft] = useState('');
  const clearPluginChatDraft = useCallback(() => setPluginChatDraft(''), []);
  const handleFindPlugin = useCallback((name: string) => {
    handleStartNormalChat();
    setPluginChatDraft(`Find and install the MCP plugin for ${name}.`);
  }, [handleStartNormalChat]);

  const handleToggleChats =
    useCallback((): void => {
      handleSidebarSelect('chats');
    }, [handleSidebarSelect]);

  const handleToggleProjects =
    useCallback((): void => {
      handleSidebarSelect('projects');
    }, [handleSidebarSelect]);

  const handleSelectRecentChat =
    useCallback(
      (chatId: string): void => {
        projectNavigation.current += 1;
        selectChat(chatId);

        /*
         * Saved chats use the same conversation screen.
         */
        setActiveItem('new-chat');
      },
      [selectChat],
    );

  const openNotifiedChat = useRef<(notice: { chatId: string; noticeId: string }) => void>(() => undefined);
  openNotifiedChat.current = ({ chatId, noticeId }) => {
    if (chatTitles.has(chatId)) handleSelectRecentChat(chatId);
    dismissNotice(noticeId);
  };
  useEffect(() => {
    if (!isTauri()) return;
    const subscription = listen<{ chatId: string; noticeId: string }>(OPEN_NOTIFIED_CHAT_EVENT, ({ payload }) => {
      openNotifiedChat.current(payload);
    });
    void subscription.catch((error) => console.warn('[Chat notifications] Could not subscribe:', error));
    return () => { void subscription.then((unlisten) => unlisten()).catch(() => undefined); };
  }, []);

  const handleEnsureChat =
    useCallback(
      async (
        firstMessage: string,
        projectPath: string,
        initialHistory?: ChatMessage[],
        attachments?: ChatMessage['attachments'],
        originChatId?: string | null,
      ): Promise<EnsureChatResult> => {
        /*
         * Use exactly the project path resolved by the caller.
         *
         * Never fall back to the last selected default project path:
         * a chat without a project must stay project-less so project
         * skills are never loaded from a stale project directory.
         */
        const effectiveProjectPath =
          projectPath.trim();

        const result =
          await ensureChat(
            firstMessage,
            effectiveProjectPath,
            initialHistory ?? [],
            attachments ?? [],
            originChatId ?? null,
            () => {
              const view = viewRef.current;
              return (view.activeItem === 'new-chat' || view.activeItem === 'chats' || view.activeItem === 'projects') &&
                normalizeProjectPath(view.currentProjectPath) === normalizeProjectPath(effectiveProjectPath);
            },
          );

        return result;
      },
      [
        ensureChat,
      ],
    );

  const handleDeleteChat =
    useCallback(
      (chatId: string): void => {
        if (isChatRunActive(chatId)) throw new Error('Stop this chat before deleting it.');
        deleteChat(chatId);

        if (chatId === activeChatId) {
          setActiveItem('new-chat');
        }
      },
      [
        activeChatId,
        deleteChat,
      ],
    );

  useEffect(() => attachDesktopWorkspace({
    chats: () => chats,
    projects: () => projectWorkspaces,
    openChat: handleSelectRecentChat,
    newChat: handleStartNormalChat,
    renameChat,
    deleteChat: handleDeleteChat,
    openProject: async path => {
      if (!(await stat(path)).isDirectory) throw new Error('Choose an existing project folder');
      await handleOpenProject(path);
    },
    createProject: handleCreateProject,
    updateProject: (path, name, description) => setProjectWorkspaces(current =>
      upsertProjectWorkspace(current, { path, name, description })),
    deleteProject: handleDeleteProject,
    closeProject: handleExitProject,
    navigate: page => {
      if (!CHAT_PAGE_ITEMS.includes(page as ChatSidebarItemId)) throw new Error('Unknown Mocu page: ' + page);
      handleSidebarSelect(page as ChatSidebarItemId);
    },
    openApp: async id => {
      if (!(await scanInstalledExtensions()).some(item => item.manifest.id === id && item.manifest.app)) {
        throw new Error('Installed extension app not found');
      }
      setDesktopApp({ id });
      handleSidebarSelect('app');
    },
  }), [chats, projectWorkspaces, handleSelectRecentChat, handleStartNormalChat, renameChat,
    handleDeleteChat, handleOpenProject, handleCreateProject, handleDeleteProject, handleExitProject, handleSidebarSelect]);

  const renderConversation = () => (
      <div className="chat-conversation-main">

        <ChatBox
          onOpenServer={()=>handleSidebarSelect('server')}
          key={activeChatId ?? currentProjectPath}
          chatId={activeChatId}
          initialDraft={pluginChatDraft}
          onInitialDraftUsed={clearPluginChatDraft}
          messages={
            activeChat?.messages ?? []
          }
          agentName="Mocu"
          projectChat={hasProjectFolder}
          projectPath={
            currentProjectPath
          }
          projectDescription={
            projectWorkspaces.find((project) => normalizeProjectPath(project.path) === normalizeProjectPath(currentProjectPath))?.description ?? ''
          }
          onEnsureChat={
            handleEnsureChat
          }
          onAppendMessage={
            appendMessage
          }
          onReplaceMessage={replaceMessage}
          onUpdateMessageToolActivities={updateMessageToolActivities}
          onUpdateMessagePostResponseWarnings={updateMessagePostResponseWarnings}
        />
      </div>
  );

  const renderMainContent = () => {
    switch (activeItem) {
      case 'home':
        return (
          <ProjectLanding
            chats={regularChats}
            projects={projectWorkspaces}
            onStartChat={handleStartNormalChat}
            onSelectChat={handleSelectRecentChat}
            onOpenProject={handleOpenProject}
            onCreateProject={handleCreateProject}
          />
        );

      case 'skills':
        /*
         * Skills are always loaded from the global folder:
         *
         * BaseDirectory.AppData/skills/<skill-folder>/SKILL.md
         */
        return <SkillsPage />;

      case 'triggers':return <Triggers/>;
      case 'schedule':
        return <SchedulePage />;

      case 'docs':
        return <DocsPage />;

      case 'notes':
        return <NotesPage />;

      case 'extensions':
        return (
          <ExtensionsPage />
        );

      case 'mcp':
        return (
          <McpPage onFindInChat={handleFindPlugin} />
        );

      case 'app':
        return <ExtensionAppsPage requestedApp={desktopApp} onOpenRequested={() => setDesktopApp(undefined)}
          onBrowseExtensions={() => handleSidebarSelect('extensions')} />;

      case 'build':
        return <BuildPage onOpenServer={()=>handleSidebarSelect('server')} />;

      case 'server':
        return <ServerPage onOpenBuild={()=>handleSidebarSelect('build')} />;

      case 'agents':
        return <AgentsPage />;

      case 'settings':
        /*
         * Real settings page. It renders inside the chat window;
         * there is no separate settings window anymore.
         */
        return (
          <Settings
            onOpenServer={()=>handleSidebarSelect('server')}
            onClose={() => {
              setActiveItem('new-chat');
              setIsChatsOpen(false);
              setIsProjectsOpen(false);
            }}
          />
        );

      case 'new-chat':
      case 'chats':
      case 'projects':
      default:
        return renderConversation();
    }
  };

  return (
    <div className="chat-page">
      <ChatSidebar
        activeItem={activeItem}
        activeChatId={activeChatId}
        isChatsOpen={isChatsOpen}
        isProjectsOpen={
          isProjectsOpen
        }
        hasProjectFolder={
          hasProjectFolder
        }
        activeProjectPath={currentProjectPath}
        chats={regularChats}
        searchableChats={recentChats}
        projects={projectWorkspaces}
        onSelectProject={(path) => void handleOpenProject(path)}
        onDeleteProject={handleDeleteProject}
        onSelect={
          handleSidebarSelect
        }
        onSelectChat={
          handleSelectRecentChat
        }
        onToggleChats={
          handleToggleChats
        }
        onToggleProjects={
          handleToggleProjects
        }
        onDeleteChat={
          handleDeleteChat
        }
        onRenameChat={
          renameChat
        }
        onRenameProject={renameProject}
      />

      <main className="chat-main">
        <ChatRunNotices
          notices={notices.filter((notice) => chatTitles.has(notice.chatId))}
          onOpen={(notice) => {
            handleSelectRecentChat(notice.chatId);
            dismissNotice(notice.id);
          }}
          onDismiss={dismissNotice}
        />
        {scheduleNotice ? (
          <div
            className={`chat-schedule-notice chat-schedule-notice-${scheduleNotice.kind} ${scheduleNotice.status === 'failed' ? 'chat-schedule-notice-failed' : ''}`}
            role="status"
          >
            <span className="chat-schedule-notice-icon" aria-hidden="true">
              {scheduleNotice.kind === 'agent' ? <Bot size={17} /> : <BellRing size={17} />}
            </span>
            <span className="chat-schedule-notice-copy">
              <strong>
                {scheduleNotice.kind === 'agent'
                  ? scheduleNotice.status === 'failed'
                    ? 'Scheduled agent failed'
                    : 'Scheduled agent completed'
                  : scheduleNotice.kind==='trigger'?'Trigger activity':'Scheduled reminder'}
              </strong>
              <span>
                <b>{scheduleNotice.title}</b>
                {scheduleNotice.message ? ` — ${scheduleNotice.message}` : ''}
              </span>
            </span>
            <button
              type="button"
              className="chat-schedule-notice-close"
              onClick={() => setScheduleNotice(null)}
              aria-label="Dismiss schedule notification"
              title="Dismiss"
            >
              <X size={15} />
            </button>
          </div>
        ) : null}
        {renderMainContent()}
      </main>

      {/*
       * Floating mini Mocu cube (black cube with eyes and mouth).
       * Shown only on the home page (ProjectLanding) — not on the
       * other tabs. Clicking it toggles the full Mocu avatar window.
       */}
      {activeItem === 'home' ? <MocuMiniCube /> : null}
    </div>
  );
}

export default ChatPage;
