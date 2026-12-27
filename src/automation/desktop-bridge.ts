import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

let starting: Promise<void> | undefined;

export function startDesktopCli() {
  return starting ??= (async () => {
    const unlisten = await listen<string>('mocu-desktop-cli', ({ payload: id }) => {
      void answer(id).catch(error => console.error('[Desktop CLI]', error));
    }, { target: 'main' });
    try {
      await invoke('desktop_cli_ready');
    } catch (error) {
      unlisten();
      throw error;
    }
  })().catch(error => {
    starting = undefined;
    console.error('[Desktop CLI]', error);
  });
}

async function answer(id: string) {
  if (typeof id !== 'string') return;
  const request = await invoke<unknown>('desktop_cli_take', { id });
  if (request == null) return;
  let result;
  try {
    const { dispatchDesktopCommand } = await import('./desktop-commands');
    result = { ok: true, result: (await dispatchDesktopCommand(request)) ?? null };
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  await invoke('desktop_cli_finish', { id, result });
}
