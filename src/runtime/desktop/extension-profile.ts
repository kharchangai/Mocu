import {managedBrowserExtension} from '../contracts/gui';
import { confirm } from '@tauri-apps/plugin-dialog';
import { listAvailableAgents } from '../../chat/agent/agent-loader';
import { scanInstalledExtensions } from '../../extensions/services/extension-scanner';
import { resolveExtensionConfig } from '../../extensions/services/extension-config';
import { loadSkillContentByName } from '../../chat/components/skills/selected-skill-loader';
import { readSettings } from '../../store';
import { loadSystems } from '../../build/storage';

export async function extensionProfile(clientId?:string){
  const [saved,installed,settings]=await Promise.all([listAvailableAgents(),scanInstalledExtensions(),readSettings()]);
  const requested=new Set([...saved.flatMap(a=>a.extensions),...loadSystems().flatMap(g=>g.nodes.filter(n=>n.kind==='extension').map(n=>n.ref))].map(s=>s.toLowerCase()));
  const extensions:{id:string;commands:string[];config:Awaited<ReturnType<typeof resolveExtensionConfig>>}[]=[];
  const omitted=[];
  for(const {manifest:m} of installed){
    if(m.id===managedBrowserExtension)continue; // Managed VPS provisions the browser bridge with its GUI session.
    if(!requested.has(m.name.toLowerCase())&&!requested.has(m.id.toLowerCase()))continue;
    if(m.runtime!=='node'||!m.commands?.length||m.permissions?.some(p=>!['agents.invoke','network','filesystem'].includes(p))){
      omitted.push(m.id);continue;
    }
    const config=await resolveExtensionConfig(m);
    if(m.config?.some(f=>f.required&&String(config[f.key]??'').trim()==='')){omitted.push(m.id);continue;}
    extensions.push({id:m.id,commands:m.commands.map(c=>c.id),config});
  }
  const agents=[];
  for(const a of saved){
    if(!a.extensions.some(name=>extensions.some(e=>e.id===name||installed.some(i=>i.manifest.id===e.id&&i.manifest.name===name))))continue;
    const skills=await Promise.all(a.skills.map(async name=>{
      const content=await loadSkillContentByName(name);
      if(!content)throw new Error('Missing skill '+name);
      return content;
    }));
    agents.push({name:a.agentName,model:a.llm??settings.expensiveModel,instruction:[a.mainInstruction,...skills].join('\n\n')});
  }
  if(extensions.length>32||agents.length>64||agents.some(a=>a.instruction.length>128000))throw new Error('Extension profile exceeds server limits.');
  const summary=[
    'Replace the managed extension profile on this VPS?',
    'Enable bundled commands and copy saved settings including credentials for: '+(extensions.map(e=>e.id).join(', ')||'none'),
    'Extensions with agent access may invoke these text instructions and skills: '+(agents.map(a=>a.name).join(', ')||'none'),
    'Only compatible built-in Node packages can run. Server administrators can access saved settings. Stop any duplicate local listeners.',
    ...(omitted.length?['Skipped (unsupported or missing configuration): '+omitted.join(', ')]:[]),
  ];
  if(!await confirm(summary.join('\n\n')))throw new Error('Extension transfer cancelled.');
  return {clientId,extensions,agents};
}
