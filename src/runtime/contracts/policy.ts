import { z } from 'zod';
import { identifier,placement,type RunRequest } from './execution';

export { policyContext } from './execution';
import { policyContext } from './execution';
export const policyLevel=z.enum(['global','project','agent','system','automation','task','node']);
export const policyDefinition=z.object({
  defaults:placement.optional(),hardDevices:z.array(identifier).min(1).max(64).optional(),
  hardKinds:z.array(z.enum(['server','desktop'])).min(1).max(2).optional(),
}).strict();
export type PolicyDefinition=z.infer<typeof policyDefinition>;
export type PolicyContext=z.infer<typeof policyContext>;
export type PolicyLevel=z.infer<typeof policyLevel>;
export type PolicyRule={level:PolicyLevel;id:string;revision:number;definition:PolicyDefinition};
const order:PolicyLevel[]=['global','project','agent','system','automation','task','node'];
export function resolvePolicy(rules:PolicyRule[],context:PolicyContext,explicit:RunRequest['placement']){
  const applicable=rules.filter(rule=>rule.level==='global'&&rule.id==='default'||rule.level!=='global'&&context[rule.level]===rule.id)
    .sort((a,b)=>order.indexOf(a.level)-order.indexOf(b.level));
  let chosen=explicit;
  if(!context.override){for(const rule of applicable)if(rule.definition.defaults)chosen=rule.definition.defaults;}
  let devices=chosen.allowedDevices;
  let kinds=chosen.allowedKinds;
  for(const {definition} of applicable){
    if(definition.hardDevices)devices=devices?devices.filter(id=>definition.hardDevices!.includes(id)):definition.hardDevices;
    if(definition.hardKinds)kinds=kinds?kinds.filter(kind=>definition.hardKinds!.includes(kind)):definition.hardKinds;
  }
  if(devices&&(!devices.length||chosen.deviceId&&!devices.includes(chosen.deviceId)||chosen.eachDevices?.some(id=>!devices!.includes(id))))throw new Error('policy_conflict: hard device restriction');
  if(kinds&&(!kinds.length||chosen.mode==='server_only'&&!kinds.includes('server')||chosen.mode==='desktop_only'&&!kinds.includes('desktop')||chosen.strategy==='each'&&kinds.length!==2))throw new Error('policy_conflict: hard host restriction');
  return {placement:placement.parse({...chosen,allowedDevices:devices,allowedKinds:kinds}),rules:applicable.map(({level,id,revision})=>({level,id,revision}))};
}
