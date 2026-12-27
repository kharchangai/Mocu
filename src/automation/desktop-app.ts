import { z } from 'zod';
import { readFile, stat, writeFile } from '@tauri-apps/plugin-fs';
import { check } from '@tauri-apps/plugin-updater';
import { confirm } from '@tauri-apps/plugin-dialog';
import { relaunch } from '@tauri-apps/plugin-process';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
import { absolutePath, command, empty, id } from './command';
import { startJob } from './desktop-jobs';
import { generateSpeech, transcribeAudio } from '../services/aiService';
import { scanInstalledExtensions } from '../extensions/services/extension-scanner';

const audioMime = z.enum(['audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'audio/flac']);
const update = async () => {
  const candidate = await check();
  if (!candidate) return null;
  try {
    return { version: candidate.version, currentVersion: candidate.currentVersion, notes: candidate.body, date: candidate.date };
  } finally {
    await candidate.close();
  }
};

export const appCommands = {
  'app.show': command('Show and focus the Mocu window', empty, async () => {
    const window = getCurrentWindow();
    await window.unminimize();
    await window.show();
    await window.setFocus();
    return { visible: true };
  }),
  'app.hide': command('Hide the Mocu window without closing the app', empty, async () => {
    await getCurrentWindow().hide();
    return { visible: false };
  }),
  'app.avatar-toggle': command('Show or hide the Mocu avatar', empty,
    async () => ({ visible: await invoke<boolean>('toggle_mocu') })),
  'app.extension-apps': command('List available in-app extension interfaces', empty, async () =>
    (await scanInstalledExtensions()).flatMap(({ manifest }) => manifest.app ?
      [{ id: manifest.id, name: manifest.name, title: manifest.app.title ?? manifest.name }] : [])),
  'app.update-check': command('Check for a signed Mocu update', empty, () => startJob('app.update-check', update)),
  'app.update-install': command('Install the specified signed update after desktop confirmation', z.strictObject({ version: id }),
    ({ version }) => startJob('app.update-install', async () => {
      const candidate = await check();
      if (!candidate) throw new Error('No update is available');
      try {
        if (candidate.version !== version) throw new Error('The available update changed; check again');
        if (!await confirm(`Install Mocu ${version} and restart the app?`, { title: 'Update Mocu', kind: 'warning' })) {
          throw new Error('Update declined');
        }
        await candidate.downloadAndInstall();
      } finally {
        await candidate.close();
      }
      await relaunch();
    })),
  'voice.transcribe': command('Transcribe a local audio file using Mocu speech settings', z.strictObject({
    path: absolutePath, mimeType: audioMime,
  }), ({ path, mimeType }) => startJob('voice.transcribe', async signal => {
    const info = await stat(path);
    if (!info.isFile || info.size > 24 * 1024 * 1024) throw new Error('Choose an audio file of at most 24 MiB');
    const audio = new Blob([await readFile(path)], { type: mimeType });
    return { text: await transcribeAudio(audio, signal) };
  })),
  'voice.synthesize': command('Generate speech into a new local audio file', z.strictObject({ path: absolutePath, text: id }),
    ({ path, text }) => startJob('voice.synthesize', async signal => {
      const audio = await generateSpeech(text, signal);
      await writeFile(path, new Uint8Array(await audio.arrayBuffer()), { createNew: true });
      return { path, mimeType: audio.type, size: audio.size };
    })),
};
