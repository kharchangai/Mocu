import type { InstalledExtension } from "../types/extension";

import { executeExtension } from "./extension-client";

import { resolveExtensionConfig } from "./extension-config";
import { throwIfAborted } from "../../services/ai/agent/abort";

/**
 * Execute one of an extension's commands. The extension is spawned lazily by
 * the Rust manager if it is not already running, so callers never need to
 * start or configure it first.
 *
 * The user-filled config values (manifest `config` fields) are resolved
 * here — merged with defaults — and delivered to the extension as the
 * `config` param of `extension.execute`.
 */
export async function executeExtensionCommand<T = unknown>(
  extension: InstalledExtension,
  command: string,
  input?: unknown,
  context?: Record<string, unknown>,
  jobId?: string | null,
): Promise<T> {
  const config = await resolveExtensionConfig(extension.manifest);
  throwIfAborted(context?.signal as AbortSignal | undefined);
  const commandContext = context ? { ...context } : undefined;
  if (commandContext) {
    delete commandContext.signal;
    delete commandContext.onToolStatus;
  }

  return (await executeExtension(
    extension.path,
    extension.manifest,
    command,
    input ?? null,
    commandContext,
    config,
    jobId,
  )) as T;
}
