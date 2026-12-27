import { z } from 'zod';
import { absolutePath, command, confirmId, empty, found, id, withId } from './command';
import { startJob } from './desktop-jobs';
import { cancelServerRun } from '../runtime/desktop/server-status';
import {
  desktopClient, disconnectDesktop, enqueueRemote, pairedConnection, pendingRemote, receivedRemote,
  redeemDesktop, remoteVoiceEnabled, setRemoteVoiceEnabled, syncRemote, syncStatus,
} from '../runtime/desktop/remote-sync';
import {
  createLiveShare, editLiveShare, reconnectLiveShare, removeLiveShare,
  resolveShareConflict, sharesFor, syncLiveShares,
} from '../runtime/desktop/live-shares';
import { configureProject, disableProject, projectMappings, syncSelectedProjects } from '../runtime/desktop/project-sync';
import { loadProjectWorkspaces } from '../chat/services/projectWorkspaces';
import { shareDirection } from '../runtime/sync/live-share';
import { requestSchema } from '../runtime/contracts/execution';
import { loadSystems, validateGraph } from '../build/storage';
import { collectPortableGraph } from '../runtime/desktop/portable-resource';
import { prepareExtensions } from '../runtime/desktop/extension-deployment';
import { getSchedule } from '../schedule/storage';
import { freezeSchedule, returnSchedule } from '../runtime/desktop/schedule-handoff';
import { beginRuleHandoff, returnRuleHandoff, ruleHandoffs } from '../runtime/desktop/trigger-handoff';
import { rules } from '../triggers/store';

const profile = () => found(pairedConnection(), 'Paired server');
const share = (ref: string) => found(sharesFor(profile()).find(item => item.id === ref), 'Live share');
const direction = shareDirection;
const publicProfile = ({ id, scope, url, managed }: ReturnType<typeof profile>) =>
  ({ id, scope, url, managed });

