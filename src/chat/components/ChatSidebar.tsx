import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  Activity, Zap, LayoutGrid, CalendarDays, BookOpen, StickyNote, Star, Puzzle, Cable, Bot, AppWindow,
  GitBranch,
  Server,
  AlertTriangle,
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Folder,
  FolderOpen,
  MessageSquare,
  Search,
  Square,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { createPortal } from 'react-dom';

import type { RecentChat } from '../types/chat';
import { normalizeProjectPath, type ProjectWorkspace } from '../services/projectWorkspaces';
import { useRunningChatIds } from '../services/chatRuns';
import { getPendingAskUserQuestion, subscribeToAskUserQuestions } from '../../services/ai/tools/ask-user-tool';
import { ChatDeleteDialog } from './ChatDeleteDialog';
import { cancelServerRun,useServerStatus } from '../../runtime/desktop/server-status';
import {isActiveServerRun,type ServerRunSummary} from '../../runtime/contracts/server-status';
import {remoteRunChat} from '../../runtime/desktop/remote-sync';
import type {Connection} from '../../runtime/sync/connection';

export type ChatSidebarItemId =
  | 'home'
  | 'new-chat'
  | 'chats'
  | 'projects'
  | 'skills'
  | 'triggers'
  | 'schedule'
  | 'docs'
  | 'notes'
  | 'extensions'
  | 'mcp'
  | 'agents'
  | 'build'
  | 'server'
  | 'app'
  | 'settings';

type ChatSidebarProps = {
  activeItem: ChatSidebarItemId;
  activeChatId: string | null;
  isChatsOpen: boolean;
  isProjectsOpen: boolean;
  hasProjectFolder: boolean;
  activeProjectPath: string;
  chats: RecentChat[];
  searchableChats: Array<RecentChat & { projectPath?: string }>;
  projects: ProjectWorkspace[];
  onSelect: (item: ChatSidebarItemId) => void;
  onSelectChat: (chatId: string) => void;
  onSelectProject: (path: string) => void;
  onDeleteProject: (path: string, deleteFolder: boolean) => Promise<void>;
  onToggleChats: () => void;
  onToggleProjects: () => void;
  onDeleteChat?: (chatId: string) => void | Promise<void>;
  onRenameChat: (chatId: string, title: string) => void;
  onRenameProject: (path: string, title: string) => void;
};

type NavButtonProps = {
  icon: ReactNode;
  label: string;
  accessibleLabel?: string;
  active?: boolean;
  expanded?: boolean;
  primary?: boolean;
  endIcon?: ReactNode;
  onClick: () => void;
};

function NavButton({
  icon,
  label,
  accessibleLabel = label,
  active = false,
  expanded,
  primary = false,
  endIcon,
  onClick,
}: NavButtonProps) {
  return (
    <button
      type="button"
      className={`chat-sidebar-item${active ? ' chat-sidebar-item-active' : ''}${primary ? ' chat-sidebar-item-primary' : ''}`}
      aria-label={accessibleLabel}
      title={accessibleLabel}
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      aria-expanded={expanded}
    >
      <span
        className="chat-sidebar-item-icon"
        aria-hidden="true"
      >
        {icon}
      </span>

      <span className="chat-sidebar-item-label">
        {label}
      </span>

      {endIcon ? (
        <span
          className="chat-sidebar-item-end-icon"
          aria-hidden="true"
        >
          {endIcon}
        </span>
      ) : null}
    </button>
  );
}

/* Renders the saved conversations under the Chats accordion. */
type ChatListProps = {
  chats: RecentChat[];
  activeChatId: string | null;
  emptyLabel: string;
  onSelectChat: (chatId: string) => void;
  onDeleteChat: (
    chatId: string,
    chatTitle: string,
  ) => void | Promise<void>;
  onRenameChat: (chatId: string, title: string) => void;
  kind?: 'chat' | 'project';
};

