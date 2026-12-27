import { z } from 'zod';
import { readFile, stat } from '@tauri-apps/plugin-fs';
import { loadSystems, storeSystems, validateGraph, BUILD_SYSTEMS_CHANGED } from '../build/storage';
import { executeSystem, type System } from '../build/system';
import { loadCatalog } from '../build/resources';
import { readBuildRuns } from '../build/run-history';
import { findArchivedBuildRun } from '../build/run-archive';
import { buildEdgeSchema, buildNodeSchema } from '../services/ai/tools/build-system-tool';
import { deleteDoc, readDoc, saveDoc } from '../chat/docs/doc-storage';
import { updateDocFields } from '../chat/docs/doc-generator';
import { listDocs, searchDocs } from '../chat/docs/doc-search';
import { docNameToSlug } from '../chat/docs/doc-frontmatter';
import { deleteNote, listNotes, readNote, saveNote, updateNote } from '../chat/notes/note-storage';
import { clearScheduleLogs, deleteScheduleLog, getSchedule, getScheduleLog, listScheduleLogs, listSchedules } from '../schedule/storage';
import { queueScheduleRun, rerunScheduleLog } from '../schedule/scheduler';
import { history, removeRule, rules, save as saveRule } from '../triggers/store';
import { definition as triggerDefinition, sources } from '../triggers/types';
import { event, emitEvent } from '../triggers/events';
import { samples, simulate } from '../triggers/engine';
import { DESKTOP_DOCS_CHANGED, DESKTOP_NOTES_CHANGED } from './desktop-events';
import { createLocalSchedule, removeLocalSchedule, replaceLocalSchedule, scheduleFields } from './desktop-schedules';
import { absolutePath, command, empty, found, id, withId } from './command';
import { resourceCommands } from './desktop-resources';
import { getJob, startJob } from './desktop-jobs';
import { workspaceCommands } from './desktop-workspace';
import { settingsCommands } from './desktop-settings';
import { serverCommands } from './desktop-server';
import { appCommands } from './desktop-app';
import { vpsCommands } from './desktop-vps';
import { architectureDesignTemplate, exportBuildArchitecture } from '../build/architecture-markdown';
import { readArchitectureFile } from '../build/architecture-zip';
import { architectureFileLimit } from '../build/architecture-attachment';
import { packageInstaller } from '../build/package-installer';
import { assistantGraph } from '../build/assistant-graph';

async function buildPackage(path: string, action: 'preview' | 'install', signal: AbortSignal) {
  const info = await stat(path);
  if (!info.isFile || info.size > architectureFileLimit) throw new Error('Choose a Build package ZIP within the size limit');
  const name = path.split(/[\\/]/).pop() ?? 'package.zip';
  const attachment = await readArchitectureFile(new File([await readFile(path)], name));
  const [installer] = packageInstaller(attachment, assistantGraph(undefined, '', () => {}), { onInstalled: () => {} });
  const result = await found(installer, 'Build package manifest').invoke({ action }, { signal });
  return JSON.parse(result);
}

const title = z.string().trim().min(1).max(150);
const file = z.string().regex(/^[^/\\:\u0000-\u001f]+\.md$/i).refine(name => !name.includes('..'));
const confirmed = z.literal(true);
const body = z.string();
const docFields = z.strictObject({ title, description: z.string(), keywords: z.array(z.string()), body });
const noteFields = z.strictObject({ title, body: z.string().trim().min(1) });
const graphFields = {
  name: title, projectPath: z.string().optional(), nodes: z.array(buildNodeSchema), edges: z.array(buildEdgeSchema),
};
const withFile = z.strictObject({ file });

function notify(event: string) { window.dispatchEvent(new Event(event)); }

function saveSystems(systems: System[]) {
  storeSystems(systems);
  notify(BUILD_SYSTEMS_CHANGED);
}

type Job = {
  id: string;
  systemId: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  startedAt: string;
  endedAt?: string;
  historyId?: string;
  output?: unknown;
  error?: string;
  steps: Record<string, string>;
};
const jobs = new Map<string, { job: Job; controller: AbortController }>();

