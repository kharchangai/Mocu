import { z } from 'zod';

export const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/);
export const policyContext=z.object({project:identifier.optional(),agent:identifier.optional(),system:identifier.optional(),automation:identifier.optional(),task:identifier.optional(),node:identifier.optional(),override:z.boolean().default(false)}).strict();
export const placement = z.object({
  mode: z.enum(['desktop_only', 'server_only', 'hybrid', 'auto']),
  strategy: z.enum(['once','split','each']).default('once'),
  prefer: z.enum(['desktop', 'server']).optional(),
  deviceId: identifier.optional(),
  allowedDevices: z.array(identifier).min(1).max(64).optional(),
  allowedKinds:z.array(z.enum(['server','desktop'])).min(1).max(2).optional(),
  eachDevices:z.tuple([identifier,identifier]).optional(),
  allowDuplicateEffects:z.boolean().optional(),
}).strict().superRefine((value, ctx) => {
  if(value.strategy!=='once'&&!['hybrid','auto'].includes(value.mode))ctx.addIssue({code:'custom',message:'Distributed strategy requires hybrid or auto'});
  if(value.strategy==='each'&&(value.mode!=='hybrid'||!value.eachDevices||value.eachDevices[0]===value.eachDevices[1]))ctx.addIssue({code:'custom',message:'Each requires two distinct explicit device IDs'});
  if(value.strategy!=='each'&&(value.eachDevices||value.allowDuplicateEffects))ctx.addIssue({code:'custom',message:'Each options require each strategy'});
  if(value.allowedDevices&&(value.deviceId&&!value.allowedDevices.includes(value.deviceId)||value.eachDevices?.some(id=>!value.allowedDevices!.includes(id))))ctx.addIssue({code:'custom',message:'Device constraint conflict'});
  if(value.allowedKinds&&(value.mode==='desktop_only'&&!value.allowedKinds.includes('desktop')||value.mode==='server_only'&&!value.allowedKinds.includes('server')||value.strategy==='each'&&(!value.allowedKinds.includes('desktop')||!value.allowedKinds.includes('server'))))ctx.addIssue({code:'custom',message:'Host constraint conflict'});
  if (value.mode === 'desktop_only' && !value.deviceId)
    ctx.addIssue({ code: 'custom', message: 'desktop_only requires a deviceId' });
});

export const requestSchema = z.object({
  v: z.literal(1),
  requestId: identifier,
  releaseId: identifier,
  snapshotId: identifier.optional(),
  snapshotMode:z.enum(['wrap','workspace']).optional(),
  input: z.json(),
  placement: placement.default({mode: 'server_only', strategy: 'once'}),
  deadline: z.number().int().positive().optional(),
  approval:z.enum(['effectful','none']).optional(),
  live:z.boolean().optional(),
  maxEffects:z.number().int().min(1).max(128).optional(),
  policyContext:policyContext.optional(),
  policyVersion:z.array(z.object({level:z.string(),id:identifier,revision:z.number().int()})).optional(),
  intentHash:z.string().optional(),
}).strict();

export const workerSchema = z.object({
  id: identifier,
  kind: z.enum(['server', 'desktop']),
  capabilities: z.array(identifier).max(2048),
}).strict();

export type RunRequest = z.infer<typeof requestSchema>;
export type Worker = z.infer<typeof workerSchema>;

export function eligible(policy: RunRequest['placement'], worker: Worker): boolean {
  if (policy.deviceId && policy.deviceId !== worker.id) return false;
  if(policy.allowedKinds&&!policy.allowedKinds.includes(worker.kind))return false;
  if (policy.allowedDevices && !policy.allowedDevices.includes(worker.id)) return false;
  if (policy.mode === 'desktop_only') return worker.kind === 'desktop';
  if (policy.mode === 'server_only') return worker.kind === 'server';
  return true;
}

export function chooseWorker(policy: RunRequest['placement'], workers: Worker[], requirements: string[]): Worker | undefined {
  const ready = workers.filter(worker => eligible(policy, worker) &&
    requirements.every(requirement => worker.capabilities.includes(requirement)));
  return ready.sort((a, b) => Number(b.kind === policy.prefer) - Number(a.kind === policy.prefer) ||
    (a.id<b.id?-1:a.id>b.id?1:0))[0];
}
