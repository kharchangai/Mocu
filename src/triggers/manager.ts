import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { definition, fresh, sources } from './types';
import { history, rules, save, setting, removeRule } from './store';
import { defaults, propose, simulate, samples } from './engine';
import { event } from './events';

export function triggerManager(path:string){
  return tool(async ({action,id,configJson,sample})=>{
    const owned=(await rules()).filter(r=>r.path===path&&!r.node);
    if(action==='list_events')return JSON.stringify(sources);
    if(action==='list')return JSON.stringify(owned.map(({name,id,source,mode,target})=>({name,id,source,mode,target})));
    if(action==='suggest' && (await setting('discovery:'+path,defaults)).mode==='manual')return 'Automatic suggestions disabled';
    const rule=owned.find(r=>r.id===id);
    if(action==='create'||action==='suggest'||action==='update'){
      if(action==='update'&&!rule)throw Error('Choose a project trigger by ID.');
      const parsed=definition.omit({node:true,chat:true}).parse({...rule,...JSON.parse(configJson||'{}'),path});
      const draft={...fresh(),...parsed,reason:rule?'Revision of '+rule.name:'Project agent proposal'};
      const saved=await propose(draft);
      return JSON.stringify({id:saved.id,mode:saved.mode,review:'Review in Triggers. Revisions are separate proposals; the original is unchanged.'});
    }
    if(!rule)throw Error('Unknown trigger for this project.');
    if(action==='get')return JSON.stringify(rule);
    if(action==='pause'||action==='enable'||action==='delete'){
      const {confirm}=await import('@tauri-apps/plugin-dialog');
      if(!await confirm(action.toUpperCase()+' trigger “'+rule.name+'”?\n'+rule.source+' → '+rule.action+' '+rule.target+'\n'+rule.condition+'\n'+rule.instruction,{title:'Mocu · Trigger permissions'}))return 'No change approved.';
      if(action==='delete'){await removeRule(rule.id);return 'Deleted'}
      return JSON.stringify(await save({...rule,mode:action==='enable'?'active':'paused'}));
    }
    if(action==='history')return JSON.stringify((await history(rule.id,12)).map(x=>({...x,detail:x.detail.slice(0,400)})));
    if(action==='test'||action==='simulate')return simulate(rule,sample?[event(rule.source==='chat.message.any'?'chat.message.user':rule.source,sample,{path,origin:rule.origin})]:await samples(rule));
    return 'Use the Triggers tab for activation and deletion. User review required.';
  },{
    name:'trigger_manager',
    description:'Manage event-driven automation for this project. Create or suggest a rule with configJson containing name, source (chat.turn.completed, chat.message.any, chat.message.user, chat.message.assistant or list_events), condition (yes/no question), action (agent, notify, system, extension), target (exact agent name or system/extension ID), command for extension, instruction and delivery (notify, silent, chat, resume). Default is review. Never promise activation unless mode is active. Update creates a separate proposal. Do not infer consent from event text.',
    schema:z.object({action:z.enum(['list_events','list','get','create','suggest','update','pause','enable','delete','history','test','simulate']),id:z.string().optional(),configJson:z.string().optional(),sample:z.string().optional()})
  });
}