function runSystem(system: System, input: unknown, overrideInput: boolean) {
  validateGraph(system);
  if ([...jobs.values()].filter(({ job }) => job.status === 'running').length >= 4) {
    throw new Error('Four CLI workflow runs are already active');
  }
  for (const [key, { job }] of jobs) {
    if (jobs.size < 32) break;
    if (job.status !== 'running') jobs.delete(key);
  }
  const job: Job = {
    id: crypto.randomUUID(), systemId: system.id, status: 'running', startedAt: new Date().toISOString(),
    steps: Object.create(null),
  };
  const controller = new AbortController();
  jobs.set(job.id, { job, controller });
  void (async () => {
    try {
      job.output = (await executeSystem(system, await loadCatalog(), input, controller.signal,
        (node, status) => { job.steps[node] = status; }, [], undefined, [],
        trace => { job.historyId = trace.id; }, { overrideInput })) ?? null;
      job.status = 'completed';
    } catch (error) {
      job.status = controller.signal.aborted ? 'cancelled' : 'failed';
      job.error = error instanceof Error ? error.message : String(error);
    } finally {
      job.endedAt = new Date().toISOString();
    }
  })();
  return { id: job.id, status: job.status };
}

const commands = {
  ...resourceCommands,
  ...workspaceCommands,
  ...settingsCommands,
  ...serverCommands,
  ...appCommands,
  ...vpsCommands,
  'job.get': command('Read a desktop operation result', withId, ({ id }) => getJob(id)),
  'system.list': command('List saved Build systems', empty,
    () => loadSystems().map(({ id, name }) => ({ id, name }))),
  'system.get': command('Read the full Build graph', withId,
    ({ id }) => found(loadSystems().find(item => item.id === id), 'System')),
  'system.architecture': command('Export a Markdown architecture for a saved workflow',
    withId.extend({ includeRun: z.boolean().default(false) }),
    ({ id, includeRun }) => startJob('system.architecture', () => exportBuildArchitecture(id, includeRun))),
  'system.design-template': command('Generate the external design brief template', empty, architectureDesignTemplate),
  'system.package-preview': command('Inspect a Build ZIP before installation', z.strictObject({ path: absolutePath }),
    ({ path }) => startJob('system.package-preview', signal => buildPackage(path, 'preview', signal))),
  'system.package-install': command('Install a Build ZIP after desktop approval', z.strictObject({ path: absolutePath }),
    ({ path }) => startJob('system.package-install', signal => buildPackage(path, 'install', signal))),
  'system.validate': command('Check saved graph wiring', withId, ({ id }) => {
    validateGraph(found(loadSystems().find(item => item.id === id), 'System'));
    return { valid: true };
  }),
  'system.create': command('Create a Build graph; nodes and edges default to empty', z.strictObject({
    ...graphFields, nodes: graphFields.nodes.default([]), edges: graphFields.edges.default([]),
  }), graph => {
    const system: System = { ...graph, id: crypto.randomUUID(), projectPath: graph.projectPath ?? '' };
    validateGraph(system);
    saveSystems([...loadSystems(), system]);
    return system;
  }),
  'system.update': command('Change graph fields; nodes and edges replace their respective arrays', z.strictObject({
    id, changes: z.strictObject(graphFields).partial(), expected: z.string().optional(),
  }), ({ id, changes, expected }) => {
    const systems = loadSystems();
    const existing = found(systems.find(item => item.id === id), 'System');
    if (expected !== undefined && JSON.stringify(existing) !== expected) {
      throw new Error('System changed; read it again before updating');
    }
    const updated: System = { ...existing, ...changes };
    validateGraph(updated);
    saveSystems(systems.map(item => item.id === id ? updated : item));
    return updated;
  }),
  'system.delete': command('Delete a saved graph; existing references may no longer run',
    z.strictObject({ id, confirm: confirmed }), ({ id }) => {
      const systems = loadSystems();
      found(systems.find(item => item.id === id), 'System');
      saveSystems(systems.filter(item => item.id !== id));
      return { deleted: id };
    }),
  'system.resources': command('List Build resources and their stable references', empty, async () => {
    const { agents, skills, extensions, servers } = await loadCatalog();
    return {
      agents: agents.map(({ agentName }) => agentName), skills: skills.map(({ name }) => name),
      extensions: extensions.map(({ manifest }) => ({ id: manifest.id, commands: manifest.commands?.map(({ id }) => id) ?? [] })),
      mcp: servers.filter(({ config }) => config.enabled).map(({ config }) => ({ id: config.id, name: config.name })),
    };
  }),
  'system.run': command('Start a workflow. Set overrideInput to bypass saved Input node values for this run.', z.strictObject({
    id, input: z.json().optional(), overrideInput: z.boolean().default(false),
  }), ({ id, input, overrideInput }) => {
    if (overrideInput && input === undefined) throw new Error('overrideInput requires an explicit input.');
    const system = found(loadSystems().find(item => item.id === id), 'System');
    if (overrideInput && !system.nodes.some(node => node.kind === 'input')) {
      throw new Error('overrideInput requires a workflow with an Input node.');
    }
    return runSystem({ ...system, projectPath: '' }, input === undefined ? '' : input, overrideInput);
  }),
  'run.get': command('Read status, live step states and result of a CLI run', withId,
    ({ id }) => found(jobs.get(id), 'CLI run').job),
  'run.cancel': command('Request cancellation of a CLI workflow run', withId, ({ id }) => {
    const { job, controller } = found(jobs.get(id), 'CLI run');
    if (job.status === 'running') controller.abort();
    return { id, status: job.status, cancellationRequested: controller.signal.aborted };
  }),
  'run.history': command('List recent Build runs from GUI and CLI', z.strictObject({ systemId: id.optional() }),
    ({ systemId }) => readBuildRuns(systemId).map(({ graph, steps, ...run }) =>
      ({ ...run, systemId: graph.id, name: graph.name, stepCount: Object.keys(steps).length }))),
  'run.trace': command('Read a recorded Build trace by history ID', withId, async ({ id }) =>
    found(await findArchivedBuildRun(id) ?? readBuildRuns().find(item => item.id === id), 'Build trace')),
  'doc.list': command('List knowledge documents', empty,
    async () => (await listDocs()).map(({ body: _body, ...doc }) => doc)),
  'doc.get': command('Read a knowledge document', withFile, async ({ file }) => found(await readDoc(file), 'Document')),
  'doc.search': command('Search the local knowledge index', z.strictObject({ query: title }),
    ({ query }) => searchDocs(query)),
  'doc.create': command('Save exact Markdown and metadata without a model', docFields, async ({ body, ...meta }) => {
    const file = await saveDoc({ ...meta, id: docNameToSlug(meta.title) }, body);
    notify(DESKTOP_DOCS_CHANGED);
    return found(await readDoc(file), 'Document');
  }),
  'doc.update': command('Edit document fields while retaining the ID',
    docFields.partial().extend({ file }), async ({ file, ...fields }) => {
      const updated = await updateDocFields(file, fields);
      notify(DESKTOP_DOCS_CHANGED);
      return updated;
    }),
  'doc.delete': command('Delete a knowledge document', z.strictObject({ file, confirm: confirmed }), async ({ file }) => {
    found(await readDoc(file), 'Document');
    await deleteDoc(file);
    notify(DESKTOP_DOCS_CHANGED);
    return { deleted: file };
  }),
  'note.list': command('List notes', empty,
    async () => (await listNotes()).map(({ body: _body, ...note }) => note)),
  'note.get': command('Read a note', withFile, async ({ file }) => found(await readNote(file), 'Note')),
  'note.create': command('Create a note', noteFields.partial({ title: true }), async ({ title, body }) => {
    const file = await saveNote(body, title);
    notify(DESKTOP_NOTES_CHANGED);
    return found(await readNote(file), 'Note');
  }),
  'note.update': command('Edit a note', noteFields.partial().extend({ file }), async ({ file, ...fields }) => {
    const updated = await updateNote(file, fields);
    notify(DESKTOP_NOTES_CHANGED);
    return updated;
  }),
  'note.delete': command('Delete a note', z.strictObject({ file, confirm: confirmed }), async ({ file }) => {
    found(await readNote(file), 'Note');
    await deleteNote(file);
    notify(DESKTOP_NOTES_CHANGED);
    return { deleted: file };
  }),
  'schedule.list': command('List saved schedules', empty, listSchedules),
  'schedule.get': command('Read a saved schedule', withId, async ({ id }) => found(await getSchedule(id), 'Schedule')),
  'schedule.create': command('Create a local schedule', scheduleFields, createLocalSchedule),
  'schedule.replace': command('Replace a local schedule', z.strictObject({ id, schedule: scheduleFields }),
    ({ id, schedule }) => replaceLocalSchedule(id, schedule)),
  'schedule.delete': command('Delete a local schedule', z.strictObject({ id, confirm: confirmed }),
    ({ id }) => removeLocalSchedule(id)),
  'schedule.logs': command('List recent schedule run logs', empty, listScheduleLogs),
  'schedule.run': command('Manually run an existing local schedule', withId, ({ id }) => startJob('schedule.run', async () => {
    const item = found(await getSchedule(id), 'Schedule');
    if (item.remote || item.status === 'running') throw new Error('Choose a local schedule that is not running');
    return queueScheduleRun(item);
  })),
  'schedule.log': command('Read a schedule run log', withId, async ({ id }) => found(await getScheduleLog(id), 'Schedule log')),
  'schedule.rerun': command('Repeat a previous schedule run', withId, ({ id }) =>
    startJob('schedule.rerun', async () => rerunScheduleLog(found(await getScheduleLog(id), 'Schedule log')))),
  'schedule.log-delete': command('Delete a finished schedule log', withId.extend({ confirm: confirmed }),
    async ({ id }) => ({ deleted: await deleteScheduleLog(id) })),
  'schedule.logs-clear': command('Clear finished schedule logs', z.strictObject({ confirm: confirmed }),
    async () => { await clearScheduleLogs(); return { cleared: true }; }),
  'trigger.list': command('List saved trigger rules', empty, rules),
  'trigger.get': command('Read a trigger rule', withId, async ({ id }) =>
    found((await rules()).find(rule => rule.id === id), 'Trigger')),
  'trigger.create': command('Create a trigger rule, paused by default', triggerDefinition.strict(),
    rule => saveRule({ ...rule, id: crypto.randomUUID(), updated: 0 })),
  'trigger.replace': command('Replace a trigger rule; first read its current definition', z.strictObject({
    id, rule: triggerDefinition.strict(),
  }), async ({ id, rule }) => {
    found((await rules()).find(item => item.id === id), 'Trigger');
    return saveRule({ ...rule, id, updated: 0 });
  }),
  'trigger.delete': command('Delete a trigger rule', z.strictObject({ id, confirm: confirmed }), async ({ id }) => {
    found((await rules()).find(rule => rule.id === id), 'Trigger');
    await removeRule(id);
    return { deleted: id };
  }),
  'trigger.history': command('List recent trigger runs', z.strictObject({ id: id.optional() }), ({ id }) => history(id)),
  'trigger.test': command('Simulate a saved trigger without executing its action',
    withId.extend({ text: z.string().optional() }), ({ id, text }) => startJob('trigger.test', async () => {
      const rule = found((await rules()).find(item => item.id === id), 'Trigger');
      return simulate(rule, text === undefined ? await samples(rule) : [
        event(rule.source === 'chat.message.any' ? 'chat.message.user' : rule.source, text, {
          origin: rule.folder || rule.origin, path: rule.path, chat: rule.chat ?? '',
        }),
      ]);
    })),
  'trigger.emit': command('Emit a custom event for the configured trigger engine',
    z.strictObject({ type: z.enum(sources).extract(['custom']), text: z.string(), data: z.json().optional() }),
    ({ type, text, data }) => { emitEvent(type, text, { data }); return { emitted: true }; }),
};

const envelope = z.strictObject({ command: z.string(), args: z.unknown() });
let pending: Promise<unknown> = Promise.resolve();

export async function dispatchDesktopCommand(request: unknown): Promise<unknown> {
  const { command, args } = envelope.parse(request);
  if (command === 'commands') {
    empty.parse(args);
    return { version: 1, commands: Object.entries(commands).map(([name, { description, schema }]) => ({
      name, description, input: z.toJSONSchema(schema, { io: 'input' }),
    })) };
  }
  if (!Object.prototype.hasOwnProperty.call(commands, command)) throw new Error('Unknown desktop command: ' + command);
  const operation = commands[command as keyof typeof commands];
  if (!/^(doc|note|trigger)\.(create|update|replace|delete)$/.test(command)) return operation.run(args);
  const next = pending.then<unknown>(() => operation.run(args));
  pending = next.catch(() => undefined);
  return next;
}
