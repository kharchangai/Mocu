import type { RunnableConfig } from '@langchain/core/runnables';
import { dispatchAgentToolActivity, type AgentToolActivity } from '../../../chat/services/toolActivity';
import { getJevDecision } from '../tools/decision/Jev_model';
import { combineAbortSignals, raceWithAbort, throwIfAborted } from './abort';

const FIRST_REVIEW_MS = 60_000;
import { executionLimits } from '../execution-limits';
const DECISION_LIMIT_MS = 8_000;
const KEEP_WAITING = [30, 60, 120, 240, 480] as const;
const OUTPUT_HISTORY_LIMIT = 32;

export class ToolDurationError extends Error {
  constructor(public readonly detail: string) {
    super(detail + ' Check whether the operation already changed anything before using an alternative. Remote work may still be running.');
    this.name = 'ToolDurationError';
  }
}

export function toolDurationFailure(error: unknown): string | undefined {
  return error instanceof ToolDurationError ? `SYSTEM_ERROR: ${error.message}` : undefined;
}

export type ToolRuntimeContext = {
  signal?: AbortSignal;
  toolCallId?: string;
  chatId?: string;
  onToolStatus?: (label: string) => void;
};

export function toolInvocationConfig(config?: RunnableConfig, context?: Record<string, unknown>): RunnableConfig {
  return { ...config, signal: (context?.signal as AbortSignal | undefined) ?? config?.signal };
}

type ToolOptions = ToolRuntimeContext & {
  name: string;
  args: unknown;
};

const outputListeners = new WeakMap<AbortSignal, (chunk: string) => void>();
const remoteWaitListeners = new WeakMap<AbortSignal, () => void>();
const nestedWaits = new WeakMap<AbortSignal, Set<() => boolean>>();

function trackNestedWait(parent: AbortSignal | undefined, check: () => boolean): () => void {
  const checks = parent && nestedWaits.get(parent);
  checks?.add(check);
  return () => { checks?.delete(check); };
}

export function reportToolOutput(signal: AbortSignal | undefined, chunk: string): void {
  if (signal) outputListeners.get(signal)?.(chunk);
}

export function reportToolWaiting(signal?: AbortSignal): void {
  if (signal) remoteWaitListeners.get(signal)?.();
}

function classifyOperation(name: string, args: unknown) {
  const values = args && typeof args === 'object' ? args as Record<string, unknown> : {};
  const command = name === 'terminal_executor' && typeof values.command === 'string' ? values.command : '';
  const sleepSeconds = command.match(/^\s*(?:Start-Sleep\s+(?:-Seconds\s+)?|sleep\s+)(\d+(?:\.\d+)?)(?:s)?(?=\s*(?:;|&&|$))/i);
  const sleepMs = command.match(/^\s*Start-Sleep\s+-Milliseconds\s+(\d+)(?=\s*(?:;|&&|$))/i);
  const browserWait = name === 'extension_com_mocu_browser_bridge_wait'
    ? (values.input as { seconds?: unknown } | undefined)?.seconds
    : undefined;
  const plannedWaitMs = typeof browserWait === 'number' && Number.isFinite(browserWait) && browserWait > 0
    ? browserWait * 1000
    : sleepSeconds ? Number(sleepSeconds[1]) * 1000 : sleepMs ? Number(sleepMs[1]) : 0;
  const remoteWatch = /(?:^|[;&|])\s*gh(?:\.exe)?\s+(?:run\s+watch\b|pr\s+checks\b[^\r\n;&|]*--watch\b)/i.test(command);
  const buildOrTest = /(?:^|[;&|]\s*|\s)(?:npm|pnpm|yarn|bun|cargo|dotnet|go|pytest|make|cmake|gradle|mvn|rustc|tsc|vite|vitest)(?:\.exe)?\b/i.test(command);
  const longJob = buildOrTest || name === 'generate_video' || name === 'generate_image';
  const task = remoteWatch ? 'Watching GitHub checks or a workflow for completion'
    : plannedWaitMs ? 'Executing an explicit timed wait before continuing'
    : buildOrTest ? 'Running a build, test, or package manager'
    : /^\s*git\b/i.test(command) ? 'Running a Git operation'
    : /\b(?:curl|Invoke-WebRequest|Invoke-RestMethod|wget)\b/i.test(command) ? 'Making a network request'
    : command ? 'Running a terminal command'
    : name === 'generate_video' ? 'Waiting for video generation'
    : name === 'generate_image' ? 'Waiting for image generation'
    : name === 'mcp_call_tool' ? 'Waiting for an MCP server tool'
    : 'Waiting for the tool to return a result';
  // Send operation categories and telemetry, never terminal text, raw argument values,
  // user content, or paths to the configured external Decision service.
  return { task, remoteWatch, longJob, plannedWaitMs };
}

