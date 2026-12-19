import { z } from 'zod';

export const sources = ['chat.turn.completed','chat.message.user','chat.message.assistant','chat.message.any',
  'file.created','file.modified','file.deleted','agent.started','agent.completed','agent.failed',
  'tool.completed','extension.event','system.completed','system.failed','schedule.fired','trigger.completed','memory.updated','webhook.received','custom'] as const;
export type Source = typeof sources[number];
export const definition = z.object({
  name:z.string().trim().min(1).max(130), source:z.enum(sources), path:z.string().default(''),
  filter:z.string().default(''), condition:z.string().default(''), folder:z.string().default(''),
  origin:z.string().default(''), action:z.enum(['agent','system','extension','notify']),
  target:z.string().default(''), command:z.string().default(''), instruction:z.string().default(''),
  delivery:z.enum(['silent','notify','chat','resume','memory','conditional']).default('notify'),
  cooldown:z.number().int().min(0).default(300), daily:z.number().int().min(1).max(1000).default(20),
  concurrency:z.enum(['ignore','queue','parallel','replace','merge']).default('queue'),
  count:z.number().int().min(1).max(100).default(1), minutes:z.number().int().min(1).default(60),
  debounce:z.number().int().min(0).max(3600).default(0), threshold:z.number().min(0).max(1).default(0.7),
  mode:z.enum(['active','paused','suggested','shadow']).default('paused'),
  node:z.string().optional(), reason:z.string().optional(), chat:z.string().optional(),
  budget:z.number().int().min(1).max(5000).default(100)
});
export type Rule = z.infer<typeof definition> & {id:string; updated:number};
export type Signal = {id:string; type:Source; time:number; path:string; chat:string; origin:string;
  text:string; data?:unknown; chain:string[]; parent?:string};
export type RecordRow = {id:string; rid:string; time:number; status:string; detail:string; event:string; task?:string};
export const fresh = ():Rule=>({...definition.parse({name:'New trigger',source:'chat.turn.completed',action:'agent'}),id:crypto.randomUUID(),updated:0});
export function matches(r:Rule,e:Signal) {
  return (r.source===e.type || (r.source==='chat.message.any' && ['chat.message.user','chat.message.assistant'].includes(e.type))) &&
    (!r.path || r.path===e.path) && (!r.chat || r.chat===e.chat) && (!r.origin || r.origin===e.origin) &&
    (!r.source.startsWith('file.') || (!!r.folder && r.folder===e.origin)) &&
    !e.chain.includes(r.id) && e.chain.length<6 &&
    (!r.filter.trim() || r.filter.toLowerCase().split('|').some(x=>x.trim() && e.text.toLowerCase().includes(x.trim())));
}
export function validate(r:Rule) {
  definition.parse(r);
  if (r.action!=='notify' && !r.target) throw Error('Choose an action target.');
  if (r.action==='extension' && !r.command) throw Error('Select an extension command.');
  if (r.source.startsWith('file.') && !r.folder) throw Error('Choose a folder.');
  if (r.source==='extension.event' && !r.origin) throw Error('Choose a trusted source extension.');
  if (!r.source.startsWith('chat.') && ['chat','resume'].includes(r.delivery)) throw Error('Chat delivery requires a chat source.');
  if (r.delivery==='memory'&&!r.path) throw Error('Choose a project to store results in memory.');
  if (r.action==='notify' && r.delivery!=='notify') throw Error('Choose notification delivery.');
  if (r.node && r.action!=='system') throw Error('A Build trigger must start its own system.');
}
export function eligible(r:Rule,rows:RecordRow[],now:number) {
  const runs=rows.filter(x=>x.rid===r.id && ['running','done','failed','cancelled','queued','interrupted'].includes(x.status)).sort((a,b)=>b.time-a.time);
  if (runs[0] && now-runs[0].time<r.cooldown*1000) return 'Cooldown';
  if (runs.filter(x=>now-x.time<86400000).length>=r.daily) return 'Daily run limit';
  if (runs.length>=3 && runs.slice(0,3).every(x=>x.status==='failed' && x.time>r.updated)) return 'Three failures. Review and re-enable.';
  if (r.concurrency==='ignore' && runs.some(x=>x.status==='running')) return 'Already running';
  return '';
}
