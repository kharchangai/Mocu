export type WorkerState = 'ready' | 'busy' | 'offline' | 'never_seen' | 'revoked' | 'unregistered';
export type ServerRunSummary = {
  id: string;
  title: string;
  status: string;
  worker: string | null;
  created: number;
  updatedAt: number;
  latestEvent: string;
  completedSteps: number;
  agentToolCalls?: number;
  agentName?: string;
  step: string | null;
  waitingReasons: string[];
  error: string | null;
};
export const isActiveServerRun=(status:string)=>['queued','running','waiting_approval'].includes(status);
export type ServerWorkerStatus = {
  id: string;
  kind: 'server' | 'desktop' | 'unknown';
  state: WorkerState;
  lastSeen: number | null;
  capabilities: string[];
  activeRun: ServerRunSummary | null;
};
export type ServerStatus = {
  version: 1;
  liveRuns?: boolean;
  chatReasoning?: boolean;
  serverTime: number;
  heartbeatTimeoutMs: number;
  workers: ServerWorkerStatus[];
  runs: ServerRunSummary[];
  counts: Record<string, number>;
  approvals: {id:string;runId:string;nodeId:string;created:number}[];
  scheduled: number;
  recoveryHold: boolean;
  extensions?: {ref:string;name:string;worker:string;status:'pending'|'ready'|'failed';error?:string}[];
};