function ChatList({
  chats,
  activeChatId,
  emptyLabel,
  onSelectChat,
  onDeleteChat,
  onRenameChat,
  kind = 'chat',
}: ChatListProps) {
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  /*
   * Chats whose agent is currently running in the background. Each chat
   * shows a small live dot, so conversations working in parallel are
   * visible at a glance even while another chat is open.
   */
  const runningChatIds = useRunningChatIds();

  const startRenaming = (chatId: string, title: string) => {
    setEditingChatId(chatId);
    setEditingTitle(title);
  };

  const cancelRenaming = () => {
    setEditingChatId(null);
    setEditingTitle('');
  };

  const saveRename = (chatId: string) => {
    const title = editingTitle.replace(/\s+/g, ' ').trim();
    if (!title) return;
    onRenameChat(chatId, title);
    cancelRenaming();
  };
  if (chats.length === 0) {
    return (
      <p className="chat-sidebar-chats-empty">
        {emptyLabel}
      </p>
    );
  }

  return (
    <>
      {chats.map((chat) => (
        <div
          key={chat.id}
          className={`chat-sidebar-chat-item ${
            activeChatId === chat.id
              ? 'chat-sidebar-chat-item-active'
              : ''
          }`}
        >
          {editingChatId === chat.id ? (
            <form
              className="chat-sidebar-chat-edit-form"
              onSubmit={(event) => {
                event.preventDefault();
                saveRename(chat.id);
              }}
            >
              <input
                autoFocus
                className="chat-sidebar-chat-edit-input"
                value={editingTitle}
                onChange={(event) => setEditingTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    cancelRenaming();
                  }
                }}
                aria-label={`Rename ${chat.title}`}
                maxLength={120}
              />
              <span className="chat-sidebar-chat-edit-actions">
                <button
                  type="submit"
                  className="chat-sidebar-chat-action chat-sidebar-chat-action-save"
                  disabled={!editingTitle.trim()}
                  aria-label={`Save ${kind} name`}
                  title="Save"
                >
                  <Check size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="chat-sidebar-chat-action"
                  onClick={cancelRenaming}
                  aria-label="Cancel renaming"
                  title="Cancel"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </span>
            </form>
          ) : (
            <>
              <button
                type="button"
                className="chat-sidebar-chat-open"
                onClick={() => onSelectChat(chat.id)}
                title={chat.title}
                aria-current={
                  activeChatId === chat.id
                    ? 'page'
                    : undefined
                }
              >
                {kind === 'chat' && runningChatIds.includes(chat.id) ? (
                  <span
                    className="chat-sidebar-chat-running"
                    aria-hidden="true"
                    title="Mocu is still working on this chat"
                  />
                ) : null}
                {kind === 'project' ? <Folder size={14} aria-hidden="true" /> : <MessageSquare size={13} aria-hidden="true" />}
                <span className="chat-sidebar-chat-title">{chat.title}</span>
              </button>

              <span className="chat-sidebar-chat-actions">
                <button
                  type="button"
                  className="chat-sidebar-chat-action"
                  onClick={() => startRenaming(chat.id, chat.title)}
                  aria-label={`Rename ${chat.title}`}
                  title={`Rename ${kind}`}
                >
                  <Pencil size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="chat-sidebar-chat-action chat-sidebar-chat-delete"
                  onClick={() => void onDeleteChat(chat.id, chat.title)}
                  aria-label={`Delete ${chat.title}`}
                  title={kind === 'project' ? 'Remove project' : 'Delete chat'}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </span>
            </>
          )}
        </div>
      ))}
    </>
  );
}

