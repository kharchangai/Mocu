import { z } from 'zod';
import { absolutePath, command, confirmId, empty, found, id, withId } from './command';
import { startJob } from './desktop-jobs';
import { REASONING_EFFORTS } from '../services/ai/reasoning';
import { applyProjectFileRestore, getProjectFileHistory, getProjectHistory, prepareProjectFileRestore } from '../services/ai/project-history';
import { readProjectFile } from '../runtime/desktop/project-sync';

type Workspace = {
  chats: () => { id: string; title: string; projectPath?: string; messages: unknown[] }[];
  projects: () => { path: string; name: string; description: string }[];
  openChat: (id: string) => void;
  newChat: () => void;
  renameChat: (id: string, title: string) => void;
  deleteChat: (id: string) => void;
  openProject: (path: string) => Promise<void>;
  createProject: (name: string, description: string, parent: string) => Promise<void>;
  updateProject: (path: string, name: string, description: string) => void;
  deleteProject: (path: string, deleteFolder: boolean) => Promise<void>;
  closeProject: () => void;
  navigate: (page: string) => void;
  openApp?: (id: string) => Promise<void>;
};
const chatOptions = z.strictObject({
  text: z.string().trim(), chatId: id.nullable(), selectedAgentNames: z.array(id).optional(),
  selectedBuildSystems: z.array(id).optional(), selectedModel: id.optional(),
  selectedReasoningEffort: z.enum(REASONING_EFFORTS).optional(),
  images: z.array(absolutePath).max(3).optional(),
  fileReferences: z.array(z.strictObject({ mention: id, absolutePath })).max(24).optional(),
});
type ChatRequest = z.infer<typeof chatOptions>;
const regenerateOptions = z.strictObject({
  chatId: id, messageId: id, model: id.nullish(), reasoning: z.enum(REASONING_EFFORTS).nullish(),
});
type Composer = {
  id: string | null;
  send: (request: ChatRequest) => Promise<void>;
  stop: () => void;
  regenerate?: (request: z.infer<typeof regenerateOptions>) => Promise<void>;
  edit?: (messageId: string) => void;
};
let workspace: Workspace | undefined;
let composer: Composer | undefined;
let sending = false;

export function attachDesktopWorkspace(value: Workspace) {
  workspace = value;
  return () => { if (workspace === value) workspace = undefined; };
}

export function attachDesktopComposer(value: Composer) {
  composer = value;
  return () => { if (composer === value) composer = undefined; };
}

function view() {
  if (!workspace) throw new Error('Mocu workspace is not ready');
  return workspace;
}

function chat(id: string) {
  const item = view().chats().find(item => item.id === id);
  if (!item) throw new Error('Chat not found');
  return item;
}

function project(path: string) {
  const item = view().projects().find(item => item.path === path);
  if (!item) throw new Error('Choose the exact registered path from project.list');
  return item;
}

function activeComposer(id: string | null) {
  if (!composer || composer.id !== id) throw new Error('Open the requested chat and wait for its composer before sending');
  return composer;
}

const withPath = z.strictObject({ path: absolutePath });

function chatJob(kind: string, work: () => Promise<void>) {
  if (sending) throw new Error('A CLI chat action is already running');
  const job = startJob(kind, async () => {
    try { await work(); }
    finally { sending = false; }
  });
  sending = true;
  return job;
}

export const workspaceCommands = {
  'app.open': command('Open a Mocu page by its sidebar ID', z.strictObject({ page: id }),
    ({ page }) => { view().navigate(page); return { page }; }),
  'app.open-extension': command('Open an installed extension interface', withId,
    async ({ id }) => { await found(view().openApp, 'Extension app navigation')(id); return { opened: id }; }),
  'chat.list': command('List conversations in Mocu', empty,
    () => view().chats().map(({ messages, ...chat }) => ({ ...chat, messageCount: messages.length }))),
  'chat.get': command('Read a saved conversation', withId, ({ id }) => chat(id)),
  'chat.open': command('Open a saved conversation', withId, ({ id }) => {
    chat(id); view().openChat(id); return { opened: id };
  }),
  'chat.new': command('Open a new normal chat', empty, () => {
    view().newChat(); return { chatId: null };
  }),
  'chat.rename': command('Rename a conversation', withId.extend({ title: id }), ({ id, title }) => {
    chat(id); view().renameChat(id, title); return { id, title };
  }),
  'chat.delete': command('Delete a conversation', confirmId, ({ id }) => {
    chat(id); view().deleteChat(id); return { deleted: id };
  }),
  'chat.send': command('Send text through the foreground chat, with matching chatId (null for a new chat)',
    chatOptions, args => {
      const active = activeComposer(args.chatId);
      if (!args.text && !args.images?.length) throw new Error('Supply text or an image');
      return chatJob('chat.send', () => active.send(args));
    }),
  'chat.regenerate': command('Replace the assistant reply to an existing user message', regenerateOptions,
    args => {
      const active = activeComposer(args.chatId);
      return chatJob('chat.regenerate', () => found(active.regenerate, 'Regenerate action')(args));
    }),
  'chat.edit-draft': command('Load an earlier message into the open composer for editing',
    z.strictObject({ chatId: id, messageId: id }),
    ({ chatId, messageId }) => { found(activeComposer(chatId).edit, 'Edit action')(messageId); return { chatId, messageId }; }),
  'chat.stop': command('Stop the foreground chat run', z.strictObject({ chatId: id.nullable() }),
    ({ chatId }) => { activeComposer(chatId).stop(); return { chatId }; }),
  'project.list': command('List registered project folders', empty, () => view().projects()),
  'project.open': command('Open and register an existing project folder', withPath, async ({ path }) => {
    await view().openProject(path); return { path };
  }),
  'project.create': command('Create a project folder under an existing parent', z.strictObject({
    parent: absolutePath, name: id, description: z.string().default(''),
  }), async ({ parent, name, description }) => {
    await view().createProject(name, description, parent);
    return { name };
  }),
  'project.update': command('Edit project metadata without renaming the folder',
    withPath.extend({ name: id, description: z.string() }), ({ path, name, description }) => {
      project(path); view().updateProject(path, name, description); return { path, name, description };
    }),
  'project.close': command('Leave the current project', empty, () => { view().closeProject(); return { closed: true }; }),
  'project.delete': command('Remove a registered project; optionally delete its folder',
    withPath.extend({ confirm: z.literal(true), deleteFolder: z.boolean().default(false) }),
    async ({ path, deleteFolder }) => { project(path); await view().deleteProject(path, deleteFolder); return { deleted: path }; }),
  'project.history': command('Read project checkpoints', withPath, ({ path }) => getProjectHistory(project(path).path)),
  'project.file-history': command('Read a project file revision history', withPath.extend({
    file: id, fromCheckpointId: id.optional(), toCheckpointId: id.optional(),
  }), ({ path, file, ...range }) => getProjectFileHistory(project(path).path, { path: file, ...range })),
  'project.file-read': command('Read a file relative to the registered project root', withPath.extend({ file: id }),
    async ({ path, file }) => found(await readProjectFile(project(path).path, file), 'Project file')),
  'project.restore-file': command('Restore a project file from a saved checkpoint', withPath.extend({
    file: id, checkpointId: id, confirm: z.literal(true), overwrite: z.boolean().default(false),
  }), async ({ path, file, checkpointId, overwrite }) => {
    const plan = await prepareProjectFileRestore(project(path).path, { path: file, checkpointId });
    if (plan.conflict && !overwrite) throw new Error('Local files changed. Review the file history before confirming an overwrite.');
    return { result: await applyProjectFileRestore(plan) };
  }),
};
