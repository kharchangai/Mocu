import { z } from 'zod';
import { invoke } from '@tauri-apps/api/core';
import { confirm } from '@tauri-apps/plugin-dialog';
import { absolutePath, command, empty, found, id } from './command';
import { startJob } from './desktop-jobs';
import { desktopClient, pairedConnection, redeemDesktop, syncRemote } from '../runtime/desktop/remote-sync';
import { desktopWorkerConfig, pairDesktopWorker, unpairDesktopWorker } from '../runtime/desktop/desktop-worker';

const address = z.strictObject({ host: id, port: z.number().int().min(1).max(65535).default(22), user: id });
const credentials = z.strictObject({
  useKey: z.boolean().default(true), password: z.string().optional(), sudoPassword: z.string().optional(),
  identityFile: absolutePath.optional(),
});
const worker = { desktopWorker: z.boolean().default(false), desktopModel: id.optional() };
type Installed = { url: string; pairingCode: string; desktopPairingCode?: string; desktopModel?: string };
type Managed = { address: z.output<typeof address>; localPort: number };
type Identity = { key: string; algorithm: string; fingerprint: string };
const managed = () => invoke<Managed | null>('vps_profile');
const pendingKey = 'mocu-server-pending-pairing-v1';

async function pair(installation: Installed) {
  localStorage.setItem(pendingKey, JSON.stringify({ ...installation, expiresAt: Date.now() + 10 * 60_000 }));
  const health = await desktopClient({ url: installation.url, token: '', managed: true })
    .call<{ status: string; v: number }>('GET', '/health');
  if (health.status !== 'ok' || health.v !== 1) throw new Error('The private connection did not reach a compatible coordinator');
  const current = desktopWorkerConfig();
  if (installation.desktopPairingCode && !(current?.managed && current.url === installation.url)) {
    await pairDesktopWorker(installation.url, installation.desktopPairingCode, installation.desktopModel ?? '', '', [], true);
  }
  const { id, url, scope } = await redeemDesktop(installation.url, installation.pairingCode, true);
  localStorage.removeItem(pendingKey);
  void syncRemote().catch(console.error);
  return { id, url, scope };
}

async function approve(message: string) {
  if (!await confirm(message, { title: 'Mocu Personal Server', kind: 'warning' })) throw new Error('Server operation declined');
}

export const vpsCommands = {
  'vps.profile': command('Read the managed VPS address and tunnel port', empty, managed),
  'vps.probe': command('Read an SSH host fingerprint without sending credentials', address, address =>
    startJob('vps.probe', async () => {
      const { algorithm, fingerprint } = await invoke<Identity>('vps_probe', { address });
      return { algorithm, fingerprint };
    })),
  'vps.install': command('Install Mocu on a VPS after verifying the SSH fingerprint and confirming in the desktop app',
    credentials.extend({ address, fingerprint: id, ...worker }),
    ({ address, fingerprint, ...options }) => startJob('vps.install', async () => {
      const host = await invoke<Identity>('vps_probe', { address });
      if (host.fingerprint !== fingerprint) throw new Error('The SSH host fingerprint does not match');
      await approve(`Install Mocu services on ${address.user}@${address.host}:${address.port}?\n${host.fingerprint}`);
      return pair(await invoke<Installed>('vps_install', { request: { ...options, address, hostKey: host.key, models: [] } }));
    })),
  'vps.repair-pairing': command('Repair pairing on the pinned managed VPS after desktop confirmation',
    credentials.extend(worker), options => startJob('vps.repair-pairing', async () => {
      const current = found(await managed(), 'Managed VPS');
      await approve(`Repair pairing on ${current.address.host}?`);
      const existing = desktopWorkerConfig();
      const existingDesktopId = options.desktopWorker && existing?.managed && existing.url === `http://127.0.0.1:${current.localPort}`
        ? existing.id : undefined;
      const installed = await invoke<Installed>('vps_repair_pairing', { request: { ...options, existingDesktopId } });
      if (existingDesktopId && installed.desktopPairingCode) unpairDesktopWorker();
      return pair(installed);
    })),
  'vps.update': command('Update services on the pinned managed VPS after desktop confirmation', credentials,
    options => startJob('vps.update', async () => {
      const current = found(await managed(), 'Managed VPS');
      await approve(`Update Mocu services on ${current.address.host}?`);
      await invoke('vps_update_server', { request: { ...options, clientId: pairedConnection()?.id } });
      return { updated: current.address.host };
    })),
};
