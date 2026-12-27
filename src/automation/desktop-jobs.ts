import { found } from './command';

type Job = {
  id: string;
  kind: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  output?: unknown;
  error?: string;
};
const jobs = new Map<string, { job: Job; controller: AbortController }>();

export function startJob(kind: string, operation: (signal: AbortSignal) => Promise<unknown>) {
  if ([...jobs.values()].filter(({ job }) => job.status === 'running').length >= 4) {
    throw new Error('Four desktop operations are already running');
  }
  for (const [key, { job }] of jobs) {
    if (jobs.size < 32) break;
    if (job.status !== 'running') jobs.delete(key);
  }
  const job: Job = { id: crypto.randomUUID(), kind, status: 'running' };
  const controller = new AbortController();
  jobs.set(job.id, { job, controller });
  void Promise.resolve().then(() => operation(controller.signal)).then(output => {
    job.output = output ?? null;
    job.status = 'completed';
  }, error => {
    job.error = error instanceof Error ? error.message : String(error);
    job.status = controller.signal.aborted ? 'cancelled' : 'failed';
  });
  return { id: job.id, kind, status: job.status };
}

export function getJob(id: string) {
  return found(jobs.get(id), 'Desktop job').job;
}
