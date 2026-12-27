const storageKey = 'mocu-agent-run-diagnostics-v1';
const maxEvents = 100;
const maxRuns = 100;

type Status = 'running' | 'completed' | 'failed' | 'cancelled';
type Scope = {
  agentId: string;
  extensionId?: string;
  requestId?: string;
  buildRunId?: string;
  buildNodeId?: string;
};
type Stage = 'agent' | 'model' | 'tool' | 'host-reply';
type Usage = { inputTokens: number | null; outputTokens: number | null; costUsd: number | null; durationMs: number };
type Event = {
  usage?: Usage;
  stage: Stage;
  status: Status;
  at: string;
  name?: string;
  callId?: string;
  failure?: { category: string; statusCode?: number };
};
type Run = Scope & {
  id: string;
  startedAt: string;
  updatedAt: string;
  status: Status;
  droppedEvents: number;
  events: Event[];
};
type Filters = Partial<Pick<Scope, 'agentId' | 'extensionId' | 'buildRunId'>> & { since?: string; until?: string; limit?: number };

const read = (): Run[] => {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(data) ? data : [];
  } catch { return []; }
};

function save(run: Run) {
  try {
    const runs = [run, ...read().filter(item => item.id !== run.id)].slice(0, maxRuns);
    let serialized = JSON.stringify(runs);
    while (serialized.length > 850_000 && runs.length > 1) {
      runs.pop();
      serialized = JSON.stringify(runs);
    }
    localStorage.setItem(storageKey, serialized);
  } catch { return; }
}

function failure(error: unknown): Event['failure'] {
  if (error === undefined) return undefined;
  const message = (error instanceof Error ? error.message : typeof error === 'string' ? error : '').slice(0, 500);
  const rawStatus = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
  const statusCode = typeof rawStatus === 'number' && Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : undefined;
  const category = /timeout|timed out|deadline/i.test(message) ? 'timeout'
    : statusCode === 429 || /rate limit/i.test(message) ? 'rate-limit'
    : statusCode === 401 || statusCode === 403 || /permission|not declared|unauthoriz/i.test(message) ? 'permission'
    : /not found|unavailable/i.test(message) ? 'unavailable'
    : /disconnect|network|connection|fetch failed/i.test(message) ? 'connection'
    : /invalid|requires|validation/i.test(message) ? 'validation' : 'error';
  return { category, statusCode };
}

type Detail = { usage?: Usage; name?: string; callId?: string; error?: unknown };
export function startAgentRunLog(scope: Scope) {
  const startedAt = new Date().toISOString();
  const identifiers = Object.fromEntries(Object.entries(scope).map(([key, value]) => [key, value?.slice(0, 256)])) as Scope;
  const run: Run = { ...identifiers, id: crypto.randomUUID(), startedAt, updatedAt: startedAt, status: 'running', events: [], droppedEvents: 0 };
  save(run);
  return {
    record(stage: Stage, status: Status, detail: Detail = {}) {
      if (stage === 'agent' && run.status !== 'running') return;
      const at = new Date().toISOString();
      run.updatedAt = at;
      if (stage === 'agent') run.status = status;
      run.events.push({
        stage, status, at, usage: detail.usage, name: detail.name?.slice(0, 160), callId: detail.callId?.slice(0, 160),
        failure: status === 'failed' ? failure(detail.error) : undefined,
      });
      if (run.events.length > maxEvents) {
        run.events.shift();
        run.droppedEvents++;
      }
      save(run);
    },
  };
}

export type AgentRunLog = ReturnType<typeof startAgentRunLog>;

export function getAgentRunLog(id: string) {
  return read().find(item => item.id === id);
}

export function modelCalls(filters: Filters) {
  const runs = new Map(read().map(run => [run.id, run]));
  return listAgentRunLogs({ ...filters, limit: maxRuns }).flatMap(run =>
    (runs.get(run.id)?.events ?? []).filter(event => event.stage === 'model' && event.usage)
      .map(event => ({ logId: run.id, agentId: run.agentId, buildRunId: run.buildRunId,
        extensionId: run.extensionId, model: event.name, callId: event.callId, status: event.status,
        endedAt: event.at, ...event.usage })));
}

export function listAgentRunLogs({ agentId, extensionId, buildRunId, since, until, limit = 25 }: Filters) {
  const start = since ? Date.parse(since) : -Infinity;
  const end = until ? Date.parse(until) : Infinity;
  return read().filter(item => (!agentId || item.agentId === agentId)
    && (!extensionId || item.extensionId === extensionId)
    && (!buildRunId || item.buildRunId === buildRunId)
    && Date.parse(item.startedAt) <= end && Date.parse(item.updatedAt) >= start)
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
    .slice(0, limit)
    .map(({ events, ...run }) => ({ ...run, lastEvent: events[events.length - 1] }));
}