export const serverCommands = {
  'system.run-server': command('Queue a saved Build workflow on the paired server or worker',
    withId.extend({
      input: z.json().default(''), placement: requestSchema.shape.placement,
      approval: requestSchema.shape.approval, snapshotId: requestSchema.shape.snapshotId,
    }), ({ id, input, placement, approval, snapshotId }) => startJob('system.run-server', async signal => {
      const selected = profile();
      const system = found(loadSystems().find(item => item.id === id), 'System');
      validateGraph(system);
      const bundle = await collectPortableGraph(system, {
        serverGui: selected.managed && placement.mode !== 'desktop_only',
        serverOnly: selected.managed && placement.mode === 'server_only',
      });
      if (placement.mode !== 'desktop_only') await prepareExtensions(selected, bundle);
      signal.throwIfAborted();
      if (pairedConnection()?.id !== selected.id) throw new Error('Paired server changed while preparing the run');
      const submissionId = crypto.randomUUID();
      await enqueueRemote({
        id: submissionId, connectionId: selected.id, url: selected.url,
        graph: bundle.graph, dependencies: bundle.dependencies, input, placement, approval,
        snapshotId, snapshotMode: snapshotId ? 'workspace' : undefined,
      });
      void syncRemote().catch(console.error);
      return { submissionId };
    })),
  'schedule.handoff': command('Transfer a pending local schedule to the paired server', withId.extend({
    confirm: z.literal(true), request: requestSchema,
  }), ({ id, request }) => startJob('schedule.handoff', async () => {
    await freezeSchedule(id, profile(), request); await syncRemote(true); return { queued: id };
  })),
  'schedule.return': command('Return a transferred schedule to this PC', withId, ({ id }) =>
    startJob('schedule.return', async () => {
      await returnSchedule(found(await getSchedule(id), 'Schedule'), profile());
      await syncRemote(true);
      return { queued: id };
    })),
  'trigger.handoffs': command('List trigger rules transferred to a server', empty, ruleHandoffs),
  'trigger.handoff': command('Forward a workflow trigger to the paired server', withId.extend({
    confirm: z.literal(true), request: requestSchema, conditionModel: id.optional(),
  }), ({ id, request, conditionModel }) => startJob('trigger.handoff', async () => {
    await beginRuleHandoff(profile(), found((await rules()).find(item => item.id === id), 'Trigger'), request, conditionModel);
    await syncRemote(true);
    return { queued: id };
  })),
  'trigger.return': command('Turn off forwarding and restore a local trigger', withId,
    ({ id }) => startJob('trigger.return', () => returnRuleHandoff(profile(), id))),
  'server.connection': command('Read the current paired server without its credentials', empty, () => {
    const current = pairedConnection();
    return { profile: current ? publicProfile(current) : null, voice: remoteVoiceEnabled(), sync: syncStatus() };
  }),
  'server.pair': command('Redeem a client pairing ticket', z.strictObject({ url: z.url(), code: id }),
    ({ url, code }) => startJob('server.pair', async () => publicProfile(await redeemDesktop(url, code)))),
  'server.disconnect': command('Disconnect the paired server', z.strictObject({ confirm: z.literal(true) }),
    async () => { await disconnectDesktop(); return { disconnected: true }; }),
  'server.status': command('Read current workers, runs and status from the paired server', empty,
    () => startJob('server.status', () => desktopClient(profile()).call('GET', '/v1/client/status'))),
  'server.runs': command('List scoped server runs', empty,
    () => startJob('server.runs', () => desktopClient(profile()).call('GET', '/v1/client/runs'))),
  'server.submit': command('Submit a published workflow release to the paired server', requestSchema,
    request => startJob('server.submit', () => desktopClient(profile()).call('POST', '/v1/client/runs', request))),
  'server.approvals': command('List scoped server approval requests', empty,
    () => startJob('server.approvals', () => desktopClient(profile()).call('GET', '/v1/client/approvals'))),
  'server.approval': command('Approve or deny one pending request on the paired server',
    confirmId.extend({ decision: z.enum(['approve', 'deny']) }), ({ id, decision }) =>
      startJob('server.approval', () => desktopClient(profile()).call('POST', '/v1/client/approvals/resolve', { id, decision }))),
  'server.cancel': command('Cancel a run on the paired server', withId, async ({ id }) => {
    await cancelServerRun(profile(), id);
    return { cancelled: id };
  }),
  'server.sync': command('Synchronize the desktop outbox and inbox', empty,
    () => startJob('server.sync', async () => { await syncRemote(true); return syncStatus(); })),
  'server.outbox': command('List pending submissions', empty, pendingRemote),
  'server.inbox': command('List received results', empty, receivedRemote),
  'server.voice': command('Set the server voice preference', z.strictObject({ enabled: z.boolean() }),
    ({ enabled }) => { setRemoteVoiceEnabled(enabled); return { enabled }; }),
  'share.list': command('List live file shares for the paired server', empty, () =>
    sharesFor(profile()).map(({ baseline: _baseline, ...item }) => item)),
  'share.create': command('Create a live file or folder share', z.strictObject({
    path: absolutePath, kind: z.enum(['file', 'folder']), direction, serverPath: id.optional(), confirm: z.literal(true),
  }), ({ path, kind, direction, serverPath }) => startJob('share.create',
    () => createLiveShare(profile(), path, kind, direction, serverPath))),
  'share.update': command('Change direction or pause a share', withId.extend({ paused: z.boolean(), direction }),
    ({ id, paused, direction }) => { share(id); editLiveShare(id, { paused, direction }); return { updated: id }; }),
  'share.delete': command('Detach a live share', confirmId, ({ id }) => startJob('share.delete', async () => {
    share(id); await removeLiveShare(profile(), id); return { detached: id };
  })),
  'share.reconnect': command('Reconnect an existing live share', withId,
    ({ id }) => startJob('share.reconnect', () => reconnectLiveShare(profile(), share(id)))),
  'share.sync': command('Synchronize all active shares', empty,
    () => startJob('share.sync', () => syncLiveShares(profile()))),
  'share.resolve': command('Resolve a share conflict in favor of the local or server copy',
    confirmId.extend({ path: id, side: z.enum(['local', 'remote']) }),
    ({ id, path, side }) => startJob('share.resolve', () => resolveShareConflict(profile(), share(id).id, path, side))),
  'mirror.list': command('List desktop project mirror mappings', empty, projectMappings),
  'mirror.configure': command('Configure a mirror for an existing local project', withId.extend({
    root: absolutePath, files: z.array(id).min(1), backup: z.boolean().default(false), confirm: z.literal(true),
  }), ({ id, root, files, backup }) => {
    found(loadProjectWorkspaces().find(item => item.path === root), 'Registered project');
    configureProject(profile(), id, root, files, backup); return { updated: id };
  }),
  'mirror.disable': command('Disable a project mirror', withId, ({ id }) => { disableProject(profile(), id); return { disabled: id }; }),
  'mirror.sync': command('Sync selected project paths', z.strictObject({ id: id.optional() }),
    ({ id }) => startJob('mirror.sync', () => syncSelectedProjects(profile(), id))),
};