function ProjectDeleteDialog({
  project,
  onCancel,
  onConfirm,
}: {
  project: ProjectWorkspace;
  onCancel: () => void;
  onConfirm: (deleteFolder: boolean) => Promise<void>;
}) {
  const [deleteFolder, setDeleteFolder] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    cancelButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isDeleting) {
        event.preventDefault();
        onCancel();
        return;
      }

      if (event.key === 'Tab') {
        if (isDeleting) {
          event.preventDefault();
          return;
        }

        const buttons = dialogRef.current?.querySelectorAll<HTMLButtonElement>(
          'button:not([disabled])',
        );
        if (!buttons?.length) return;

        const firstButton = buttons[0];
        const lastButton = buttons[buttons.length - 1];
        if (event.shiftKey && document.activeElement === firstButton) {
          event.preventDefault();
          lastButton.focus();
        } else if (!event.shiftKey && document.activeElement === lastButton) {
          event.preventDefault();
          firstButton.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDeleting, onCancel]);

  const handleConfirm = async () => {
    setIsDeleting(true);
    setDeleteError('');
    try {
      await onConfirm(deleteFolder);
    } catch (error) {
      console.error('[Projects] Failed to remove project:', error);
      setDeleteError(
        error instanceof Error ? error.message : 'Could not remove the project.',
      );
      setIsDeleting(false);
    }
  };

  return createPortal(
    <div
      className="project-delete-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isDeleting) onCancel();
      }}
    >
      <section
        ref={dialogRef}
        className="project-delete-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="project-delete-title"
        aria-describedby="project-delete-description"
      >
        <button
          type="button"
          className="project-delete-close"
          onClick={onCancel}
          aria-label="Cancel project removal"
          disabled={isDeleting}
        >
          <X size={17} aria-hidden="true" />
        </button>

        <div className="project-delete-icon" aria-hidden="true">
          <AlertTriangle size={21} />
        </div>
        <p className="project-delete-eyebrow">PROJECT REMOVAL</p>
        <h2 id="project-delete-title">Remove {project.name}?</h2>
        <p className="project-delete-description" id="project-delete-description">
          This removes the project and its saved Mocu conversation data. You can
          also choose to permanently delete the project folder below.
        </p>

        <div className="project-delete-summary">
          <span className="project-delete-folder-icon" aria-hidden="true">
            <FolderOpen size={17} />
          </span>
          <span className="project-delete-project-copy">
            <strong>{project.name}</strong>
            <small title={project.path}>{project.path}</small>
          </span>
        </div>

        <div className="project-delete-notice">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>The saved Mocu conversation cannot be restored after removal.</span>
        </div>

        <label
          className={`project-delete-folder-option ${
            deleteFolder ? 'project-delete-folder-option-checked' : ''
          }`}
        >
          <input
            type="checkbox"
            checked={deleteFolder}
            onChange={(event) => setDeleteFolder(event.target.checked)}
            disabled={isDeleting}
          />
          <span className="project-delete-folder-option-copy">
            <strong>Also delete the project folder</strong>
            <small>Permanently remove its files from your device.</small>
          </span>
        </label>

        {deleteFolder ? (
          <div className="project-delete-folder-warning">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>
              This permanently deletes the folder and everything inside it:
              <strong title={project.path}>{project.path}</strong>
            </span>
          </div>
        ) : null}

        {deleteError ? (
          <p className="project-delete-error" role="alert">{deleteError}</p>
        ) : null}

        <footer className="project-delete-actions">
          <button
            ref={cancelButtonRef}
            type="button"
            className="project-delete-cancel"
            onClick={onCancel}
            disabled={isDeleting}
          >
            Keep project
          </button>
          <button
            type="button"
            className="project-delete-confirm"
            onClick={() => void handleConfirm()}
            disabled={isDeleting}
          >
            <Trash2 size={15} aria-hidden="true" />
            {isDeleting
              ? 'Removing…'
              : deleteFolder
                ? 'Delete folder & project'
                : 'Remove project'}
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}

function ProjectList({
  projects,
  activeProjectPath,
  onRenameProject,
  onSelectProject,
  onDeleteProject,
}: {
  projects: ProjectWorkspace[];
  activeProjectPath: string;
  onRenameProject: (path: string, title: string) => void;
  onSelectProject: (path: string) => void;
  onDeleteProject: (path: string, deleteFolder: boolean) => Promise<void>;
}) {
  const [projectToDelete, setProjectToDelete] = useState<
    ProjectWorkspace | null
  >(null);

  const cancelProjectRemoval = useCallback(() => {
    setProjectToDelete(null);
  }, []);

  const confirmProjectRemoval = useCallback(
    async (deleteFolder: boolean) => {
      if (!projectToDelete) return;
      await onDeleteProject(projectToDelete.path, deleteFolder);
      setProjectToDelete(null);
    },
    [onDeleteProject, projectToDelete],
  );

  if (projects.length === 0) {
    return <p className="chat-sidebar-chats-empty">No projects yet</p>;
  }

  return (
    <>
      <ChatList
        kind="project"
        chats={projects.map((project) => ({ id: project.path, title: project.name }))}
        activeChatId={projects.find((project) => normalizeProjectPath(project.path) === normalizeProjectPath(activeProjectPath))?.path ?? null}
        emptyLabel="No projects yet"
        onSelectChat={onSelectProject}
        onRenameChat={onRenameProject}
        onDeleteChat={(path) => setProjectToDelete(projects.find((project) => project.path === path) ?? null)}
      />
      {projectToDelete ? (
        <ProjectDeleteDialog
          project={projectToDelete}
          onCancel={cancelProjectRemoval}
          onConfirm={confirmProjectRemoval}
        />
      ) : null}
    </>
  );
}

