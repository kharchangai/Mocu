import {it,expect,vi} from 'vitest';
import {prepareChat} from './chat-dispatch';
import {validateRelease} from '../core/portable-execution';
import {candidatePaths} from './task-files';

vi.mock('../../chat/agent/agent-loader',()=>({listAvailableAgents:async()=>[
  {agentName:'assistant',mainInstruction:'work',tools:[],toolSelectionConfigured:true,extensions:['Example Extension'],skills:['s'],agents:['child']},
  {agentName:'child',mainInstruction:'help',tools:[],toolSelectionConfigured:true,extensions:[],skills:[],agents:[]},
  {agentName:'browser-agent',mainInstruction:'Browse',tools:[],toolSelectionConfigured:true,extensions:['Mocu Browser Bridge'],skills:[],agents:[]},
  {agentName:'computer-agent',mainInstruction:'Control desktop',tools:[],toolSelectionConfigured:true,extensions:['Computer Control'],skills:[],agents:[]},
]}));
vi.mock('../../chat/components/skills/selected-skill-loader',()=>({loadSkillContentByName:async(name:string)=>'content '+name}));
vi.mock('../../extensions/services/extension-scanner',()=>({scanInstalledExtensions:async()=>[
  {manifest:{id:'example',name:'Example Extension',commands:[{id:'one',title:'One'}]}},
  {manifest:{id:'com.mocu.browser-bridge',name:'Mocu Browser Bridge',commands:[{id:'readPage',title:'Read page'},{id:'stopBridge',title:'Stop bridge'}]}},
  {manifest:{id:'com.mocu.windows-app-status',name:'Computer Control',commands:[{id:'desktop_input',title:'Control desktop'}]}},
]}));
vi.mock('../../store',()=>({readSettings:async()=>({expensiveModel:'test'})}));
vi.mock('../../build/storage',()=>({loadSystems:()=>[]}));
vi.mock('./extension-deployment',()=>({prepareExtensions:async(_profile:unknown,_bundle:unknown,workers:unknown)=>workers}));
vi.mock('./remote-sync',()=>({pairedConnection:()=>({token:'test'})}));
vi.mock('./project-sync',()=>({projectMappings:()=>[]}));

it('publishes real named dependencies and no local paths for an arbitrary saved agent',async()=>{
  const bundle=await prepareChat({id:'c',token:'test',scope:'p',url:'http://localhost'},'E:/repo','job','task',
    {agent:'assistant',skills:['more'],extensions:[],files:[]});
  const graph=validateRelease(bundle.graph);
  const agent=graph.nodes[1].portableAgent!;
  expect(graph.projectPath).toBe('');
  expect(agent.library?.child.instruction).toBe('help');
  expect(agent.skills.map(s=>s.content)).toEqual(['content s','content more']);
  expect(agent.tools).toContainEqual(expect.objectContaining({kind:'extension',ref:'example',command:'one'}));
});
it('only suggests explicit relative paths and excludes credential files',()=>{
  expect(candidatePaths('Read docs/ and src/a.ts .env private.key credentials.json ../outside.md')).toEqual(['docs','src/a.ts']);
});

it('adds real server tools to default server chat only when the worker grants them', async()=>{
  const {modelCapability,toolCapability}=await import('../../../server/worker/model');
  const worker={id:'vps',kind:'server' as const,state:'ready' as const,lastSeen:1,activeRun:null,capabilities:['build.data.v1', modelCapability('test'), toolCapability('tool','server_info','inspect'),toolCapability('tool','terminal_executor','terminal_executor')]};
  const profile={id:'c',token:'test',scope:'p',url:'http://localhost'};
  const selected={skills:[],extensions:[],files:[]};
  const result=await prepareChat(profile,'','job','Inspect the system',selected,[worker]);
  const agent=result.graph.nodes[1].portableAgent!;
  expect(agent.tools.map(tool=>tool.name)).toEqual(['server_info','terminal_executor']);
  expect(agent.tools[1].inputSchema).toMatchObject({required:['command']});
  const legacy=await prepareChat(profile,'','job2','hello',selected,[{...worker,capabilities:worker.capabilities.slice(0,2)}]);
  expect(legacy.graph.nodes[1].portableAgent!.tools).toEqual([]);
});

it('exposes the managed browser and desktop in ordinary server chat from reported worker capabilities',async()=>{
  const {modelCapability,toolCapability}=await import('../../../server/worker/model');
  const worker={id:'vps',kind:'server' as const,state:'ready' as const,lastSeen:1,activeRun:null,capabilities:['build.data.v1', modelCapability('test'), toolCapability('tool','server_browser','control'),toolCapability('tool','server_desktop','control')]};
  const result=await prepareChat({id:'c',token:'test',scope:'personal',url:'http://localhost',managed:true},'','browser-job','Open a website',{skills:[],extensions:[],files:[]},[worker]);
  expect(result.graph.nodes[1].portableAgent!.tools.map(t=>t.name)).toEqual(['server_browser','server_desktop']);
});

it('uses existing browser extension commands and the Linux desktop adapter in saved server agents',async()=>{
  const {modelCapability,toolCapability}=await import('../../../server/worker/model');
  const profile={id:'c',token:'test',scope:'personal',url:'http://localhost',managed:true};
  const worker={id:'vps',kind:'server' as const,state:'ready' as const,lastSeen:1,activeRun:null,capabilities:['build.data.v1',modelCapability('test'),toolCapability('extension','com.mocu.browser-bridge','readPage'),toolCapability('tool','server_desktop','control')]};
  const browser=await prepareChat(profile,'','browser','Read the browser',{agent:'browser-agent',skills:[],extensions:[],files:[]},[worker]);
  expect(browser.graph.nodes[1].portableAgent!.tools).toMatchObject([{kind:'extension',ref:'com.mocu.browser-bridge',command:'readPage'}]);
  const computer=await prepareChat(profile,'','desktop','Control the desktop',{agent:'computer-agent',skills:[],extensions:[],files:[]},[worker]);
  expect(computer.graph.nodes[1].portableAgent!.tools).toMatchObject([{kind:'tool',ref:'server_desktop',command:'control'}]);
});
