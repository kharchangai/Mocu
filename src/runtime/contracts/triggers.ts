import { z } from 'zod';
import { definition,sources } from '../../triggers/types';
import { requestSchema,identifier } from './execution';

export const signalSchema=z.object({
  id:z.string().min(1).max(512),type:z.enum(sources),time:z.number().int().nonnegative(),
  path:z.string().max(512).default(''),chat:z.string().max(512).default(''),origin:z.string().max(512).default(''),
  text:z.string().max(32000),data:z.json().optional(),chain:z.array(z.string()).max(6).default([]),parent:z.string().optional(),
}).strict();
export const remoteRuleSchema=z.object({
  id:identifier,rule:definition,request:requestSchema,conditionModel:z.string().max(128).optional(),
}).strict().superRefine((entry,ctx)=>{
  if(entry.rule.condition&&!entry.conditionModel)ctx.addIssue({code:'custom',message:'Semantic condition requires an exact model'});
  if(entry.rule.condition&&entry.rule.count>1)ctx.addIssue({code:'custom',message:'Semantic accumulation is not supported; use a single condition check'});
});
export type RemoteRule=z.infer<typeof remoteRuleSchema>;
export type RemoteSignal=z.infer<typeof signalSchema>;