function ActiveChatRow({ chat, projectName, selected, onOpen }: {
  chat: RecentChat;
  projectName?: string;
  selected: boolean;
  onOpen: () => void;
}) {
  const waiting = useSyncExternalStore(subscribeToAskUserQuestions, () => Boolean(getPendingAskUserQuestion(chat.id)));
  return (
    <button type="button" className="chat-sidebar-active-run" aria-current={selected ? 'page' : undefined} onClick={onOpen}>
      {waiting
        ? <CircleHelp className="chat-sidebar-run-waiting" size={15} aria-hidden="true" />
        : <span className="chat-sidebar-chat-running" aria-hidden="true" />}
      <span className="chat-sidebar-active-run-copy">
        <strong title={chat.title}>{chat.title}</strong>
        <small>{waiting ? 'Needs your reply' : 'Working'}{projectName && ` · ${projectName}`}</small>
      </span>
    </button>
  );
}

function ActiveServerRunRow({run,profile,connected,worker,onOpen}:{run:ServerRunSummary;profile:Connection;connected:boolean;worker:string;onOpen:()=>void}){
  const [cancelling,setCancelling]=useState(false);
  const [error,setError]=useState('');
  const state=run.status==='waiting_approval'?'Awaiting approval':run.status==='queued'?'Queued':'Running';
  async function cancel(){
    setCancelling(true);setError('');
    try{await cancelServerRun(profile,run.id);}catch(error){setError(String(error));}finally{setCancelling(false);}
  }
  return <div className="chat-sidebar-remote-run">
    <div className="chat-sidebar-remote-run-row">
      <button type="button" className="chat-sidebar-active-run" onClick={onOpen} title={run.title}>
        <Server size={15} aria-hidden="true"/>
        <span className="chat-sidebar-active-run-copy"><strong>{run.agentName??run.title}</strong><small>{cancelling?'Cancelling…':`${connected?'':'Last known · '}${state} · ${worker}${run.agentToolCalls?` · ${run.agentToolCalls} tools`:''}`}</small>{run.agentName&&<small title={run.title}>{run.title}</small>}</span>
      </button>
      <button type="button" className="chat-sidebar-remote-stop" title="Cancel server task" aria-label={`Cancel ${run.title}`} disabled={!connected||cancelling} onClick={()=>void cancel()}><Square size={13} fill="currentColor"/></button>
    </div>
    {error&&<small className="chat-sidebar-remote-error" role="alert">{error}</small>}
  </div>;
}

