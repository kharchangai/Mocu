import { confirm } from '@tauri-apps/plugin-dialog';
import type { LiveServerState } from '../../runtime/desktop/server-status';
import { serverIntent, longTask, serverModelCapability, type ChatResources } from '../../runtime/desktop/dispatch';
import { readSettings } from '../../store';
import { chatSystems, systemSelection, type ChatSystem } from './chatSystems';
import { BUILD_SYSTEMS_CHANGED } from '../../build/storage';
import {
  Mic,
  Paperclip,
  Plus,
  Slash,
  Cloud,
  Brain,
  ArrowUp, ArrowUpRight, AtSign,
  LoaderCircle,
  Square,
  Blocks,
  Check,
  ChevronDown,
  RefreshCw,
  Server,
  Monitor,
  Search,
  X,
} from 'lucide-react';
import {
  useLayoutEffect,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { listAvailableSkills } from '../services/skillService';
import { listAvailableAgents } from '../agent/agent-loader';
import { scanInstalledExtensions } from '../../extensions/services/extension-scanner';
import { ExtensionInteractionCard } from '../../extensions/components/ExtensionInteractionCard';
import type { ExtensionInteraction } from '../../extensions/services/extension-interaction-store';
import { COMMANDS, CommandMenu } from './CommandMenu';
import {
  filterSkills,
  findActiveSlashCommand,
  type ActiveSlashCommand,
} from './skillMention';
import { filterExtensions } from './extensionMention';
import { filterMcpServers } from './mcpMention';
import type {
  AvailableSkill,
  SelectedSkill,
} from './skillTypes';
import type {
  AvailableExtension,
  SelectedExtension,
} from './extensionTypes';
import type {
  AvailableMcpServer,
  SelectedMcpServer,
} from './mcpTypes';
import {
  listMcpServers,
  subscribeToMcpManager,
} from '../../mcp/manager';
import { filterAgents } from './agentMention';
import { resolveSlashMentions } from './slashResourceResolver';
import { SlashMentionText } from './SlashMentionText';
import { ResourceToggleMenu } from './ResourceToggleMenu';
import {
  NEW_CHAT_RESOURCE_KEY,
  setChatResourceSelection,
  useChatResourceSelection,
} from '../services/chatResourceToggles';
import { autoConnectMcpServer } from '../services/pinnedMcpAutoConnect';
import type {
  AvailableAgent,
  SelectedAgent,
} from './agentTypes';
import {
  getMainAgentDefaultModel,
  fetchGatewayModels,
  listGatewayModels,
  modelSupportsImageInput,
  toChatGptCatalogModel,
} from '../../services/ai/model-catalog';
import type {
  GatewayModel,
  GatewayReasoningEffort,
} from '../../services/ai/model-catalog';
import { readDir, readFile } from '@tauri-apps/plugin-fs';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { CHATGPT_CONNECTION_CHANGED, getChatGptStatus } from '../../services/ai/chatgpt-account';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { join } from '@tauri-apps/api/path';
import { FileMentionMenu, type ProjectFileEntry } from './FileMentionMenu';
import {
  findActiveFileMention,
  splitFileMentionPath,
  searchProjectFilesRecursively, cachedDirectoryReader,
  type ActiveFileMention,
} from './fileMentionAutocomplete';
import { resolveFileMentions, type SelectedFileReference } from './fileMentionReferences';
import { getTextDirection } from './textDirection';
import { useSpeechRecorder, joinVoiceText } from './useSpeechRecorder';
import { imageFileFromBytes, prepareImageAttachments } from '../services/imageAttachments';
import type { ChatImageAttachment } from '../types/imageAttachment';
import './ChatInput.css';

export type SendOptions = {
  projectPath: string | null;
  selectedSkills: SelectedSkill[];
  selectedExtensions: SelectedExtension[];
  selectedMcpServers: SelectedMcpServer[];
  selectedBuildSystems?: string[];
  selectedAgent: SelectedAgent | null;
  selectedAgentNames?: string[];
  /*
   * Model override chosen with the model picker. It applies only to the
   * two main agents (chat agent and project agent); null means the
   * configured default model is used.
   */
  selectedModel: string | null;
  selectedReasoningEffort: GatewayReasoningEffort | null;
  fileReferences: SelectedFileReference[];
  imageAttachments: ChatImageAttachment[];
};

export type AskUserQuestion = {
  question: string;
  options: string[];
  toolCallId: string;
};

export type ChatInputProps = {
  value?: string;
  autoFocus?: boolean;
  chatId?: string | null;
  projectPath?: string;
  isLoading?: boolean;
  agentName?: string;
  modelLabel?: string;
  effortLabel?: string;
  askUserQuestion?: AskUserQuestion | null;
  onAskUserAnswer?: (toolCallId: string, answer: string) => void;
  onValueChange: (value: string) => void;
  onSend: (
    text: string,
    options: SendOptions,
  ) => void | Promise<void>;
  onStop?: () => void;
  /** True while an extension is awaiting a reply in this chat. */
  interactionActive?: boolean;
  interactionInputEnabled?: boolean;
  interactionInputPlaceholder?: string;
  onInteractionSend?: (text: string) => void | Promise<void>;
  interaction?: ExtensionInteraction | null;
  onInteractionChoose?: (actionId: string) => void;
  remoteExecution?: {
    selected: boolean;
    live?: boolean;
    connection: LiveServerState['connection'];
    managed: boolean;
    status: LiveServerState['status'];
    serverWorkerReady: boolean;
    preparing: boolean;
    onSelect: (server:boolean,live?:boolean)=>void | Promise<void>;
    onSend: (text:string,resources:ChatResources)=>Promise<void>;
    onOpenStatus: ()=>void;
  };
};

type CommandMenuMode = 'commands' | 'skills' | 'extensions' | 'agents' | 'mcp' | 'systems';

/*
 * Keys of a resource selection that identify the same resource. The
 * slash flow and the toggle flow may both activate one, so the merged
 * list sent to the agent must not contain duplicates.
 */
const mergeSkillByName = (
  selections: SendOptions['selectedSkills'],
): SendOptions['selectedSkills'] => {
  const seen = new Set<string>();

  return selections.filter((skill) => {
    if (seen.has(skill.name)) {
      return false;
    }

    seen.add(skill.name);

    return true;
  });
};

const mergeExtensionsById = (
  selections: SendOptions['selectedExtensions'],
): SendOptions['selectedExtensions'] => {
  const seen = new Set<string>();

  return selections.filter((extension) => {
    if (seen.has(extension.id)) {
      return false;
    }

    seen.add(extension.id);

    return true;
  });
};

const mergeMcpServersById = (
  selections: SendOptions['selectedMcpServers'],
): SendOptions['selectedMcpServers'] => {
  const seen = new Set<string>();

  return selections.filter((server) => {
    if (seen.has(server.id)) {
      return false;
    }

    seen.add(server.id);

    return true;
  });
};

export function ChatInput({
  value = '',
  autoFocus = false,
  chatId = null,
  projectPath = '',
  isLoading = false,
  askUserQuestion = null,
  onAskUserAnswer,
  agentName = 'Mocu',
  modelLabel = 'Mocu · Standard',
  effortLabel = 'Balanced',
  onValueChange,
  onSend,
  onStop,
  interactionActive = false,
  interactionInputEnabled = false,
  interactionInputPlaceholder,
  onInteractionSend,
  interaction = null,
  onInteractionChoose,
  remoteExecution,
}: ChatInputProps) {
  const remoteSelected=Boolean((remoteExecution?.selected||remoteExecution?.live)&&!interactionActive);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const attachmentAreaRef = useRef<HTMLDivElement | null>(null);
  const imageLoadRef = useRef({ generation: 0, busy: false });
  const highlightRef = useRef<HTMLDivElement | null>(null);
  const modelSelectorRef = useRef<HTMLDivElement | null>(null);
  const effortSelectorRef = useRef<HTMLDivElement | null>(null);

  /*
   * The element inside the highlight layer that receives the scroll
   * offset. The transform must sit on this inner element: putting it on
   * the clipping layer itself would move the clip box together with the
   * text, letting long pasted messages render outside the composer.
   */
  const highlightContentRef = useRef<HTMLDivElement | null>(null);

  /*
   * Ranges of mentions that were already chosen from the menu. While the
   * caret stays inside or after one of them the command menu stays closed,
   * so continuing to write does not reopen the chooser.
   */
  const settledMentionsRef = useRef<
    { start: number; end: number; text: string }[]
  >([]);

  const [availableSkills, setAvailableSkills] = useState<
    AvailableSkill[]
  >([]);

  const [availableExtensions, setAvailableExtensions] = useState<
    AvailableExtension[]
  >([]);

  const [availableAgents, setAvailableAgents] = useState<AvailableAgent[]>([]);

  const [availableMcpServers, setAvailableMcpServers] = useState<
    AvailableMcpServer[]
  >([]);

  const [activeCommand, setActiveCommand] =
    useState<ActiveSlashCommand | null>(null);
  const [activeFileMention, setActiveFileMention] =
    useState<ActiveFileMention | null>(null);
  const [selectedFileReferences, setSelectedFileReferences] =
    useState<SelectedFileReference[]>([]);
  const [imageAttachments, setImageAttachments] = useState<ChatImageAttachment[]>([]);
  const [isDraggingImages, setIsDraggingImages] = useState(false);
  const [isPreparingImages, setIsPreparingImages] = useState(false);
  const [fileMentionDirectory, setFileMentionDirectory] = useState('');
  const [projectEntries, setProjectEntries] = useState<ProjectFileEntry[]>([]);
  const [isLoadingProjectEntries, setIsLoadingProjectEntries] = useState(false);
  const [projectEntriesError, setProjectEntriesError] = useState<string | null>(null);
  const [selectedSkills, setSelectedSkills] = useState<
    SelectedSkill[]
  >([]);

  const [selectedExtensions, setSelectedExtensions] = useState<
    SelectedExtension[]
  >([]);

  const [selectedAgent, setSelectedAgent] = useState<SelectedAgent | null>(null);

  const [selectedMcpServers, setSelectedMcpServers] = useState<
    SelectedMcpServer[]
  >([]);

  /*
   * Gateway model metadata is loaded once so both the model picker and
   * model-specific reasoning controls can use the advertised capabilities.
   */
  const [localModels, setAvailableModels] = useState<
    GatewayModel[]
  >([]);

  const [isLoadingLocalModels, setIsLoadingModels] = useState(false);
  const [localModelsError, setModelsError] = useState<string | null>(null);
  const [isModelMenuOpen, setIsModelMenuOpen] = useState(false);
  const [modelSearchQuery, setModelSearchQuery] = useState('');
  const [defaultMainAgentModel, setDefaultMainAgentModel] = useState('');
  const [localUsesChatGpt, setUsesChatGpt] = useState(false);
  const [serverCatalog, setServerCatalog] = useState<{ defaultModel: string; models: GatewayModel[]; capabilities: Map<string,string> }>();
  const [isLoadingServerModels, setIsLoadingServerModels] = useState(false);
  const modelLoadVersion = useRef(0);
  const [isEffortMenuOpen, setIsEffortMenuOpen] = useState(false);

  /*
   * Resources the user toggled ON for this conversation. They are
   * stored outside React (persisted per chat) and are sent with every
   * message automatically, without a /mention in the text. The chat's
   * selected model is part of the same per-chat selection.
   */
  const pinnedResources = useChatResourceSelection(
    chatId ?? NEW_CHAT_RESOURCE_KEY,
  );

  /*
   * The model override of THIS conversation. Switching to another chat
   * remounts the composer, which reads that chat's own model; the
   * selection is never shared between conversations.
   */
  const usesChatGpt = !remoteSelected && localUsesChatGpt;
  const serverWorkers = remoteExecution?.status?.workers.filter(worker => worker.kind === 'server' && worker.state !== 'revoked' && worker.state !== 'unregistered');
  const canInstallServerModel = remoteExecution?.managed && !remoteExecution.live;
  const availableModels = remoteSelected
    ? (serverCatalog?.models ?? []).filter(({ id }) => canInstallServerModel ||
      serverWorkers?.some(worker => worker.capabilities.includes(serverCatalog?.capabilities.get(id) ?? '')))
    : localModels;
  const isLoadingModels = remoteSelected ? isLoadingServerModels : isLoadingLocalModels;
  const modelsError = remoteSelected ? null : localModelsError;
  const selectedModel = remoteSelected ? pinnedResources.serverModel ?? null : usesChatGpt
    ? availableModels.find(({ id }) => id === pinnedResources.chatGptModel)?.id ?? null
    : pinnedResources.model ?? null;
  const activeModelId = selectedModel ?? (remoteSelected ? serverCatalog?.defaultModel ?? '' : defaultMainAgentModel);
  const activeModel = availableModels.find(
    (model) => model.id === activeModelId,
  );
  const defaultModelLabel = remoteSelected ? serverCatalog?.defaultModel || 'Server model' : usesChatGpt
    ? availableModels.find(({ id }) => id === defaultMainAgentModel)?.name ?? defaultMainAgentModel
    : modelLabel;
  const activeModelLabel = activeModel?.name ?? selectedModel ?? defaultModelLabel;
  const supportsImages = modelSupportsImageInput(activeModelId, availableModels);
  const supportedReasoningEfforts =
    (remoteSelected && !remoteExecution?.status?.chatReasoning ? [] : activeModel?.supportedReasoningEfforts) ?? [];
  const hasReasoningSupport = supportedReasoningEfforts.length > 0;
  const serverThinkingStatus = remoteSelected && !hasReasoningSupport
    ? remoteExecution?.connection === 'connecting' ? 'Checking server support…'
      : !remoteExecution?.status?.chatReasoning
        ? remoteExecution?.connection === 'unreachable' ? 'Connect to the server to check thinking support.'
          : 'Open Server and update the server software to choose a thinking level.'
        : isLoadingModels ? 'Checking which thinking levels the model supports…'
          : 'This model does not advertise thinking levels. Choose another model to change the thinking level.'
    : null;
  const pinnedEffort = remoteSelected ? pinnedResources.serverReasoningEffort : pinnedResources.reasoningEffort;
  const selectedReasoningEffort =
    pinnedEffort && supportedReasoningEfforts.includes(pinnedEffort)
      ? pinnedEffort
      : null;

  const [isResourceMenuOpen, setIsResourceMenuOpen] = useState(false);
  const [quickPanel, setQuickPanel] = useState<'add' | 'destination' | null>(null);
  const quickPanelRef = useRef<HTMLDivElement>(null);
  const quickTriggerRef = useRef<HTMLButtonElement | null>(null);

  const [selectedItemIndex, setSelectedItemIndex] = useState(0);
  const [isLoadingSkills, setIsLoadingSkills] = useState(false);
  const [skillsError, setSkillsError] = useState<string | null>(
    null,
  );

  const [isLoadingExtensions, setIsLoadingExtensions] =
    useState(false);
  const [extensionsError, setExtensionsError] = useState<
    string | null
  >(null);

  const [isLoadingAgents, setIsLoadingAgents] = useState(false);
  const [agentsError, setAgentsError] = useState<string | null>(null);

  const [isLoadingMcp, setIsLoadingMcp] = useState(false);
  const [mcpError, setMcpError] = useState<string | null>(null);

  const [sendError, setSendError] = useState<string | null>(null);

  const [askUserReply, setAskUserReply] = useState('');

  useEffect(() => {
    setAskUserReply('');
  }, [askUserQuestion?.toolCallId]);

  const safeValue = typeof value === 'string' ? value : '';
  const safeProjectPath =
    typeof projectPath === 'string' ? projectPath : '';

  const normalizedProjectPath =
    safeProjectPath.trim().length > 0
      ? safeProjectPath.trim()
      : null;

  const inputDirection = getTextDirection(safeValue);

  const [systems, setSystems] = useState<ChatSystem[]>([]);
  const [systemError, setSystemError] = useState<string | null>(null);
  useEffect(() => {
    const refresh = () => {
      try { setSystems(chatSystems()); setSystemError(null); }
      catch { setSystemError('Could not read saved systems.'); }
    };
    refresh();
    window.addEventListener(BUILD_SYSTEMS_CHANGED, refresh);
    return () => window.removeEventListener(BUILD_SYSTEMS_CHANGED, refresh);
  }, [isResourceMenuOpen, activeCommand?.command === 'system']);
  const pinnedSystems = pinnedResources.systems ?? [];
  const mentionResourceNames = useMemo(
    () => ({
      skill: [
        ...availableSkills.map((skill) => skill.name),
        ...selectedSkills.map((skill) => skill.name),
        ...pinnedResources.skills.map((skill) => skill.name),
      ],
      extension: [
        ...availableExtensions.map((extension) => extension.name),
        ...selectedExtensions.map((extension) => extension.name),
        ...pinnedResources.extensions.map((extension) => extension.name),
      ],
      agent: [
        ...availableAgents.map((agent) => agent.name),
        ...(selectedAgent ? [selectedAgent.name] : []),
        ...(pinnedResources.agents ?? (pinnedResources.agent ? [pinnedResources.agent] : [])).map(agent => agent.name),
      ],
      system: systems.map(item => item.name),
      mcp: [
        ...availableMcpServers.map((server) => server.name),
        ...selectedMcpServers.map((server) => server.name),
        ...pinnedResources.mcpServers.map((server) => server.name),
      ],
    }),
    [
      availableSkills,
      availableExtensions,
      systems, availableAgents,
      availableMcpServers,
      selectedSkills,
      selectedExtensions,
      selectedAgent,
      selectedMcpServers,
      pinnedResources,
    ],
  );

  const filteredModels = useMemo(() => {
    const query = modelSearchQuery.trim().toLowerCase();

    if (!query) {
      return availableModels;
    }

    return availableModels.filter((model) =>
      [model.id, model.name]
        .filter(Boolean)
        .some((value) => value!.toLowerCase().includes(query)),
    );
  }, [availableModels, modelSearchQuery]);
  const canSend =
    !isPreparingImages &&
    (interactionActive
      ? interactionInputEnabled && safeValue.trim().length > 0
      : !isLoading && (safeValue.trim().length > 0 || (!remoteSelected&&imageAttachments.length > 0)));
  /*
   * Names/ids of the pinned resources, used by the toggle menu to mark
   * which switches are on.
   */
  const pinnedSkillNames = pinnedResources.skills.map(
    (skill) => skill.name,
  );
  const pinnedExtensionIds = pinnedResources.extensions.map(
    (extension) => extension.id,
  );
  const pinnedMcpServerIds = pinnedResources.mcpServers.map(
    (server) => server.id,
  );
  const pinnedAgents = pinnedResources.agents ?? (pinnedResources.agent ? [pinnedResources.agent] : []);


  const persistPinnedResources = (
    next: typeof pinnedResources,
  ) => {
    setChatResourceSelection(
      chatId ?? NEW_CHAT_RESOURCE_KEY,
      next,
    );
  };

  const toggleSystem = (id: string) => persistPinnedResources({
    ...pinnedResources, systems: pinnedSystems.includes(id) ? pinnedSystems.filter(key => key !== id) : [...pinnedSystems, id],
  });
  const handleToggleSkill = (
    skill: AvailableSkill,
    nextActive: boolean,
  ) => {
    if (nextActive) {
      persistPinnedResources({
        ...pinnedResources,
        skills: [
          ...pinnedResources.skills,
          {
            name: skill.name,
            source: skill.source,
            path: skill.path,
          },
        ],
      });

      return;
    }

    persistPinnedResources({
      ...pinnedResources,
      skills: pinnedResources.skills.filter(
        (pinned) => pinned.name !== skill.name,
      ),
    });
  };

  const handleToggleExtension = (
    extension: AvailableExtension,
    nextActive: boolean,
  ) => {
    if (nextActive) {
      persistPinnedResources({
        ...pinnedResources,
        extensions: [
          ...pinnedResources.extensions,
          {
            id: extension.id,
            name: extension.name,
            path: extension.path,
          },
        ],
      });

      return;
    }

    persistPinnedResources({
      ...pinnedResources,
      extensions: pinnedResources.extensions.filter(
        (pinned) => pinned.id !== extension.id,
      ),
    });
  };

  const handleToggleAgent = (
    agent: AvailableAgent,
    nextActive: boolean,
  ) => {
    if (normalizedProjectPath) {
      const remaining = pinnedAgents.filter(item => item.name !== agent.name);
      persistPinnedResources({
        ...pinnedResources,
        agent: null,
        agents: nextActive ? [...remaining, { id: agent.id, name: agent.name, path: agent.path }] : remaining,
      });
      return;
    }
    persistPinnedResources({
      ...pinnedResources,
      agent: nextActive
        ? {
            id: agent.id,
            name: agent.name,
            path: agent.path,
          }
        : null,
    });
  };

  const handleToggleMcpServer = (
    server: AvailableMcpServer,
    nextActive: boolean,
  ) => {
    if (nextActive) {
      persistPinnedResources({
        ...pinnedResources,
        mcpServers: [
          ...pinnedResources.mcpServers,
          {
            id: server.id,
            name: server.name,
          },
        ],
      });

      /*
       * Connect right away so the server is usable without visiting
       * the MCP page. Approval-gated stdio servers are never
       * auto-approved; the composer keeps working and the send path
       * reports the server as unresolved until it is approved.
       */
      autoConnectMcpServer(server.id, server.name);

      return;
    }

    persistPinnedResources({
      ...pinnedResources,
      mcpServers: pinnedResources.mcpServers.filter(
        (pinned) => pinned.id !== server.id,
      ),
    });
  };

  /*
   * A bare "/" opens the command menu. Once the user types or selects
   * "/skill" or "/extension", the menu switches to the matching list
   * for the query after the command.
   */
  const commandMenuMode: CommandMenuMode | null =
    activeCommand === null
      ? null
      : activeCommand.command === 'system' ? 'systems' : activeCommand.command === 'skill'
        ? 'skills'
        : activeCommand.command === 'extension'
          ? 'extensions'
          : activeCommand.command === 'agent'
            ? 'agents'
            : activeCommand.command === 'mcp'
              ? 'mcp'
              : 'commands';

  const activeCommandQuery =
    (activeCommand?.command === 'system' || activeCommand?.command === 'skill' ||
      activeCommand?.command === 'extension' ||
      activeCommand?.command === 'agent' ||
      activeCommand?.command === 'mcp'
      ? activeCommand.query
      : '') ?? '';
  const activeCommandNameQuery =
    commandMenuMode === 'commands' ? activeCommand?.command ?? '' : '';
  const filteredSystems = systems.filter(item => item.name.toLowerCase().includes(activeCommandQuery.trim().toLowerCase()));
  const filteredCommands = COMMANDS.filter((command) =>
    command.command.startsWith(activeCommandNameQuery.toLowerCase()),
  );

  const isCommandMenuOpen =
    commandMenuMode !== null && !isLoading;

  const filteredSkills = useMemo(() => {
    if (commandMenuMode !== 'skills') {
      return [];
    }

    return filterSkills(
      availableSkills,
      activeCommandQuery,
    );
  }, [commandMenuMode, availableSkills, activeCommandQuery]);

  const filteredMcpServers = useMemo(() => {
    if (commandMenuMode !== 'mcp') {
      return [];
    }

    return filterMcpServers(
      availableMcpServers,
      activeCommandQuery,
    );
  }, [commandMenuMode, availableMcpServers, activeCommandQuery]);

  const filteredExtensions = useMemo(() => {
    if (commandMenuMode !== 'extensions') {
      return [];
    }

    return filterExtensions(
      availableExtensions.filter((extension) => extension.showInSlashCommand),
      activeCommandQuery,
    );
  }, [commandMenuMode, availableExtensions, activeCommandQuery]);

  const filteredAgents = useMemo(() => {
    if (commandMenuMode !== 'agents') {
      return [];
    }

    return filterAgents(availableAgents, activeCommandQuery);
  }, [commandMenuMode, availableAgents, activeCommandQuery]);

  const parsedFileMentionPath = splitFileMentionPath(
    activeFileMention?.query ?? '',
  );
  const activeFileMentionDirectory = [
    fileMentionDirectory,
    parsedFileMentionPath.directoryPath,
  ]
    .filter(Boolean)
    .join('/');
  const fileMentionSearchQuery = parsedFileMentionPath.nameQuery.trim();
  const isDeepFileSearch =
    fileMentionSearchQuery.length > 0 &&
    parsedFileMentionPath.directoryPath.length === 0;
  const filteredProjectEntries = useMemo(() => {
    const query = fileMentionSearchQuery.toLocaleLowerCase();

    if (!query) {
      return projectEntries;
    }

    return projectEntries.filter((entry) =>
      entry.name.toLocaleLowerCase().includes(query),
    );
  }, [projectEntries, fileMentionSearchQuery]);

  const isFileMentionMenuOpen = activeFileMention !== null && !isLoading;

  const loadSkills = useCallback(async () => {
    setIsLoadingSkills(true);
    setSkillsError(null);

    try {
      const skills = await listAvailableSkills();

      setAvailableSkills(skills);
    } catch (error) {
      console.error('Failed to load skills:', error);

      setAvailableSkills([]);
      setSkillsError(
        error instanceof Error
          ? error.message
          : 'Failed to load available skills.',
      );
    } finally {
      setIsLoadingSkills(false);
    }
  }, []);

  const loadExtensions = useCallback(async () => {
    setIsLoadingExtensions(true);
    setExtensionsError(null);

    try {
      const installed = await scanInstalledExtensions();

      setAvailableExtensions(
        installed.map((extension) => ({
          id: extension.manifest.id,
          name: extension.manifest.name,
          description: extension.manifest.description,
          path: extension.path,
          commands: extension.manifest.commands ?? [],
          showInSlashCommand: extension.manifest.showInSlashCommand !== false,
        })),
      );
    } catch (error) {
      console.error('Failed to load extensions:', error);

      setAvailableExtensions([]);
      setExtensionsError(
        error instanceof Error
          ? error.message
          : 'Failed to load available extensions.',
      );
    } finally {
      setIsLoadingExtensions(false);
    }
  }, []);

  const loadAgents = useCallback(async () => {
    setIsLoadingAgents(true);
    setAgentsError(null);

    try {
      const installed = await listAvailableAgents();
      setAvailableAgents(
        installed.map((agent) => ({
          id: agent.id,
          name: agent.agentName,
          description: agent.description,
          path: agent.path,
        })),
      );
    } catch (error) {
      console.error('Failed to load agents:', error);
      setAvailableAgents([]);
      setAgentsError(
        error instanceof Error
          ? error.message
          : 'Failed to load available agents.',
      );
    } finally {
      setIsLoadingAgents(false);
    }
  }, []);

  const loadMcpServers = useCallback(async () => {
    setIsLoadingMcp(true);
    setMcpError(null);

    try {
      const servers = await listMcpServers();

      setAvailableMcpServers(
        servers
          .filter((server) => server.config.enabled)
          .map((server) => ({
            id: server.config.id,
            name: server.config.name,
            description:
              server.config.transport === 'stdio'
                ? `Local MCP server: ${server.config.command}`
                : `Remote MCP server: ${server.config.url}`,
          })),
      );
    } catch (error) {
      console.error('Failed to load MCP servers:', error);
      setAvailableMcpServers([]);
      setMcpError(
        error instanceof Error
          ? error.message
          : 'Failed to load MCP servers.',
      );
    } finally {
      setIsLoadingMcp(false);
    }
  }, []);

  const loadModels = useCallback(async () => {
    const version = ++modelLoadVersion.current;
    setIsLoadingModels(true);
    setModelsError(null);

    try {
      const account = isTauri() ? await getChatGptStatus() : null;
      if (version !== modelLoadVersion.current) return;
      setUsesChatGpt(Boolean(account?.model));
      if (account?.model) {
        setIsEffortMenuOpen(false);
        setDefaultMainAgentModel(account.model);
        setAvailableModels(account.models.map(toChatGptCatalogModel));
        return;
      }

      const [modelsResult, defaultResult] = await Promise.allSettled([
        listGatewayModels(),
        getMainAgentDefaultModel(),
      ]);
      if (version !== modelLoadVersion.current) return;
      if (defaultResult.status === 'fulfilled') setDefaultMainAgentModel(defaultResult.value);
      if (modelsResult.status === 'rejected') throw modelsResult.reason;
      setAvailableModels(modelsResult.value);
    } catch (error) {
      if (version !== modelLoadVersion.current) return;
      console.error('Failed to load models:', error);

      setAvailableModels([]);
      setModelsError(
        error instanceof Error
          ? error.message
          : String(error || 'Failed to load models.'),
      );
    } finally {
      if (version === modelLoadVersion.current) setIsLoadingModels(false);
    }
  }, []);

  const loadServerModels = useCallback(async () => {
    setIsLoadingServerModels(true);
    try {
      const settings = await readSettings();
      const base = settings.mediumBaseUrl || settings.cheapBaseUrl || settings.expensiveBaseUrl;
      const catalog = await fetchGatewayModels(base, settings.apiKey).catch(() => []);
      const models = new Map(catalog.map(model => [model.id, model]));
      for (const id of [settings.expensiveModel, settings.llmModel, settings.cheapModel, settings.mediumModel, settings.summarizeModel, settings.extractModel]) {
        if (id && !models.has(id)) models.set(id, { id });
      }
      const capabilities = new Map(await Promise.all([...models.keys()].map(async id => [id, await serverModelCapability(id)] as const)));
      setServerCatalog({ defaultModel: settings.expensiveModel, models: [...models.values()], capabilities });
    } catch {
      setServerCatalog(undefined);
    } finally {
      setIsLoadingServerModels(false);
    }
  }, []);

  useEffect(() => {
    if (remoteSelected) void loadServerModels();
  }, [remoteSelected, loadServerModels]);

  useEffect(() => {
    void loadSkills();
  }, [loadSkills]);

  useEffect(() => {
    const subscription = isTauri()
      ? listen(CHATGPT_CONNECTION_CHANGED, () => {
          setModelSearchQuery('');
          void loadModels();
        })
      : null;
    void loadModels();
    return () => {
      modelLoadVersion.current += 1;
      void subscription?.then((unlisten) => unlisten()).catch(console.error);
    };
  }, [loadModels]);

  useEffect(() => {
    void loadExtensions();
  }, [loadExtensions]);

  useEffect(() => {
    void loadAgents();
  }, [loadAgents]);

  useEffect(() => {
    void loadMcpServers();

    // The MCP page can add, remove, or enable a server while the chat
    // composer is mounted. Keep the slash menu in sync without requiring a
    // full app reload.
    return subscribeToMcpManager(() => {
      void loadMcpServers();
    });
  }, [loadMcpServers]);

  useEffect(() => {
    imageLoadRef.current.generation += 1;
    imageLoadRef.current.busy = false;
    setIsPreparingImages(false);
    setIsDraggingImages(false);
    setSelectedFileReferences([]);
    setImageAttachments([]);
    setSendError(null);
    return () => { imageLoadRef.current.generation += 1; };
  }, [chatId]);

  const addImageFiles = async (loadFiles: () => Promise<File[]>) => {
    if (isLoading || interactionActive || imageLoadRef.current.busy) return;
    const generation = imageLoadRef.current.generation;
    imageLoadRef.current.busy = true;
    setIsPreparingImages(true);
    try {
      const files = await loadFiles();
      if (!files.length || generation !== imageLoadRef.current.generation) return;
      const attachments = await prepareImageAttachments(files, imageAttachments.length);
      if (generation !== imageLoadRef.current.generation) return;
      setImageAttachments((current) => [...current, ...attachments].slice(0, 3));
      setSendError(null);
    } catch (error) {
      if (generation === imageLoadRef.current.generation) {
        setSendError(error instanceof Error ? error.message : 'Could not add the selected image.');
      }
    } finally {
      if (generation === imageLoadRef.current.generation) {
        imageLoadRef.current.busy = false;
        setIsPreparingImages(false);
      }
    }
  };
  const addImageFilesRef = useRef(addImageFiles);
  addImageFilesRef.current = addImageFiles;

  // Tauri intercepts OS drops: DOM dataTransfer.files alone is not enough on Windows.
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview().onDragDropEvent((event) => {
      if (disposed) return;
      const payload = event.payload;
      if (payload.type === 'leave') {
        setIsDraggingImages(false);
        return;
      }
      const rect = attachmentAreaRef.current?.getBoundingClientRect();
      const x = payload.position.x / window.devicePixelRatio;
      const y = payload.position.y / window.devicePixelRatio;
      const inside = Boolean(rect && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);
      setIsDraggingImages(inside && payload.type !== 'drop');
      if (payload.type === 'drop' && inside) {
        void addImageFilesRef.current(async () => Promise.all(payload.paths.map(async (path) =>
          imageFileFromBytes(path, await readFile(path)),
        )));
      }
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch((error) => console.error('Could not listen for image drops:', error));
    return () => { disposed = true; unlisten?.(); };
  }, []);

  const handleImagePickerChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    void addImageFiles(async () => files);
    event.target.value = '';
  };

  const handleComposerDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (Array.from(event.dataTransfer.types).includes('Files')) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setIsDraggingImages(true);
    }
  };

  const handleComposerDrop = (event: React.DragEvent<HTMLDivElement>) => {
    if (!Array.from(event.dataTransfer.types).includes('Files')) return;
    event.preventDefault();
    setIsDraggingImages(false);
    const files = Array.from(event.dataTransfer.files);
    void addImageFiles(async () => files);
  };
  const readRelativeDirectory = useMemo(() => cachedDirectoryReader(async relative => {
    if (!normalizedProjectPath) return [];
    const path = relative ? await join(normalizedProjectPath, ...relative.split('/')) : normalizedProjectPath;
    return (await readDir(path)).map(entry => ({
      name: entry.name, isDirectory: entry.isDirectory && !entry.isSymlink, isFile: entry.isFile,
    }));
  }), [normalizedProjectPath]);
  useEffect(() => {
    if (!activeFileMention || !normalizedProjectPath) {
      setProjectEntries([]);
      setProjectEntriesError(null);
      setIsLoadingProjectEntries(false);
      return undefined;
    }

    let cancelled = false;
    setProjectEntries([]);
    setSelectedItemIndex(0);
    setIsLoadingProjectEntries(true);
    setProjectEntriesError(null);

    const loadProjectEntries = async () => {
      try {
        if (isDeepFileSearch) {
          const matches = await searchProjectFilesRecursively(
            readRelativeDirectory,
            fileMentionSearchQuery,
            fileMentionDirectory,
            () => cancelled,
            { onResults: entries => { if (!cancelled) setProjectEntries(entries); } },
          );
          if (!cancelled) {
            setProjectEntries(matches);
          }
          return;
        }

        const entries = await readRelativeDirectory(activeFileMentionDirectory);
        const mappedEntries = entries
          .filter((entry) => entry.isDirectory || entry.isFile)
          .map((entry) => ({
            name: entry.name,
            relativePath: activeFileMentionDirectory
              ? `${activeFileMentionDirectory}/${entry.name}`
              : entry.name,
            isDirectory: Boolean(entry.isDirectory),
          }))
          .sort((first, second) =>
            Number(second.isDirectory) - Number(first.isDirectory) ||
            first.name.localeCompare(second.name, undefined, { numeric: true, sensitivity: 'base' }),
          );

        if (!cancelled) {
          setProjectEntries(mappedEntries);
        }
      } catch (error) {
        if (!cancelled) {
          setProjectEntries([]);
          setProjectEntriesError(
            error instanceof Error
              ? error.message
              : 'Could not read files from this project folder.',
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoadingProjectEntries(false);
        }
      }
    };

    const timeout = window.setTimeout(
      () => void loadProjectEntries(),
      isDeepFileSearch ? 65 : 0,
    );

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [
    readRelativeDirectory,
    activeFileMention !== null,
    activeFileMentionDirectory,
    fileMentionDirectory,
    fileMentionSearchQuery,
    isDeepFileSearch,
    normalizedProjectPath,
  ]);

  useEffect(() => {
    if (
      selectedItemIndex >= filteredProjectEntries.length &&
      filteredProjectEntries.length > 0
    ) {
      setSelectedItemIndex(filteredProjectEntries.length - 1);
    }
  }, [filteredProjectEntries.length, selectedItemIndex]);

  /*
   * useLayoutEffect (not useEffect) so the height and highlight offset are
   * applied before the browser paints. Otherwise one frame can render with
   * the old height, momentarily scrolling or misaligning the highlight layer.
   */
  useLayoutEffect(() => {
    const textarea = textareaRef.current;

    if (!textarea) {
      return;
    }

    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(
      textarea.scrollHeight,
      180,
    )}px`;

    if (highlightContentRef.current) {
      highlightContentRef.current.style.transform = `translateY(-${textarea.scrollTop}px)`;
    }
  }, [safeValue]);

  useEffect(() => {
    if (!isCommandMenuOpen) {
      return;
    }

    const menuItemCount =
      commandMenuMode === 'skills'
        ? filteredSkills.length
        : commandMenuMode === 'extensions'
          ? filteredExtensions.length
          : commandMenuMode === 'agents'
            ? filteredAgents.length
            : commandMenuMode === 'mcp'
              ? filteredMcpServers.length
              : commandMenuMode === 'systems' ? filteredSystems.length : filteredCommands.length;

    if (
      selectedItemIndex >= menuItemCount &&
      menuItemCount > 0
    ) {
      setSelectedItemIndex(menuItemCount - 1);
    }
  }, [
    filteredSkills.length,
    filteredExtensions.length,
    filteredSystems.length, filteredAgents.length,
    filteredMcpServers.length,
    filteredCommands.length,
    selectedItemIndex,
    commandMenuMode,
    isCommandMenuOpen,
  ]);

  const updateActiveCommand = (
    nextValue: string,
    caretPosition: number,
  ) => {
    /*
     * Re-anchor settled mentions after edits. When the exact text is no
     * longer present, the mention was deleted and is forgotten.
     */
    settledMentionsRef.current = settledMentionsRef.current.flatMap(
      (mention) => {
        if (
          nextValue.slice(
            mention.start,
            mention.start + mention.text.length,
          ) === mention.text
        ) {
          return [mention];
        }

        const reanchoredStart = nextValue.indexOf(mention.text);

        return reanchoredStart >= 0
          ? [
              {
                ...mention,
                start: reanchoredStart,
                end: reanchoredStart + mention.text.length,
              },
            ]
          : [];
      },
    );

    const command = findActiveSlashCommand(
      nextValue,
      caretPosition,
    );

    /*
     * The caret is at or beyond the end of an already chosen mention, so
     * this match is the settled mention itself and not a new command.
     */
    const matchesSettledMention =
      command !== null &&
      settledMentionsRef.current.some(
        (mention) =>
          command.start === mention.start &&
          command.end >= mention.end,
      );

    setIsResourceMenuOpen(false);
    const fileMention = findActiveFileMention(nextValue, caretPosition);
    setActiveCommand(matchesSettledMention || fileMention ? null : command);


    if (fileMention?.start !== activeFileMention?.start) {
      setFileMentionDirectory('');
    }
    setActiveFileMention(fileMention);
    setSelectedItemIndex(0);
  };

  const closeCommandMenu = () => {
    setActiveCommand(null);
    setSelectedItemIndex(0);
  };

  const closeFileMentionMenu = () => {
    setActiveFileMention(null);
    setSelectedItemIndex(0);
  };

  useEffect(() => {
    if (!isResourceMenuOpen && !isFileMentionMenuOpen && !isCommandMenuOpen) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (!target.closest('.resource-toggle-menu, .chat-tools-button')) setIsResourceMenuOpen(false);
      if (!target.closest('.command-menu, .chat-input-editor')) {
        setActiveCommand(null);
        setActiveFileMention(null);
      }
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [isResourceMenuOpen, isFileMentionMenuOpen, isCommandMenuOpen]);

  useEffect(() => {
    if (!quickPanel) return;
    quickPanelRef.current?.querySelector<HTMLButtonElement>('.composer-popover button:not(:disabled)')?.focus();
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !quickPanelRef.current?.contains(event.target)) {
        setQuickPanel(null);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setQuickPanel(null);
      quickTriggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [quickPanel]);

  useEffect(() => {
    if (isLoading || interactionActive) setQuickPanel(null);
  }, [isLoading, interactionActive]);

  const setTextareaCaret = (position: number) => {
    requestAnimationFrame(() => {
      const textarea = textareaRef.current;

      if (!textarea) {
        return;
      }

      textarea.focus();
      textarea.setSelectionRange(position, position);
    });
  };

  const handleProjectEntrySelect = async (entry: ProjectFileEntry) => {
    if (!activeFileMention || !normalizedProjectPath) {
      return;
    }

    const absolutePath = await join(
      normalizedProjectPath,
      ...entry.relativePath.split('/'),
    );
    const mention = /\s/.test(entry.relativePath)
      ? `@"${entry.relativePath.replace(/"/g, '\\"')}"`
      : `@${entry.relativePath}`;
    const textBeforeMention = safeValue.slice(0, activeFileMention.start);
    const textAfterMention = safeValue.slice(activeFileMention.end);
    const insertedMention = `${mention} `;
    const nextValue = textBeforeMention + insertedMention + textAfterMention;
    const nextCaretPosition = textBeforeMention.length + insertedMention.length;

    onValueChange(nextValue);
    setSelectedFileReferences((current) => [
      ...current.filter((reference) => reference.mention !== mention),
      { mention, absolutePath },
    ]);
    closeFileMentionMenu();
    setFileMentionDirectory('');
    setTextareaCaret(nextCaretPosition);
  };

  const handleFileDirectoryChange = (relativePath: string) => {
    if (!activeFileMention) {
      return;
    }

    const textBeforeMention = safeValue.slice(0, activeFileMention.start);
    const textAfterMention = safeValue.slice(activeFileMention.end);
    const nextValue = `${textBeforeMention}@${textAfterMention}`;
    const nextCaretPosition = textBeforeMention.length + 1;

    onValueChange(nextValue);
    setFileMentionDirectory(relativePath);
    setActiveFileMention({
      start: textBeforeMention.length,
      end: nextCaretPosition,
      query: '',
    });
    setSelectedItemIndex(0);
    setTextareaCaret(nextCaretPosition);
  };

  const handleFileDirectoryBack = () => {
    const directoryParts = activeFileMentionDirectory.split('/').filter(Boolean);
    directoryParts.pop();
    handleFileDirectoryChange(directoryParts.join('/'));
  };

  const keepSelectedResourcesInSync = (nextValue: string) => {
    setSelectedSkills((currentSkills) =>
      currentSkills.filter((skill) =>
        nextValue.includes(`/skill ${skill.name}`),
      ),
    );
    setSelectedExtensions((currentExtensions) =>
      currentExtensions.filter((extension) =>
        nextValue.includes(`/extension ${extension.name}`),
      ),
    );

    setSelectedAgent((currentAgent) =>
      currentAgent && nextValue.includes(`/agent ${currentAgent.name}`)
        ? currentAgent
        : null,
    );

    setSelectedMcpServers((currentServers) =>
      currentServers.filter((server) =>
        nextValue.includes(`/mcp ${server.name}`),
      ),
    );
    setSelectedFileReferences((currentReferences) =>
      currentReferences.filter((reference) =>
        nextValue.includes(reference.mention),
      ),
    );
  };

  const activeTools = [
    ...pinnedSystems.map(id => ({
      key: `system-${id}`, title: systems.find(system => system.id === id)?.name ?? id,
      description: 'System', onToggle: () => toggleSystem(id),
    })),
    ...pinnedAgents.map(agent => ({
      key: `agent-${agent.id}`, title: agent.name, description: 'Agent',
      onToggle: () => handleToggleAgent({ ...agent, description: '' }, false),
    })),
    ...pinnedResources.extensions.map(extension => ({
      key: `extension-${extension.id}`, title: extension.name, description: 'Extension',
      onToggle: () => handleToggleExtension({ ...extension, description: '', commands: [], showInSlashCommand: true }, false),
    })),
    ...pinnedResources.skills.map(skill => ({
      key: `skill-${skill.name}`, title: skill.name, description: 'Skill',
      onToggle: () => handleToggleSkill({ ...skill, id: skill.name, description: '' }, false),
    })),
    ...pinnedResources.mcpServers.map(server => ({
      key: `mcp-${server.id}`, title: server.name, description: 'MCP server',
      onToggle: () => handleToggleMcpServer({ ...server, description: '' }, false),
    })),
  ];
  const destination = remoteExecution?.live ? 'backup' : remoteExecution?.selected ? 'server' : 'local';
  const connection = remoteExecution?.connection;
  const connectionReady = connection === 'connected' || connection === 'update-required';
  const connectionLabel = connection === 'connecting' ? 'Checking connection…'
    : connection === 'update-required' ? 'Connected · update for live status'
      : !connectionReady ? 'Offline · messages will wait'
        : remoteExecution?.serverWorkerReady ? 'Connected · worker ready' : 'Connected · no idle server worker';
  const destinations = [
    { id: 'local', label: 'This PC', Icon: Monitor, description: 'Run on this computer' },
    { id: 'server', label: 'Server', Icon: Server, description: 'Run on your personal server, even if this PC closes' },
    ...(normalizedProjectPath ? [
      { id: 'backup', label: 'PC + backup', Icon: Cloud, description: 'Let the server resume from saved progress' },
    ] : []),
  ];
  const currentDestination = destinations.find(item => item.id === destination) ?? destinations[0];

  const toggleQuickPanel = (panel: 'add' | 'destination', trigger: HTMLButtonElement) => {
    quickTriggerRef.current = trigger;
    closeCommandMenu();
    closeFileMentionMenu();
    setIsResourceMenuOpen(false);
    setIsModelMenuOpen(false);
    setIsEffortMenuOpen(false);
    setQuickPanel(current => current === panel ? null : panel);
  };

  const insertShortcut = (symbol: '/' | '@') => {
    setQuickPanel(null);
    const field = textareaRef.current;
    if (!field || field.disabled || field.readOnly) return;
    const before = safeValue.slice(0, field.selectionStart);
    const prefix = before + (before && !/\s$/.test(before) ? ' ' : '') + symbol;
    const value = prefix + safeValue.slice(field.selectionEnd);
    keepSelectedResourcesInSync(value);
    onValueChange(value);
    updateActiveCommand(value, prefix.length);
    setTextareaCaret(prefix.length);
  };

  const handleMessageChange = (
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) => {
    const nextValue = event.target.value;
    const caretPosition = event.target.selectionStart;

    keepSelectedResourcesInSync(nextValue);
    onValueChange(nextValue);
    updateActiveCommand(nextValue, caretPosition);
  };

  /*
   * Voice input. While recording, the transcript streams into the
   * composer (streaming transcript from the Settings STT model when supported) and
   * the exact text replaces it when recording stops.
   */
  const voiceBaseValueRef = useRef('');

  const speech = useSpeechRecorder({
    onPartialText: (spokenText) => {
      onValueChange(joinVoiceText(voiceBaseValueRef.current, spokenText));
    },
    onFinalText: (spokenText) => {
      onValueChange(joinVoiceText(voiceBaseValueRef.current, spokenText));
    },
  });

  const formatVoiceElapsed = (totalMs: number) => {
    const totalSeconds = Math.floor(totalMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;

    return `${minutes}:${seconds.toString().padStart(2, '0')}`;
  };

  const handleVoiceButtonClick = () => {
    if (speech.isRecording) {
      speech.stop();
      return;
    }

    voiceBaseValueRef.current = safeValue;
    void speech.start();
  };

  const handleVoiceCancel = () => {
    onValueChange(voiceBaseValueRef.current);
    speech.cancel();
  };

  // Escape discards the recording and restores the previous text.
  useEffect(() => {
    if (!speech.isRecording) {
      return;
    }

    const handleVoiceEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        handleVoiceCancel();
      }
    };

    window.addEventListener('keydown', handleVoiceEscape);

    return () => window.removeEventListener('keydown', handleVoiceEscape);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speech.isRecording]);

  const handleTextareaSelection = (
    event: React.SyntheticEvent<HTMLTextAreaElement>,
  ) => {
    const textarea = event.currentTarget;

    updateActiveCommand(
      textarea.value,
      textarea.selectionStart,
    );
  };

  /*
   * Select the "/skill" or "/extension" command from the bare "/"
   * command menu. This keeps the caret after "/<command> " so the menu
   * switches to the matching list and the user can keep typing.
   */
  const handleSelectCommand = (command: string) => {
    if (
      !activeCommand ||
      (command !== 'skill' &&
        command !== 'extension' &&
        command !== 'agent' &&
        command !== 'system' && command !== 'mcp')
    ) {
      return;
    }

    const textBeforeMention = safeValue.slice(
      0,
      activeCommand.start,
    );

    const textAfterMention = safeValue.slice(activeCommand.end);
    const insertedToken = `/${command} `;

    const nextValue =
      textBeforeMention + insertedToken + textAfterMention;

    const nextCaretPosition =
      textBeforeMention.length + insertedToken.length;

    onValueChange(nextValue);
    setActiveCommand({
      start: textBeforeMention.length,
      end: nextCaretPosition,
      command,
      query: '',
    });
    setSelectedItemIndex(0);
    setTextareaCaret(nextCaretPosition);
  };

  /*
   * Keep the selected resource in the message. Apart from making the
   * request understandable when it is copied, this lets the composer render
   * the resource name inline instead of placing a second row of tags above
   * the input.
   */
  const replaceActiveMention = (mention: string) => {
    if (!activeCommand) {
      return null;
    }

    const textBeforeMention = safeValue.slice(0, activeCommand.start);
    const textAfterMention = safeValue.slice(activeCommand.end);
    const nextValue = textBeforeMention + mention + textAfterMention;
    const nextCaretPosition = textBeforeMention.length + mention.length;

    settledMentionsRef.current = [
      ...settledMentionsRef.current,
      {
        start: activeCommand.start,
        end: nextCaretPosition,
        text: mention,
      },
    ];

    onValueChange(nextValue);
    closeCommandMenu();
    setTextareaCaret(nextCaretPosition);

    return nextValue;
  };

  const handleSkillSelect = (skill: AvailableSkill) => {
    const nextValue = replaceActiveMention(`/skill ${skill.name}`);

    if (nextValue === null) {
      return;
    }

    setSelectedSkills((currentSkills) =>
      currentSkills.some((selected) => selected.name === skill.name)
        ? currentSkills
        : [
            ...currentSkills,
            {
              name: skill.name,
              source: skill.source,
              path: skill.path,
            },
          ],
    );
  };

  const handleExtensionSelect = (extension: AvailableExtension) => {
    const nextValue = replaceActiveMention(
      `/extension ${extension.name}`,
    );

    if (nextValue === null) {
      return;
    }

    setSelectedExtensions((currentExtensions) =>
      currentExtensions.some((selected) => selected.id === extension.id)
        ? currentExtensions
        : [
            ...currentExtensions,
            {
              id: extension.id,
              name: extension.name,
              path: extension.path,
            },
          ],
    );
  };

  const handleAgentSelect = (agent: AvailableAgent) => {
    const nextValue = replaceActiveMention(`/agent ${agent.name} `);

    if (nextValue === null) {
      return;
    }

    setSelectedAgent({
      id: agent.id,
      name: agent.name,
      path: agent.path,
    });
  };

  const handleMcpServerSelect = (server: AvailableMcpServer) => {
    const nextValue = replaceActiveMention(`/mcp ${server.name}`);

    if (nextValue === null) {
      return;
    }

    setSelectedMcpServers((currentServers) =>
      currentServers.some((selected) => selected.id === server.id)
        ? currentServers
        : [
            ...currentServers,
            {
              id: server.id,
              name: server.name,
            },
          ],
    );
  };

  /*
   * Opens the model picker. Model metadata is preloaded for capability-aware
   * controls; failures are shown here and never block sending.
   */
  const handleToggleModelMenu = () => {
    setQuickPanel(null);
    setIsResourceMenuOpen(false);
    closeCommandMenu();
    closeFileMentionMenu();
    setIsEffortMenuOpen(false);
    setIsModelMenuOpen((open) => {
      if (
        !open &&
        availableModels.length === 0 &&
        !modelsError &&
        !isLoadingModels
      ) {
        if (remoteSelected) void loadServerModels();
        else void loadModels();
      }

      return !open;
    });
  };

  const handleModelSelect = (modelId: string | null) => {
    setIsEffortMenuOpen(false);
    /*
     * The model belongs to THIS chat only: it is stored in the same
     * per-chat selection as the pinned resources. New chats start with
     * the configured default model until the user picks one for them.
     */
    persistPinnedResources({
      ...pinnedResources,
      ...(remoteSelected ? { serverModel: modelId, serverReasoningEffort: null }
        : usesChatGpt ? { chatGptModel: modelId } : { model: modelId }),
    });
    setModelSearchQuery('');
    setIsModelMenuOpen(false);
  };

  useEffect(() => {
    if (!isModelMenuOpen && !isEffortMenuOpen) {
      return undefined;
    }

    const handleOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !modelSelectorRef.current?.contains(target) &&
        !effortSelectorRef.current?.contains(target)
      ) {
        setIsModelMenuOpen(false);
        setIsEffortMenuOpen(false);
      }
    };

    document.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown);
  }, [isModelMenuOpen, isEffortMenuOpen]);

  const handleReasoningEffortSelect = (
    effort: GatewayReasoningEffort | null,
  ) => {
    persistPinnedResources({
      ...pinnedResources,
      ...(remoteSelected ? { serverReasoningEffort: effort } : { reasoningEffort: effort }),
    });
    setIsEffortMenuOpen(false);
  };

  const handleModelSearchKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setIsModelMenuOpen(false);
    }
  };

  const handleSend = async () => {
    const message = safeValue.trim();
    const attachmentsToSend = imageAttachments;

    if (imageLoadRef.current.busy || (!message && attachmentsToSend.length === 0)) {
      return;
    }

    if (attachmentsToSend.length > 0 && interactionActive) {
      setSendError('Image attachments cannot be sent to an extension reply.');
      return;
    }
    if (attachmentsToSend.length > 0 && !supportsImages) {
      setSendError('Choose a model with image input support or remove the attached images.');
      return;
    }
    const fileReferencesToSend = selectedFileReferences.filter((reference) =>
      message.includes(reference.mention),
    );
    if (interactionActive) {
      if (!interactionInputEnabled || !onInteractionSend) {
        return;
      }
      setSendError(null);
      closeCommandMenu();
      closeFileMentionMenu();
      setSelectedFileReferences([]);
      onValueChange('');
      try {
        await onInteractionSend(
          resolveFileMentions(message, fileReferencesToSend),
        );
        return;
      } catch (error) {
        onValueChange(message);
        setSelectedFileReferences(fileReferencesToSend);
        setSendError(
          error instanceof Error
            ? error.message
            : 'The reply could not be sent to the extension.',
        );
        return;
      }
    }

    if (isLoading) {
      return;
    }

    /*
     * Pinned resources stay active after sending; only the slash
     * selections made for THIS message are cleared. Both sets are
     * merged and de-duplicated so the agent receives each resource
     * once.
     */
    const skillsToSend = mergeSkillByName([
      ...pinnedResources.skills,
      ...selectedSkills,
    ]);
    /*
     * Resolve explicit slash-resource references from the final message too,
     * not just from composer menu clicks. This is intentionally done at send
     * time so pasted text (and text composed outside the menu) activates the
     * same installed resource as a selected mention.
     */
    const mentionedExtensions = resolveSlashMentions(
      message,
      'extension',
      [...availableExtensions, ...selectedExtensions, ...pinnedResources.extensions],
      (extension) => [extension.name, extension.id],
    ).map((extension) => ({
      id: extension.id,
      name: extension.name,
      path: extension.path,
    }));
    const extensionsToSend = mergeExtensionsById([
      ...pinnedResources.extensions,
      ...selectedExtensions,
      ...mentionedExtensions,
    ]);
    const mcpServersToSend = mergeMcpServersById([
      ...pinnedResources.mcpServers,
      ...selectedMcpServers,
    ]);
    const mentionedAgents = resolveSlashMentions(
      message,
      'agent',
      [...availableAgents, ...(selectedAgent ? [selectedAgent] : []), ...pinnedAgents],
      (agent) => [agent.name, agent.id],
    );
    const mentionedAgent = mentionedAgents[0];
    const agentToSend = mentionedAgent
      ? { id: mentionedAgent.id, name: mentionedAgent.name, path: mentionedAgent.path }
      : selectedAgent ?? pinnedAgents[0] ?? null;
    const agentsToSend = normalizedProjectPath
      ? [...new Set([
          ...mentionedAgents.map(agent => agent.name),
          ...(selectedAgent ? [selectedAgent.name] : []),
          ...pinnedAgents.map(agent => agent.name),
        ])]
      : [...new Set(mentionedAgents.map(agent => agent.name))];

    const requested=Boolean(normalizedProjectPath&&!interactionActive&&serverIntent(message));
    const suggested=Boolean(normalizedProjectPath&&!interactionActive&&remoteExecution&&longTask(message));
    if(requested&&!remoteExecution){setSendError('Connect a personal server in Server first.');return;}
    if(remoteExecution&&(remoteSelected||requested||suggested&&await confirm('Run this long task on your personal server so it continues when this PC closes? Cancel keeps it on this PC.'))){
      if(!message)return;
      if(attachmentsToSend.length||mcpServersToSend.length||(mentionedAgents.length||(!selectedAgent&&pinnedAgents.length)||0)>1){
        setSendError('Server chat accepts one agent, skills, extensions and project files. Remove images, extra agents or MCP selections.');return;
      }
      if(!remoteSelected&&requested&&!await confirm('Send this conversation, selected resources and approved project files to your personal server?'))return;
      setSendError(null);
      try{
        const model = remoteSelected ? selectedModel ?? (selectedReasoningEffort ? activeModelId : undefined) : undefined;
        const reasoningEffort = remoteSelected ? selectedReasoningEffort ?? undefined : undefined;
        if (remoteSelected && pinnedEffort && !reasoningEffort) {
          throw new Error('The selected thinking level is unavailable. Update the server or choose the model again to reset its thinking level.');
        }
        await remoteExecution.onSend(message,{live:remoteExecution.live&&!requested,agent:agentToSend?.name,model,reasoningEffort,systems:systemSelection(message,systems,pinnedSystems),skills:skillsToSend.map(s=>s.name),extensions:extensionsToSend.map(e=>e.id),files:fileReferencesToSend.map(f=>f.absolutePath)});
        setIsModelMenuOpen(false);
        setIsEffortMenuOpen(false);
        closeCommandMenu();closeFileMentionMenu();setSelectedAgent(null);setSelectedSkills([]);setSelectedExtensions([]);setSelectedFileReferences([]);
      }catch(error){setSendError(error instanceof Error?error.message:String(error));}
      return;
    }
    setSendError(null);
    closeCommandMenu();
    closeFileMentionMenu();
    setIsResourceMenuOpen(false);
    setIsModelMenuOpen(false);
    setIsEffortMenuOpen(false);
    setSelectedSkills([]);
    setSelectedExtensions([]);
    setSelectedAgent(null);
    setSelectedMcpServers([]);
    setSelectedFileReferences([]);
    setImageAttachments([]);
    onValueChange('');

    try {
      await onSend(message, {
        projectPath: normalizedProjectPath,
        selectedSkills: skillsToSend,
        selectedExtensions: extensionsToSend,
        selectedMcpServers: mcpServersToSend,
        selectedBuildSystems: systemSelection(message, systems, pinnedSystems),
        selectedAgent: agentToSend,
        selectedAgentNames: agentsToSend,
        selectedModel,
        selectedReasoningEffort,
        fileReferences: fileReferencesToSend,
        imageAttachments: attachmentsToSend,
      });

      settledMentionsRef.current = [];
    } catch (error) {
      /*
       * Restore the message and the selected resources when sending fails.
       */
      onValueChange(message);
      setSelectedFileReferences(fileReferencesToSend);
      setSelectedSkills(
        skillsToSend.filter(
          (skill) => !pinnedSkillNames.includes(skill.name),
        ),
      );
      setSelectedExtensions(
        extensionsToSend.filter(
          (extension) => !pinnedExtensionIds.includes(extension.id),
        ),
      );
      setImageAttachments(attachmentsToSend);
      setSelectedAgent(
        agentToSend && !pinnedAgents.includes(agentToSend)
          ? agentToSend
          : null,
      );
      setSelectedMcpServers(
        mcpServersToSend.filter(
          (server) => !pinnedMcpServerIds.includes(server.id),
        ),
      );
      setSendError(
        error instanceof Error
          ? error.message
          : 'The message could not be sent.',
      );
      throw error;
    }
  };

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLTextAreaElement>,
  ) => {
    if (event.nativeEvent.isComposing || (event.shiftKey && event.key === "Enter")) return;
    if (event.key === 'Escape' && (isModelMenuOpen || isEffortMenuOpen)) {
      event.preventDefault();
      setIsModelMenuOpen(false);
      setIsEffortMenuOpen(false);
      return;
    }

    if (isFileMentionMenuOpen) {
      const entryCount = filteredProjectEntries.length;
      if (event.key === 'Enter' && !entryCount && isLoadingProjectEntries) {
        event.preventDefault();
        return;
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (entryCount > 0) {
          setSelectedItemIndex((index) => (index + 1) % entryCount);
        }
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (entryCount > 0) {
          setSelectedItemIndex((index) =>
            index <= 0 ? entryCount - 1 : index - 1,
          );
        }
        return;
      }

      if (event.key === 'ArrowRight') {
        event.preventDefault();
        const selectedEntry = filteredProjectEntries[selectedItemIndex];
        if (selectedEntry?.isDirectory) {
          handleFileDirectoryChange(selectedEntry.relativePath);
        }
        return;
      }

      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (activeFileMentionDirectory) {
          handleFileDirectoryBack();
        }
        return;
      }

      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        const selectedEntry = filteredProjectEntries[selectedItemIndex];
        if (selectedEntry) {
          handleProjectEntrySelect(selectedEntry);
        }
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        closeFileMentionMenu();
        return;
      }
    }

    if (isCommandMenuOpen) {
      const menuItemCount =
        commandMenuMode === 'skills'
          ? filteredSkills.length
          : commandMenuMode === 'extensions'
            ? filteredExtensions.length
            : commandMenuMode === 'agents'
              ? filteredAgents.length
              : commandMenuMode === 'mcp'
                ? filteredMcpServers.length
                : commandMenuMode === 'systems' ? filteredSystems.length : filteredCommands.length;

      if (event.key === 'ArrowDown') {
        event.preventDefault();

        if (menuItemCount > 0) {
          setSelectedItemIndex((currentIndex) =>
            currentIndex >= menuItemCount - 1
              ? 0
              : currentIndex + 1,
          );
        }

        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();

        if (menuItemCount > 0) {
          setSelectedItemIndex((currentIndex) =>
            currentIndex <= 0
              ? menuItemCount - 1
              : currentIndex - 1,
          );
        }

        return;
      }

      if (
        (event.key === 'Enter' || event.key === 'Tab') &&
        menuItemCount > 0
      ) {
        event.preventDefault();

        if (commandMenuMode === 'systems') {
          const item = filteredSystems[selectedItemIndex];
          if (item) replaceActiveMention('/system ' + item.name + ' ');
        } else if (commandMenuMode === 'skills') {
          const selectedSkill =
            filteredSkills[selectedItemIndex];

          if (selectedSkill) {
            handleSkillSelect(selectedSkill);
          }
        } else if (commandMenuMode === 'extensions') {
          const selectedExtension =
            filteredExtensions[selectedItemIndex];

          if (selectedExtension) {
            handleExtensionSelect(selectedExtension);
          }
        } else if (commandMenuMode === 'agents') {
          const selectedAgentItem = filteredAgents[selectedItemIndex];

          if (selectedAgentItem) {
            handleAgentSelect(selectedAgentItem);
          }
        } else if (commandMenuMode === 'mcp') {
          const selectedServer = filteredMcpServers[selectedItemIndex];

          if (selectedServer) {
            handleMcpServerSelect(selectedServer);
          }
        } else {
          // Use the same command definition that renders the menu. This
          // prevents keyboard selection from drifting away from the item
          // the user sees (the old index map swapped MCP and Agent).
          const commandItem = filteredCommands[selectedItemIndex]?.command;

          if (commandItem) {
            handleSelectCommand(commandItem);
          }
        }

        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        setIsResourceMenuOpen(false);
        setIsModelMenuOpen(false);
        closeCommandMenu();
        return;
      }
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();

      if (canSend) {
        void handleSend().catch(() => undefined);
      }
    }
  };
  const handleTextareaScroll = (
    event: React.UIEvent<HTMLTextAreaElement>,
  ) => {
    if (highlightContentRef.current) {
      highlightContentRef.current.style.transform = `translateY(-${event.currentTarget.scrollTop}px)`;
    }
  };

  const loadSuffix = commandMenuMode === "systems" ? { isLoading: false, error: systemError } :
    commandMenuMode === 'extensions'
      ? {
          isLoading: isLoadingExtensions,
          error: extensionsError,
        }
      : commandMenuMode === 'agents'
        ? {
            isLoading: isLoadingAgents,
            error: agentsError,
          }
        : commandMenuMode === 'mcp'
          ? {
              isLoading: isLoadingMcp,
              error: mcpError,
            }
          : {
              isLoading: isLoadingSkills,
              error: skillsError,
            };
  return (
    <div className="chat-input-shell">
      <div
        ref={attachmentAreaRef}
        className="chat-input-inner"
        onDragEnter={handleComposerDragOver}
        onDragOver={handleComposerDragOver}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDraggingImages(false);
        }}
        onDrop={handleComposerDrop}
      >
        {interaction && onInteractionChoose ? (
          <ExtensionInteractionCard
            interaction={interaction}
            onChoose={onInteractionChoose}
          />
        ) : null}
        {askUserQuestion ? (
          <section
            className="ask-user-card"
            aria-labelledby={`ask-user-question-${askUserQuestion.toolCallId}`}
            aria-live="polite"
            dir="ltr"
          >
            <div className="ask-user-card__header">
              <span className="ask-user-card__eyebrow">Mocu needs your input</span>
              <span className="ask-user-card__hint">Choose an option or write a reply</span>
            </div>
            <p
              id={`ask-user-question-${askUserQuestion.toolCallId}`}
              className="ask-user-card__question"
            >
              {askUserQuestion.question}
            </p>

            {askUserQuestion.options.length > 0 ? (
              <div className="ask-user-card__options">
                {askUserQuestion.options.map((option, index) => (
                  <button
                    key={`${askUserQuestion.toolCallId}-${index}`}
                    type="button"
                    className="ask-user-card__option"
                    disabled={!onAskUserAnswer}
                    onClick={() =>
                      onAskUserAnswer?.(askUserQuestion.toolCallId, option)
                    }
                  >
                    {option}
                  </button>
                ))}
              </div>
            ) : null}

            <form
              className="ask-user-card__reply"
              onSubmit={(event) => {
                event.preventDefault();
                const answer = askUserReply.trim();
                if (!answer || !onAskUserAnswer) return;

                onAskUserAnswer(askUserQuestion.toolCallId, answer);
                setAskUserReply('');
              }}
            >
              <input
                value={askUserReply}
                onChange={(event) => setAskUserReply(event.target.value)}
                placeholder={askUserQuestion.options.length > 0 ? 'Or enter a different answer…' : 'Type your answer…'}
                aria-label="Your answer to Mocu"
              />
              <button
                type="submit"
                disabled={!askUserReply.trim() || !onAskUserAnswer}
              >
                Send
              </button>
            </form>
          </section>
        ) : null}

        {imageAttachments.length > 0 ? (
          <div className="image-attachment-strip" aria-label="Images attached to this message">
            {imageAttachments.map((attachment) => (
              <div className="image-attachment-preview" key={attachment.id}>
                <img src={attachment.dataUrl} alt={attachment.name} />
                <button
                  type="button"
                  className="image-attachment-remove"
                  onClick={() => setImageAttachments((current) => current.filter((item) => item.id !== attachment.id))}
                  aria-label={`Remove ${attachment.name}`}
                  title={`Remove ${attachment.name}`}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        ) : null}
        <div className={`chat-composer${isDraggingImages ? ' chat-composer--dragging' : ''}`}>
          {isDraggingImages ? <div className="image-drop-hint">Drop up to 3 images here</div> : null}
          <input
            ref={imageInputRef}
            className="image-attachment-input"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            onChange={handleImagePickerChange}
          />
          {isResourceMenuOpen && (
            <ResourceToggleMenu
              activeTools={activeTools}
              systems={systems} pinnedSystems={pinnedSystems}
              toggleSystem={toggleSystem}
              skills={availableSkills}
              extensions={availableExtensions}
              agents={availableAgents}
              mcpServers={availableMcpServers}
              pinnedSkillNames={pinnedSkillNames}
              pinnedExtensionIds={pinnedExtensionIds}
              pinnedAgentNames={pinnedAgents.map(agent => agent.name)}
              pinnedMcpServerIds={pinnedMcpServerIds}
              onToggleSkill={handleToggleSkill}
              onToggleExtension={handleToggleExtension}
              onToggleAgent={handleToggleAgent}
              onToggleMcpServer={handleToggleMcpServer}
              isLoading={
                isLoadingSkills ||
                isLoadingExtensions ||
                isLoadingAgents ||
                isLoadingMcp
              }
              error={
                systemError ?? skillsError ??
                extensionsError ??
                agentsError ??
                mcpError
              }
              onClose={() => { setIsResourceMenuOpen(false); textareaRef.current?.focus(); }}
            />
          )}


          {isFileMentionMenuOpen && (
            <FileMentionMenu
              projectName={
                normalizedProjectPath
                  ?.split('\\').join('/')
                  .split('/')
                  .filter(Boolean)
                  .pop() ?? 'Project'
              }
              directoryPath={activeFileMentionDirectory}
              entries={filteredProjectEntries}
              selectedIndex={selectedItemIndex}
              isLoading={isLoadingProjectEntries}
              error={projectEntriesError}
              hasProject={normalizedProjectPath !== null}
              isDeepSearch={isDeepFileSearch}
              onSelect={handleProjectEntrySelect}
              onOpenDirectory={handleFileDirectoryChange}
              onGoBack={handleFileDirectoryBack}
              onHover={setSelectedItemIndex}
            />
          )}

          {isCommandMenuOpen && (
            <CommandMenu
              mode={commandMenuMode ?? 'commands'}
              commandQuery={
                commandMenuMode === 'commands'
                  ? activeCommandNameQuery
                  : activeCommandQuery
              }
              systems={filteredSystems}
              onSelectSystem={item => replaceActiveMention('/system ' + item.name + ' ')}
              commands={filteredCommands}
              skills={filteredSkills}
              extensions={filteredExtensions}
              agents={filteredAgents}
              mcpServers={filteredMcpServers}
              selectedIndex={selectedItemIndex}
              isLoading={loadSuffix.isLoading}
              error={loadSuffix.error}
              onSelectCommand={handleSelectCommand}
              onSelectSkill={handleSkillSelect}
              onSelectExtension={handleExtensionSelect}
              onSelectAgent={handleAgentSelect}
              onSelectMcpServer={handleMcpServerSelect}
              onHover={setSelectedItemIndex}
            />
          )}

          <div className="chat-input-editor">
            <div
              ref={highlightRef}
              className="chat-input-highlight"
              aria-hidden="true"
              dir={inputDirection}
              style={{ direction: inputDirection }}
            >
              <div
                ref={highlightContentRef}
                className="chat-input-highlight-scroll"
              >
                <SlashMentionText
                  content={safeValue}
                  className="chat-input-highlight-content"
                  resourceNames={mentionResourceNames}
                />
              </div>
            </div>

            <textarea
            ref={textareaRef}
            autoFocus={autoFocus}
            value={safeValue}
            readOnly={speech.isRecording}
            onChange={handleMessageChange}
            onKeyDown={handleKeyDown}
            onClick={handleTextareaSelection}
            onKeyUp={(event) => {
              if (
                event.key !== 'ArrowUp' &&
                event.key !== 'ArrowDown' &&
                event.key !== 'Enter' &&
                event.key !== 'Escape' &&
                event.key !== 'Tab'
              ) {
                handleTextareaSelection(event);
              }
            }}
            onScroll={handleTextareaScroll}
            placeholder={
              interactionActive
                ? interactionInputEnabled
                  ? interactionInputPlaceholder ?? `Message ${interaction?.extensionName ?? 'the extension'}…`
                  : 'Choose an action above to continue'
                : remoteExecution?.live ? 'Message with server backup…' : remoteSelected ? 'Send a text message to your server…' : `Message ${agentName}`
            }
            rows={1}
            dir={inputDirection}
            disabled={
              interactionActive
                ? !interactionInputEnabled
                : isLoading
            }
            aria-label={
              interactionActive
                ? `Reply to ${interaction?.extensionName ?? 'extension'}`
                : remoteSelected ? 'Message on personal server' : `Message ${agentName}`
            }
            aria-expanded={isCommandMenuOpen || isFileMentionMenuOpen}
            aria-controls={
              isFileMentionMenuOpen
                ? 'file-mention-menu-list'
                : isCommandMenuOpen
                  ? 'command-menu-list'
                  : undefined
            }
            />
            {speech.isTranscribing ? (
              <div className="voice-transcription-status" role="status" aria-live="polite">
                <RefreshCw size={13} className="voice-recorder-spinner" aria-hidden="true" />
                <span>Converting speech to text…</span>
              </div>
            ) : null}
          </div>

          <div className="chat-composer-footer">
            <div className="chat-composer-left-actions">
              <div ref={quickPanelRef} className="composer-quick-actions">
                <button
                  type="button"
                  className="composer-icon-button composer-add-button"
                  aria-label="Add to message"
                  aria-expanded={quickPanel === 'add'}
                  title="Add to message"
                  disabled={isLoading || interactionActive}
                  onClick={event => toggleQuickPanel('add', event.currentTarget)}
                >
                  <Plus size={18} />
                </button>
                {remoteExecution && !interactionActive && (
                  <button
                    type="button"
                    className="composer-menu-button composer-destination-button"
                    data-remote={destination !== 'local'}
                    aria-label={`Where the message runs: ${currentDestination.label}${remoteSelected ? `. ${connectionLabel}` : ''}`}
                    aria-expanded={quickPanel === 'destination'}
                    title={`${currentDestination.label} · ${remoteSelected ? connectionLabel : currentDestination.description}`}
                    disabled={isLoading}
                    onClick={event => toggleQuickPanel('destination', event.currentTarget)}
                  >
                    <currentDestination.Icon size={15} />
                    <span className="composer-destination-label">{currentDestination.label}</span>
                    {remoteSelected && <span className="composer-connection-dot" data-connection={connection} aria-hidden="true" />}
                    <ChevronDown size={12} aria-hidden="true" />
                  </button>
                )}
                {quickPanel === 'add' && (
                  <div className="composer-popover" role="group" aria-label="Add to message">
                    <span className="composer-popover-title">Add to message</span>
                    {!remoteSelected && (
                      <button
                        type="button"
                        disabled={isPreparingImages || imageAttachments.length >= 3}
                        title={isPreparingImages ? 'Preparing images…' : `Attach images (${imageAttachments.length}/3)`}
                        onClick={() => { setQuickPanel(null); imageInputRef.current?.click(); }}
                      >
                        <Paperclip size={16} /> <span>Attach images</span>
                      </button>
                    )}
                    {normalizedProjectPath && (
                      <button type="button" onClick={() => insertShortcut('@')}>
                        <AtSign size={16} /> <span>Project files</span> <kbd>@</kbd>
                      </button>
                    )}
                    <button type="button" onClick={() => insertShortcut('/')}>
                      <Slash size={16} /> <span>Commands</span> <kbd>/</kbd>
                    </button>
                    <p>Shift + Enter for a new line</p>
                  </div>
                )}
                {quickPanel === 'destination' && remoteExecution && !interactionActive && (
                  <div className="composer-popover" role="group" aria-label="Where the message runs">
                    <span className="composer-popover-title">Run on</span>
                    {destinations.map(({ id, label, Icon, description }) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={id === destination}
                        onClick={() => {
                          setQuickPanel(null);
                          setSendError(null);
                          if (id === 'backup') void remoteExecution.onSelect(false, true);
                          else void remoteExecution.onSelect(id === 'server');
                          textareaRef.current?.focus();
                        }}
                      >
                        <Icon size={16} />
                        <span>{label}<small>{description}</small></span>
                        {id === destination && <Check size={15} className="composer-option-check" />}
                      </button>
                    ))}
                    <div className="composer-destination-details">
                      <button type="button" onClick={() => {
                        setQuickPanel(null);
                        remoteExecution.onOpenStatus();
                      }}>
                        <i className="composer-connection-dot" data-connection={connection} aria-hidden="true" />
                        <span>Server status<small role="status">{connectionLabel}</small></span>
                        <ArrowUpRight size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {!remoteSelected && (
              <button
                type="button"
                className="composer-menu-button chat-tools-button"
                onClick={() => {
                  closeCommandMenu();
                  closeFileMentionMenu();
                  setQuickPanel(null);
                  setIsModelMenuOpen(false);
                  setIsEffortMenuOpen(false);
                  setIsResourceMenuOpen(open => !open);
                }}
                aria-label={`Chat tools${activeTools.length ? `, ${activeTools.length} active` : ''}`}
                aria-expanded={isResourceMenuOpen}
                title="Manage tools and agents for this chat"
              >
                <Blocks size={15} />
                <span className="composer-tools-label">Tools</span>
                {activeTools.length > 0 && <span className="composer-tools-count">{activeTools.length}</span>}
              </button>
              )}

              <div
                ref={modelSelectorRef}
                className="model-selector-anchor"
              >
                <button
                  type="button"
                  className={`composer-menu-button model-selector-button${
                    selectedModel ? ' composer-menu-button--active' : ''
                  }${usesChatGpt ? ' model-selector-button--chatgpt' : ''}`}
                  onClick={handleToggleModelMenu}
                  aria-label={remoteSelected ? 'Choose the server agent model' : usesChatGpt ? `Choose a ChatGPT model, current model ${activeModelLabel}` : 'Choose the model for the main agents'}
                  aria-expanded={isModelMenuOpen}
                  title={`Choose model · ${activeModelLabel}`}
                >
                  <span className="model-selector-button-label">
                    {activeModelLabel.slice(activeModelLabel.lastIndexOf('/') + 1)}
                  </span>
                  <ChevronDown
                    size={13}
                    strokeWidth={2.2}
                    className={
                      isModelMenuOpen
                        ? 'model-selector-chevron model-selector-chevron--open'
                        : 'model-selector-chevron'
                    }
                  />
                </button>

                {isModelMenuOpen && (
                  <div
                    className="model-selector-menu"
                    role="listbox"
                    aria-label="Available models"
                  >
                    <div className="model-selector-header">
                      <div className="model-selector-heading-row">
                        <div className="model-selector-heading">
                          <span className="model-selector-heading-icon">
                            <Search size={13} strokeWidth={2.4} />
                          </span>
                          <span>{remoteSelected ? 'Server models' : usesChatGpt ? 'ChatGPT models' : 'Choose a model'}</span>
                        </div>
                        {!usesChatGpt && (
                          <span className="model-selector-count">
                            {availableModels.length > 0 ? `${availableModels.length} available` : remoteSelected ? 'Server models' : 'Gateway models'}
                          </span>
                        )}
                      </div>

                      <div className="model-selector-search">
                        <Search size={15} strokeWidth={2} />
                        <input
                          type="search"
                          value={modelSearchQuery}
                          onChange={(event) =>
                            setModelSearchQuery(event.target.value)
                          }
                          onKeyDown={handleModelSearchKeyDown}
                          placeholder="Search by model name or ID"
                          aria-label="Search available models"
                          autoFocus
                        />
                        {modelSearchQuery && (
                          <button
                            type="button"
                            className="model-selector-clear"
                            onClick={() => setModelSearchQuery('')}
                            aria-label="Clear model search"
                          >
                            <X size={13} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="model-selector-list">
                      <button
                        type="button"
                        role="option"
                        aria-selected={selectedModel === null}
                        className={`model-selector-item${
                          selectedModel === null
                            ? ' model-selector-item--selected'
                            : ''
                        }`}
                        onClick={() => handleModelSelect(null)}
                      >
                        <span className="model-selector-item-icon model-selector-item-icon--default">
                          <Blocks size={14} strokeWidth={2.1} />
                        </span>
                        <span className="model-selector-item-copy">
                          <span className="model-selector-item-name">
                            {remoteSelected ? 'Server default' : usesChatGpt ? 'Account default' : modelLabel}
                          </span>
                          <span className="model-selector-item-description">
                            {remoteSelected || usesChatGpt ? defaultModelLabel : 'Use the configured default model'}
                          </span>
                        </span>
                        {selectedModel === null && (
                          <Check
                            size={16}
                            className="model-selector-check"
                            strokeWidth={2.5}
                          />
                        )}
                      </button>

                      <div className="model-selector-divider" />

                      {isLoadingModels && (
                        <div className="model-selector-status">
                          <RefreshCw size={14} className="model-selector-spinner" />
                          <span>Loading models&hellip;</span>
                        </div>
                      )}

                      {modelsError && (
                        <div className="model-selector-error">
                          <span>{modelsError}</span>
                          <button
                            type="button"
                            onClick={() => void loadModels()}
                          >
                            Try again
                          </button>
                        </div>
                      )}

                      {!isLoadingModels &&
                        !modelsError &&
                        filteredModels.length === 0 && (
                          <div className="model-selector-empty">
                            <Search size={18} />
                            <strong>No models found</strong>
                            <span>{remoteSelected && !modelSearchQuery ? 'Check your model provider and worker in Server.' : 'Try a different name or model ID.'}</span>
                          </div>
                        )}

                      {!isLoadingModels &&
                        !modelsError &&
                        filteredModels.map((model) => (
                          <button
                            key={model.id}
                            type="button"
                            role="option"
                            aria-selected={selectedModel === model.id}
                            className={`model-selector-item${
                              selectedModel === model.id
                                ? ' model-selector-item--selected'
                                : ''
                            }`}
                            onClick={() => handleModelSelect(model.id)}
                            title={model.id}
                          >
                            <span className="model-selector-item-icon">
                              <span className="model-selector-model-dot" />
                            </span>
                            <span className="model-selector-item-copy">
                              <span className="model-selector-item-name">
                                {model.name ?? model.id}
                              </span>
                              {(!usesChatGpt || !model.name) && (
                                <span className="model-selector-item-description">{model.id}</span>
                              )}
                            </span>
                            {selectedModel === model.id && (
                              <Check
                                size={16}
                                className="model-selector-check"
                                strokeWidth={2.5}
                              />
                            )}
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </div>

              {hasReasoningSupport || remoteSelected ? (
                <div
                  ref={effortSelectorRef}
                  className="effort-selector-anchor"
                >
                  <button
                    type="button"
                    className={`composer-menu-button effort-selector-button${
                      selectedReasoningEffort
                        ? ' composer-menu-button--active'
                        : ''
                    }`}
                    onClick={() => {
                      setQuickPanel(null);
                      setIsResourceMenuOpen(false);
                      closeCommandMenu();
                      closeFileMentionMenu();
                      setIsModelMenuOpen(false);
                      setIsEffortMenuOpen((open) => !open);
                    }}
                    aria-label={remoteSelected ? 'Choose the server agent thinking level' : 'Choose the thinking level'}
                    aria-expanded={isEffortMenuOpen}
                    title={serverThinkingStatus ?? `Thinking · ${selectedReasoningEffort ?? (remoteSelected || usesChatGpt ? 'Default' : effortLabel)}`}
                  >
                    <Brain size={16} />
                    {remoteSelected && <span>Thinking</span>}
                  </button>

                  {isEffortMenuOpen && (
                    <div
                      className="model-selector-menu effort-selector-menu"
                      role="listbox"
                      aria-label="Thinking level"
                    >
                      <div className="model-selector-list">
                        {serverThinkingStatus && <div className="model-selector-status">{serverThinkingStatus}</div>}
                        <button
                          type="button"
                          role="option"
                          aria-selected={selectedReasoningEffort === null}
                          className={`model-selector-item${
                            selectedReasoningEffort === null
                              ? ' model-selector-item--selected'
                              : ''
                          }`}
                          onClick={() => handleReasoningEffortSelect(null)}
                        >
                          <span className="model-selector-item-copy">
                            <span className="model-selector-item-name">Default</span>
                            <span className="model-selector-item-description">
                              Use the model’s default thinking level
                            </span>
                          </span>
                          {selectedReasoningEffort === null && (
                            <Check
                              size={16}
                              className="model-selector-check"
                              strokeWidth={2.5}
                            />
                          )}
                        </button>

                        {supportedReasoningEfforts.map((effort) => (
                          <button
                            key={effort}
                            type="button"
                            role="option"
                            aria-selected={selectedReasoningEffort === effort}
                            className={`model-selector-item${
                              selectedReasoningEffort === effort
                                ? ' model-selector-item--selected'
                                : ''
                            }`}
                            onClick={() => handleReasoningEffortSelect(effort)}
                          >
                            <span className="model-selector-item-copy">
                              <span className="model-selector-item-name">
                                {effort.charAt(0).toUpperCase() + effort.slice(1)}
                              </span>
                              <span className="model-selector-item-description">
                                {effort === 'none'
                                  ? 'Turn off extended reasoning'
                                  : effort === 'high' || effort === 'xhigh' || effort === 'max'
                                  ? 'Use more reasoning for complex tasks'
                                  : effort === 'minimal' || effort === 'low'
                                    ? 'Use less reasoning for faster responses'
                                    : 'Use balanced reasoning'}
                              </span>
                            </span>
                            {selectedReasoningEffort === effort && (
                              <Check
                                size={16}
                                className="model-selector-check"
                                strokeWidth={2.5}
                              />
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            {speech.isRecording ? (
              <div
                className="voice-recorder-inline"
                role="status"
                aria-live="polite"
                aria-label="Recording voice input"
              >
                <span className="voice-recorder-dot" aria-hidden="true" />

                <div className="voice-recorder-wave" aria-hidden="true">
                  {speech.levels.map((level, index) => (
                    <span
                      key={index}
                      style={{
                        height: `${Math.max(10, Math.round(level * 100))}%`,
                      }}
                    />
                  ))}
                </div>

                <span className="voice-recorder-timer">
                  {formatVoiceElapsed(speech.elapsedMs)}
                </span>

                {speech.isTranscribing ? (
                  <RefreshCw
                    size={12}
                    className="voice-recorder-spinner"
                    aria-label="Transcribing"
                  />
                ) : null}

                {speech.error ? (
                  <span className="voice-recorder-error">{speech.error}</span>
                ) : null}

                <button
                  type="button"
                  className="voice-recorder-cancel"
                  onClick={handleVoiceCancel}
                  aria-label="Cancel voice input"
                  title="Cancel (Esc)"
                >
                  <X size={14} />
                </button>
              </div>
            ) : null}

            <div className="chat-composer-right-actions">
              <button
                type="button"
                className={`composer-icon-button${
                  speech.isRecording
                    ? ' composer-icon-button--recording'
                    : ''
                }`}
                onClick={handleVoiceButtonClick}
                aria-label={
                  speech.isRecording
                    ? 'Stop recording'
                    : 'Voice input (speech to text)'
                }
                title={speech.isRecording ? 'Stop recording' : 'Voice input'}
              >
                {speech.isRecording ? (
                  <Square size={15} fill="currentColor" />
                ) : (
                  <Mic size={17} />
                )}
              </button>

              {remoteExecution?.preparing ? (
                <button type="button" className="send-button" disabled aria-label="Preparing server request">
                  <LoaderCircle size={17} className="server-chat-spinner" aria-hidden="true" />
                </button>
              ) : isLoading && !(interactionInputEnabled && safeValue.trim()) ? (
                <button
                  type="button"
                  className="send-button send-button--stop"
                  onClick={onStop}
                  aria-label="Stop generating"
                >
                  <Square size={15} fill="currentColor" />
                </button>
              ) : (
                <button
                  type="button"
                  className="send-button"
                  onClick={() => void handleSend().catch(() => undefined)}
                  disabled={!canSend}
                  aria-label={
                    interactionActive
                      ? `Send reply to ${interaction?.extensionName ?? 'extension'}`
                      : remoteSelected ? 'Send message to personal server' : 'Send message on this PC'
                  }
                >
                  <ArrowUp size={19} />
                </button>
              )}
            </div>
          </div>
        </div>


        {sendError ? (
          <p className="chat-input-error" role="alert">
            {sendError}
          </p>
        ) : null}

      </div>
    </div>
  );
}