function readBudget(response: unknown): number | undefined {
  const answer = (response as { answers?: { next?: unknown } } | null)?.answers?.next;
  if (!answer || typeof answer !== 'object') return undefined;
  const record = answer as Record<string, unknown>;
  let value = [record.choice, record.value, record.answer, record.selected]
    .find((candidate) => typeof candidate === 'string' || typeof candidate === 'number');
  if (value === undefined && record.probabilities && typeof record.probabilities === 'object') {
    value = Object.entries(record.probabilities)
      .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]))
      .sort((a, b) => b[1] - a[1])[0]?.[0];
  }
  if (value === 'stop') return 0;
  return KEEP_WAITING.find((seconds) => value === `wait_${seconds}` || value === seconds || value === String(seconds));
}

export async function superviseTool<T>(options: ToolOptions, execute: (signal?: AbortSignal) => Promise<T> | T): Promise<T> {
  const { signal: parent, name, args, toolCallId, chatId, onToolStatus } = options;
  throwIfAborted(parent);
  if (name !== 'terminal_executor') {
    return raceWithAbort(Promise.resolve().then(() => {
      throwIfAborted(parent);
      return execute(parent);
    }), parent);
  }

  const controller = new AbortController();
  const signal = combineAbortSignals([parent, controller.signal])!;
  const started = Date.now();
  const operation = classifyOperation(name, args);
  const fingerprints = new Set<string>();
  let lastOutput: number | undefined;
  let lastChange: number | undefined;
  let changedOutputs = 0;
  let changesAtLastReview = 0;
  let pendingRemoteSince: number | undefined;
  let waitingForInput = false;
  let reviews = 0;
  let settled = false;
  let reviewTimer: ReturnType<typeof setTimeout>;
  let previousNotice = '';
  const childWaits = new Set<() => boolean>();
  const hasNestedWait = () => [...childWaits].some((check) => check());
  const remotePending = () => pendingRemoteSince !== undefined && Date.now() - pendingRemoteSince <= FIRST_REVIEW_MS;
  const releaseParentWait = trackNestedWait(parent, () =>
    !settled && !waitingForInput &&
    (operation.remoteWatch || Date.now() < started + operation.plannedWaitMs || remotePending() || hasNestedWait())
  );
  nestedWaits.set(signal, childWaits);

  const notice = (message: string) => {
    if (previousNotice === message || settled || signal.aborted) return;
    previousNotice = message;
    onToolStatus?.(message);
    if (toolCallId) dispatchAgentToolActivity({ id: toolCallId, tool: name, status: 'running', chatId, progressMessage: message });
  };

  function observe(chunk: string): void {
    if (!chunk.trim()) return;
    lastOutput = Date.now();
    const fingerprint = chunk.trim().slice(-800).replace(/\b\d+h\d+m\d+s\b|\b\d+m\d+s\b|\b\d+s\b/g, '#');
    if (!fingerprints.has(fingerprint)) {
      if (fingerprints.size >= OUTPUT_HISTORY_LIMIT) {
        const oldest = fingerprints.values().next().value;
        if (oldest !== undefined) fingerprints.delete(oldest);
      }
      fingerprints.add(fingerprint);
      lastChange = lastOutput;
      changedOutputs += 1;
      reportToolOutput(parent, `Delegated tool progress ${changedOutputs}`);
    }
    if (operation.remoteWatch && /^\s*(?:\*|pending\b|queued\b|in.progress\b)|\b(?:Refreshing run status|is still running|waiting for checks)\b/im.test(chunk)) {
      pendingRemoteSince = lastOutput;
    }
    waitingForInput = /(?:password|passphrase)\s*:\s*$|\[y\/n\]|\(y\/n\)|press (?:enter|any key) to continue|enter (?:your )?(?:password|passphrase)/i.test(chunk);
  }
  outputListeners.set(signal, observe);
  remoteWaitListeners.set(signal, () => { pendingRemoteSince = Date.now(); });

  const onActivity = (event: Event) => {
    const activity = (event as CustomEvent<AgentToolActivity>).detail;
    if (activity?.id === toolCallId && (!chatId || activity.chatId === chatId) && activity.streamLog) observe(activity.streamLog);
  };
  if (toolCallId && typeof window !== 'undefined') window.addEventListener('mocu_tool_activity', onActivity);

  let stop!: (error: ToolDurationError) => void;
  const expired = new Promise<never>((_, reject) => {
    stop = (error) => {
      if (settled || signal.aborted) return;
      reject(error);
      controller.abort();
    };
  });
  const LIMIT_MS = executionLimits().toolSeconds * 1000;
  const hardTimer = setTimeout(() => stop(new ToolDurationError(LIMIT_MS === 600000 ? 'The tool reached the 10-minute execution limit.' : 'Tool execution timeout after ' + LIMIT_MS / 1000 + ' seconds.')), LIMIT_MS);

  const review = async (): Promise<void> => {
    if (settled || signal.aborted) return;
    const elapsed = Date.now() - started;
    const explicitWaitLeft = operation.plannedWaitMs - elapsed;
    if (explicitWaitLeft > 0) {
      notice('Waiting for the requested delay to finish…');
      reviewTimer = setTimeout(() => void review(), Math.min(explicitWaitLeft, LIMIT_MS - elapsed));
      return;
    }

    reviews += 1;
    const checkedAt = Date.now();
    const changedAtReview = changedOutputs;
    const recentProgress = lastChange !== undefined && checkedAt - lastChange <= FIRST_REVIEW_MS && changedOutputs > changesAtLastReview;
    changesAtLastReview = changedOutputs;
    notice('Checking whether the tool needs more time…');
    let budget: number | undefined;
    try {
      const decisionSignal = combineAbortSignals([signal, AbortSignal.timeout(DECISION_LIMIT_MS)]);
      const result = await raceWithAbort(getJevDecision({
        signal: decisionSignal,
        timeoutMs: DECISION_LIMIT_MS,
        state: {
          tool: name,
          task: operation.task,
          elapsedSeconds: Math.floor(elapsed / 1000),
          remainingSeconds: Math.max(0, Math.floor((LIMIT_MS - elapsed) / 1000)),
          secondsSinceOutput: lastOutput === undefined ? null : Math.floor((checkedAt - lastOutput) / 1000),
          newOutputSincePreviousReview: recentProgress,
          externalJobReportedPending: remotePending(),
          childToolHasExpectedWait: hasNestedWait(),
          appearsToNeedInteractiveInput: waitingForInput,
          finishedAnExplicitWaitSeconds: operation.plannedWaitMs / 1000,
        },
        questions: {
          next: {
            type: 'choice',
            instructions: 'Judge whether this tool appears stuck and choose a time until the next check. Use evidence from the state. Silence alone is normal for some builds and remote jobs; a job reported pending is still working. An interactive prompt in a noninteractive shell is stalled. Choose a short extension if evidence is uncertain and a longer one only for a legitimately long operation.',
            criteria: {
              stop: 'Likely stuck, waiting for unavailable input, or no credible reason to keep waiting.',
              ...Object.fromEntries(KEEP_WAITING.map((seconds) => [`wait_${seconds}`, `Keep waiting for up to ${seconds} seconds, then recheck if still running.`])),
            },
          },
        },
      }), decisionSignal);
      budget = readBudget(result);
    } catch {
      // If the endpoint is unavailable or unconfigured, use local evidence.
    }
    if (settled || signal.aborted) return;

    const freshProgress = changedOutputs > changedAtReview && lastChange !== undefined && Date.now() - lastChange <= FIRST_REVIEW_MS;
    const expectedExternalWait = remotePending() || operation.remoteWatch;
    const nestedWait = hasNestedWait();
    if (waitingForInput) budget = 0;
    else if (expectedExternalWait || nestedWait) budget = Math.max(budget ?? 0, 60);
    else if (reviews === 1 && operation.plannedWaitMs > 0) budget = Math.max(budget ?? 0, 30);
    else if ((freshProgress || recentProgress) && budget === 0) budget = 30;
    else if (budget === undefined) budget = recentProgress || freshProgress || (operation.longJob && reviews === 1) || (operation.plannedWaitMs > 0 && reviews === 1) ? 60 : 0;

    if (!budget) {
      stop(new ToolDurationError(waitingForInput
        ? 'The tool appeared to be waiting for interactive input.'
        : 'The tool did not finish and showed too little progress to keep waiting.'));
      return;
    }
    const delay = Math.min(budget * 1000, Math.max(0, LIMIT_MS - (Date.now() - started)));
    const duration = Math.ceil(delay / 1000);
    notice(expectedExternalWait
      ? `Waiting for ${operation.remoteWatch ? 'GitHub' : 'the remote job'}. Checking again in ${duration}s…`
      : nestedWait ? `Waiting for a delegated tool. Checking again in ${duration}s…`
      : `Giving the tool more time. Checking again in ${duration}s…`);
    reviewTimer = setTimeout(() => void review(), delay);
  };

  reviewTimer = setTimeout(() => void review(), FIRST_REVIEW_MS);
  const work = Promise.resolve().then(() => execute(signal));
  try {
    return await raceWithAbort(Promise.race([work, expired]), parent);
  } finally {
    settled = true;
    clearTimeout(reviewTimer);
    clearTimeout(hardTimer);
    controller.abort();
    outputListeners.delete(signal);
    remoteWaitListeners.delete(signal);
    nestedWaits.delete(signal);
    releaseParentWait();
    if (toolCallId && typeof window !== 'undefined') window.removeEventListener('mocu_tool_activity', onActivity);
  }
}