export function ChatSidebar({
  activeItem,
  activeChatId,
  isChatsOpen,
  isProjectsOpen,
  hasProjectFolder,
  activeProjectPath,
  chats,
  searchableChats,
  projects,
  onSelect,
  onSelectChat,
  onSelectProject,
  onDeleteProject,
  onToggleChats,
  onToggleProjects,
  onDeleteChat,
  onRenameChat,
  onRenameProject,
}: ChatSidebarProps) {
  const serverStatus=useServerStatus();
  /*
   * Deleting a chat opens the custom confirmation dialog instead of
   * the native Tauri confirm box, so destructive actions share the
   * same visual language as the project removal dialog.
   */
  const [chatToDelete, setChatToDelete] = useState<{
    id: string;
    title: string;
    isActive: boolean;
  } | null>(null);
  const [isCollapsed, setIsCollapsed] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 720px)').matches,
  );
  const searchDialog = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeRunsOpen, setActiveRunsOpen] = useState(true);
  const [morePosition, setMorePosition] = useState<{top:number;left:number}>();
  const moreAnchor = useRef<HTMLDivElement>(null);
  const morePanel = useRef<HTMLDivElement>(null);
  const moreActive = ['triggers','schedule','skills','docs','notes','extensions','mcp','agents','app'].includes(activeItem);
  useEffect(() => {
    if (!morePosition) return;
    morePanel.current?.querySelector('button')?.focus();
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setMorePosition(undefined); moreAnchor.current?.querySelector('button')?.focus(); }
    };
    const resize = () => setMorePosition(undefined);
    window.addEventListener('keydown', close);
    window.addEventListener('resize', resize);
    return () => { window.removeEventListener('keydown', close); window.removeEventListener('resize', resize); };
  }, [morePosition]);
  const runningChatIds = useRunningChatIds();
  const runningChats: ChatSidebarProps['searchableChats'] = runningChatIds.map((id) =>
    searchableChats.find((chat) => chat.id === id) ?? { id, title: 'Untitled chat' });
  const serverRuns=(serverStatus.status?.runs??[]).filter(run=>isActiveServerRun(run.status));
  const activeCount=runningChats.length+serverRuns.length;
  const normalizedSearch = searchQuery.trim().toLocaleLowerCase();
  const matchingChats = searchableChats.filter(({ title }) => title.toLocaleLowerCase().includes(normalizedSearch));

  const openChatSearch = useCallback(() => {
    const dialog = searchDialog.current;
    if (!dialog || dialog.open) return;
    setSearchQuery('');
    dialog.showModal();
    searchInput.current?.focus();
  }, []);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      openChatSearch();
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [openChatSearch]);

  const openSearchResult = (chatId: string) => {
    searchDialog.current?.close();
    onSelectChat(chatId);
  };

  const handleDeleteChat = useCallback(
    (chatId: string, chatTitle: string) => {
      if (!onDeleteChat) {
        return;
      }

      setChatToDelete({
        id: chatId,
        title: chatTitle,
        isActive: chatId === activeChatId,
      });
    },
    [activeChatId, onDeleteChat],
  );

  const cancelChatDeletion = useCallback(() => {
    setChatToDelete(null);
  }, []);

  const confirmChatDeletion = useCallback(async () => {
    if (!chatToDelete) return;
    await onDeleteChat?.(chatToDelete.id);
    setChatToDelete(null);
  }, [chatToDelete, onDeleteChat]);

  /*
   * The active section between Chats and Projects follows the current
   * conversation: when a project folder is selected the Projects tab
   * is highlighted, otherwise the Chats tab remains highlighted.
   */
  const isProjectFolderActive =
    activeItem === 'new-chat' && hasProjectFolder;

  /*
   * The Chats tab is active while its accordion is open or when the
   * current new conversation has no selected project folder.
   */
  const isChatsButtonActive =
    isChatsOpen ||
    (activeItem === 'new-chat' && !hasProjectFolder);

  /*
   * The Projects tab is active while its accordion is open or when the
   * current new conversation has a selected project folder.
   */
  const isProjectsButtonActive =
    isProjectsOpen || isProjectFolderActive;

  return (
    <aside
      className={`chat-sidebar ${isCollapsed ? 'chat-sidebar-collapsed' : ''}`}
    >
      <div className="chat-sidebar-top">
        <button
          type="button"
          className="chat-sidebar-brand"
          onClick={() => onSelect('home')}
          aria-label="Mocu home"
        >
          <span className="chat-sidebar-logo"><Box size={18} aria-hidden="true" /></span>

          <span className="chat-sidebar-brand-name">
            Mocu
          </span>
        </button>

        <button
          type="button"
          className="chat-sidebar-icon-button chat-sidebar-collapse-toggle"
          onClick={() => setIsCollapsed((collapsed) => !collapsed)}
          aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!isCollapsed}
        >
          {isCollapsed ? (
            <ChevronRight size={16} aria-hidden="true" />
          ) : (
            <ChevronLeft size={16} aria-hidden="true" />
          )}
        </button>
      </div>

      <nav
        className="chat-sidebar-main-nav"
        aria-label="Main navigation"
      >
        <NavButton
          label="New chat"
          primary
          active={
            activeItem === 'new-chat' &&
            activeChatId === null
          }
          onClick={() => onSelect('new-chat')}
          icon={
            <svg
              viewBox="0 0 24 24"
              width="16"
              height="16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
          }
        />

        <NavButton
          label="Home"
          active={activeItem === 'home'}
          onClick={() => onSelect('home')}
          icon={
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m3 10 9-7 9 7" />
              <path d="M5 9v11h14V9M9 20v-7h6v7" />
            </svg>
          }
        />

        <NavButton label="Build" icon={<GitBranch size={16}/>} active={activeItem==='build'} onClick={()=>onSelect('build')}/>
        <NavButton label="Server" icon={<Server size={16}/>} active={activeItem==='server'} onClick={()=>onSelect('server')}
          accessibleLabel={`Server${serverStatus.profile?serverStatus.connection==='connected'?', connected':serverStatus.connection==='update-required'?', update available':', connecting or unavailable':''}`}
          endIcon={serverStatus.profile?<span className={`server-nav-dot server-nav-dot--${serverStatus.connection}`} title={serverStatus.connection}/>:undefined}/>
        <div ref={moreAnchor} className="chat-sidebar-more-anchor">
          <NavButton label="More" icon={<LayoutGrid size={16}/>} active={moreActive} expanded={!!morePosition}
            endIcon={<ChevronRight size={14}/>} onClick={()=>{
              if(morePosition){setMorePosition(undefined);return;}
              const rect=moreAnchor.current?.getBoundingClientRect();
              if(rect)setMorePosition({left:Math.max(8,Math.min(rect.right+8,window.innerWidth-256)),top:Math.max(8,Math.min(rect.top,window.innerHeight-410))});
            }}/>
        </div>
        {morePosition && createPortal(<>
          <div className="chat-sidebar-more-backdrop" onClick={()=>setMorePosition(undefined)}/>
          <div ref={morePanel} className="chat-sidebar-more-panel" style={{...morePosition,maxHeight:window.innerHeight-morePosition.top-8}} role="group" aria-label="More navigation">
            {([
              ['Automation', [['schedule','Schedule',CalendarDays],['triggers','Triggers',Zap]]],
              ['Workspace', [['agents','Agents',Bot],['skills','Skills',Star],['docs','Docs',BookOpen],['notes','Notes',StickyNote]]],
              ['Integrations', [['extensions','Extensions',Puzzle],['mcp','Plugins',Cable],['app','Apps',AppWindow]]],
            ] as const).map(([title,items])=><section key={title}>
              <h3>{title}</h3>
              {items.map(([id,label,Icon])=><NavButton key={id} label={label} icon={<Icon size={16}/>} active={activeItem===id}
                onClick={()=>{setMorePosition(undefined);onSelect(id);}}/>)}
            </section>)}
          </div>
        </>,document.body)}
        <div className="chat-sidebar-history-divider"/>
        <div className="chat-sidebar-chats-group chat-sidebar-active-group">
          <NavButton
            label="In progress"
            accessibleLabel={`In progress (${activeCount} active tasks)`}
            expanded={!isCollapsed && activeRunsOpen}
            icon={<Activity size={17} aria-hidden="true" />}
            endIcon={<span className="chat-sidebar-active-total">{activeCount}</span>}
            onClick={() => {
              if (isCollapsed) {
                setIsCollapsed(false);
                setActiveRunsOpen(true);
              } else {
                setActiveRunsOpen((open) => !open);
              }
            }}
          />
          {!isCollapsed && activeRunsOpen && activeCount > 0 && (
            <div className="chat-sidebar-chats-list chat-sidebar-active-list">
              {runningChats.map((chat) => (
                <ActiveChatRow
                  key={chat.id}
                  chat={chat}
                  projectName={chat.projectPath ? projects.find((project) =>
                    normalizeProjectPath(project.path) === normalizeProjectPath(chat.projectPath ?? ''),
                  )?.name : undefined}
                  selected={activeChatId === chat.id}
                  onOpen={() => onSelectChat(chat.id)}
                />
              ))}
              {serverStatus.profile&&serverRuns.map(run=><ActiveServerRunRow key={run.id} run={run} profile={serverStatus.profile!} connected={serverStatus.connection==='connected'} worker={serverStatus.status?.workers.find(item=>item.id===run.worker)?.kind==='desktop'?'PC backup':'Server'} onOpen={()=>{
                const chat=remoteRunChat(run.id,serverStatus.profile!);
                if(chat&&searchableChats.some(item=>item.id===chat))onSelectChat(chat);else onSelect('server');
              }}/>)}
            </div>
          )}
        </div>

        <div className="chat-sidebar-chats-group">
          <NavButton
            label="Projects"
            active={isProjectsButtonActive}
            expanded={isProjectsOpen}
            onClick={() => {
              setIsCollapsed(false);
              if (!isCollapsed || !isProjectsOpen) onToggleProjects();
            }}
            endIcon={
              <svg
                className={`chat-sidebar-chevron ${
                  isProjectsOpen
                    ? 'chat-sidebar-chevron--open'
                    : ''
                }`}
                viewBox="0 0 24 24"
                width="15"
                height="15"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            }
            icon={
              <svg
                viewBox="0 0 24 24"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
              </svg>
            }
          />

          {isProjectsOpen ? (
            <div className="chat-sidebar-chats-list">
              <ProjectList
                projects={projects}
                activeProjectPath={activeProjectPath}
                onRenameProject={onRenameProject}
                onSelectProject={onSelectProject}
                onDeleteProject={onDeleteProject}
              />
            </div>
          ) : null}
        </div>

        <div className="chat-sidebar-chats-group">
          <NavButton
            label="Recents"
            active={isChatsButtonActive}
            expanded={isChatsOpen}
            onClick={() => {
              setIsCollapsed(false);
              if (!isCollapsed || !isChatsOpen) onToggleChats();
            }}
            endIcon={
              <svg
                className={`chat-sidebar-chevron ${
                  isChatsOpen
                    ? 'chat-sidebar-chevron--open'
                    : ''
                }`}
                viewBox="0 0 24 24"
                width="15"
                height="15"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            }
            icon={
              <svg
                viewBox="0 0 24 24"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            }
          />

          {isChatsOpen ? (
            <div className="chat-sidebar-chats-list">
              <ChatList
                chats={chats}
                activeChatId={activeChatId}
                emptyLabel="No conversations yet"
                onSelectChat={onSelectChat}
                onDeleteChat={handleDeleteChat}
                onRenameChat={onRenameChat}
              />
            </div>
          ) : null}
        </div>

      </nav>

      <div className="chat-sidebar-footer">
        <NavButton
          label="Settings"
          active={activeItem === 'settings'}
          onClick={() => onSelect('settings')}
          icon={
            <svg
              viewBox="0 0 24 24"
              width="16"
              height="16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="3" />

              <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2 2-.06-.06A1.7 1.7 0 0 0 15.86 18a1.7 1.7 0 0 0-1.02 1.56V20h-2.8v-.44A1.7 1.7 0 0 0 11.02 18a1.7 1.7 0 0 0-1.88.34l-.06.06-2-2 .06-.06A1.7 1.7 0 0 0 8 15.86 1.7 1.7 0 0 0 6.44 14.84H6v-2.8h.44A1.7 1.7 0 0 0 8 11.02a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2-2 .06.06A1.7 1.7 0 0 0 11.54 8 1.7 1.7 0 0 0 12.56 6.44V6h2.8v.44A1.7 1.7 0 0 0 16.38 8a1.7 1.7 0 0 0 1.88-.34l.06-.06 2 2-.06.06A1.7 1.7 0 0 0 19.4 11.54a1.7 1.7 0 0 0 1.56 1.02H21v2.8h-.44A1.7 1.7 0 0 0 19.4 15z" />
            </svg>
          }
        />
      </div>

      <dialog
        ref={searchDialog}
        className="chat-search-dialog"
        aria-labelledby="chat-search-title"
        onClick={(event) => {
          if (event.target === event.currentTarget) searchDialog.current?.close();
        }}
      >
        <div className="chat-search-content">
          <header className="chat-search-header">
            <h2 id="chat-search-title">Search chats</h2>
            <button type="button" onClick={() => searchDialog.current?.close()} aria-label="Close search">
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <form onSubmit={(event) => {
            event.preventDefault();
            if (matchingChats[0]) openSearchResult(matchingChats[0].id);
          }}>
            <label className="chat-search-field">
              <Search size={18} aria-hidden="true" />
              <input
                ref={searchInput}
                type="search"
                aria-label="Search by chat title"
                placeholder="Search by title"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </label>
          </form>
          <div className="chat-search-results">
            {matchingChats.length ? matchingChats.map((chat) => (
              <button type="button" key={chat.id} onClick={() => openSearchResult(chat.id)}>
                <MessageSquare size={16} aria-hidden="true" />
                <span>{chat.title}</span>
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            )) : (
              <p role="status">{searchQuery.trim() ? 'No matching chats' : 'No conversations yet'}</p>
            )}
          </div>
        </div>
      </dialog>

      {chatToDelete ? (
        <ChatDeleteDialog
          chatTitle={chatToDelete.title}
          isActive={chatToDelete.isActive}
          onCancel={cancelChatDeletion}
          onConfirm={confirmChatDeletion}
        />
      ) : null}
    </aside>
  );
}
