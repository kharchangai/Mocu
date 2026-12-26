import {expect,it,vi} from 'vitest';
import {prepareExtensions} from './extension-deployment';
import type {System} from '../core/graph';
import {extensionInstallCapability} from '../contracts/extension-package';

const mocks=vi.hoisted(()=>({call:vi.fn(),readFile:vi.fn(async()=>new TextEncoder().encode('source'))}));
vi.mock('../../store',()=>({readSettings:async()=>({apiKey:'saved-test-key',gatewayBaseUrl:'https://gateway.invalid/v1',mediumBaseUrl:'https://gateway.invalid/v1',mediumModel:'vision-model',perplexityApiKey:'search-key',perplexityBaseUrl:'https://search.invalid',perplexityModel:'sonar',summarizeModel:'summary',extractModel:'extract',clairicModel:'clairic',extractionEndpointUrl:'https://gateway.invalid/extractions'})}));
vi.mock('../../mcp/storage',()=>({getStoredMcpConfig:async()=>({id:'remote-mcp',name:'Remote MCP',enabled:true,transport:'streamable-http',url:'https://tools.invalid/mcp',authType:'bearer'}),getStoredMcpSecrets:async()=>({bearerToken:'mcp-fixture'})}));
vi.mock('@tauri-apps/api/path',()=>({join:async(...parts:string[])=>parts.join('/')}));
vi.mock('@tauri-apps/plugin-fs',()=>({
  readDir:async()=>[
    {name:'index.mjs'},{name:'package.json'},{name:'node_modules'},{name:'.env'},{name:'linked',isSymlink:true},
  ],
  lstat:async(path:string)=>({isDirectory:path==='root',isFile:path!=='root',isSymlink:false,size:6}),
  readFile:mocks.readFile,
}));
vi.mock('../../extensions/services/extension-scanner',()=>({scanInstalledExtensions:async()=>[
  {path:'root',manifest:{id:'custom',runtime:'node',entry:'index.mjs',commands:[{id:'run'}]}},
]}));
vi.mock('../../extensions/services/extension-config',()=>({resolveExtensionConfig:async()=>({setting:'saved'})}));
vi.mock('./remote-sync',()=>({desktopClient:()=>({call:mocks.call})}));

it('discovers a selected custom extension, transfers its files and pins the returned version',async()=>{
  const ref='ext-test';
  const bytes=new TextEncoder().encode(JSON.stringify(['extension',ref,'run']));
  const capability='tool.'+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  let uploaded:unknown;
  mocks.call.mockImplementation(async(_method:string,path:string,body:any)=>{
    if(path.endsWith('/me'))return {capabilities:[extensionInstallCapability]};
    if(path.endsWith('/prepare'))return {complete:false,missing:[0]};
    if(path.endsWith('/part'))uploaded=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(body.data),c=>c.charCodeAt(0))));
    if(path.endsWith('/deploy'))return {ref};
    if(path.endsWith('/extensions/status'))return [{ref,worker:'worker',status:'ready'}];
    if(path.endsWith('/client/status'))return {workers:[{id:'worker',kind:'server',state:'ready',capabilities:[capability]}]};
    return {};
  });
  const graph:System={id:'g',name:'Test',projectPath:'',nodes:[
    {id:'in',title:'Input',kind:'input',ref:'',x:0,y:0},
    {id:'ext',title:'Custom',kind:'extension',ref:'custom',command:'run',x:1,y:0},
  ],edges:[{from:'in',to:'ext',kind:'flow'}]};
  const bundle={graph,dependencies:{}};
  await prepareExtensions({id:'c',token:'token',scope:'personal',url:'http://127.0.0.1:8787'},bundle);
  expect(graph.nodes[1].ref).toBe('custom');
  expect(bundle.graph.nodes[1].ref).toBe(ref);
  expect(uploaded).toMatchObject({id:'custom',config:{setting:'saved'},files:[{path:'index.mjs'},{path:'package.json'}]});
  expect(mocks.readFile).toHaveBeenCalledTimes(2);
});

it('uses the automatically paired server browser without uploading the desktop bridge package',async()=>{
  const {toolCapability}=await import('../../../server/worker/model');
  const ref='com.mocu.browser-bridge';
  const cap=toolCapability('extension',ref,'readPage');
  const graph:System={id:'g',name:'Browser',projectPath:'',nodes:[{id:'ext',title:'Read page',kind:'extension',ref,command:'readPage',x:0,y:0}],edges:[]};
  const bundle={graph,dependencies:{}};
  const workers=[{id:'vps',kind:'server' as const,state:'ready' as const,lastSeen:1,activeRun:null,capabilities:[cap]}];
  const profile={id:'c',token:'token',scope:'personal',url:'http://127.0.0.1:8787',managed:true};
  mocks.call.mockClear();mocks.readFile.mockClear();
  expect(await prepareExtensions(profile,bundle,workers)).toEqual(workers);
  expect(bundle.graph.nodes[0].ref).toBe(ref);
  expect(mocks.call).not.toHaveBeenCalled();
  expect(mocks.readFile).not.toHaveBeenCalled();
});

it('installs missing provider tools for a saved agent and its child while preserving a user-created extension',async()=>{
  const {toolCapability}=await import('../../../server/worker/model');
  const {providerToolPackageId,uploadedModelPackageId}=await import('./provider-tool-package');
  const refs={custom:'ext-custom',provider:'ext-provider',model:'ext-'+'a'.repeat(64)};
  const cap=toolCapability('extension',refs.custom,'run');
  const nativeVision=toolCapability('tool','desktop_vision_action','desktop_vision_action');
  const providerCommands=['extract_entities','perplexity_search','summarize_text','extract_typed_fields'];
  const capabilities=[cap,nativeVision,toolCapability('extension',refs.model,'model_chat'),...providerCommands.map(command=>toolCapability('extension',refs.provider,command))];
  const packages:any[]=[];
  mocks.call.mockReset();
  mocks.call.mockImplementation(async(_method:string,path:string,body:any)=>{
    if(path.endsWith('/me'))return {capabilities:[extensionInstallCapability]};
    if(path.endsWith('/prepare'))return {complete:false,missing:[0]};
    if(path.endsWith('/part'))packages.push(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(body.data),c=>c.charCodeAt(0)))));
    if(path.endsWith('/deploy')){
      const id=packages[packages.length-1].id;
      return {ref:id===providerToolPackageId?refs.provider:id===uploadedModelPackageId?refs.model:refs.custom};
    }
    if(path.endsWith('/extensions/status'))return [{ref:body.ref,worker:'worker',status:'ready'}];
    if(path.endsWith('/client/status'))return {workers:[{id:'worker',kind:'server',state:'ready',capabilities}]};
    return {};
  });
  const provider=(ref:string)=>({name:ref,kind:'tool' as const,ref,command:ref});
  const graph:System={id:'g',name:'Custom agent',projectPath:'',nodes:[{id:'a',title:'Agent',kind:'agent',ref:'custom-agent',x:0,y:0,portableAgent:{model:'m',instruction:'Do the work',skills:[],maxTurns:8,tools:[provider('perplexity_search'),provider('summarize_text'),provider('desktop_vision_action'),{name:'custom',kind:'extension',ref:'custom',command:'run'}],library:{child:{model:'m',instruction:'Extract',skills:[],maxTurns:8,tools:[provider('extract_entities')]}}}}],edges:[]};
  const nested:System={id:'n',name:'Build tool',projectPath:'',nodes:[{id:'t',title:'Typed fields',kind:'tool',ref:'extract_typed_fields',command:'extract_typed_fields',x:0,y:0}],edges:[]};
  const bundle={graph,dependencies:{n:nested}};
  const profile={id:'c',token:'token',scope:'personal',url:'http://127.0.0.1:8787',managed:true};
  await prepareExtensions(profile,bundle,[{id:'worker',kind:'server',state:'ready',lastSeen:1,activeRun:null,capabilities:[nativeVision]}]);
  const agent=bundle.graph.nodes[0].portableAgent!;
  expect(agent.model).toBe('mocu-model:'+refs.model);
  expect(agent.library?.child.model).toBe(agent.model);
  expect(agent.tools.map(t=>[t.ref,t.kind,t.command])).toEqual([[refs.provider,'extension','perplexity_search'],[refs.provider,'extension','summarize_text'],['desktop_vision_action','tool','desktop_vision_action'],[refs.custom,'extension','run']]);
  expect(agent.library?.child.tools[0]).toMatchObject({kind:'extension',ref:refs.provider,command:'extract_entities'});
  expect(bundle.dependencies.n.nodes[0]).toMatchObject({kind:'extension',ref:refs.provider,command:'extract_typed_fields'});
  const pkg=packages.find(value=>value.id===providerToolPackageId);
  expect(JSON.parse(packages.find(value=>value.id===uploadedModelPackageId).config.model_chat)).toEqual({model:'m',endpoint:'https://gateway.invalid/v1/chat/completions',key:'saved-test-key'});
  expect(pkg.commands.sort()).toEqual(providerCommands.sort());
  expect(JSON.parse(pkg.config.perplexity_search)).toEqual({model:'sonar',endpoint:'https://search.invalid/chat/completions',key:'search-key'});
  expect(JSON.stringify(bundle)).not.toContain('saved-test-key');
  expect(JSON.stringify(bundle)).not.toContain('search-key');
  expect(packages.find(value=>value.id==='custom')).toMatchObject({config:{setting:'saved'}});
});

it('prepares missing remote MCP tools on the server and pins their version without putting credentials in the workflow',async()=>{
  const {toolCapability}=await import('../../../server/worker/model');
  const ref='ext-mcp';
  const graph:System={id:'g',name:'MCP',projectPath:'',nodes:[{id:'mcp',title:'Lookup',kind:'mcp',ref:'remote-mcp',command:'lookup',x:0,y:0}],edges:[]};
  let uploaded:any;
  mocks.call.mockReset();
  mocks.call.mockImplementation(async(_method:string,path:string,body:any)=>{
    if(path.endsWith('/me'))return {capabilities:[extensionInstallCapability]};
    if(path.endsWith('/prepare'))return {complete:false,missing:[0]};
    if(path.endsWith('/part'))uploaded=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(body.data),c=>c.charCodeAt(0))));
    if(path.endsWith('/deploy'))return {ref};
    if(path.endsWith('/extensions/status'))return [{ref,worker:'worker',status:'ready'}];
    if(path.endsWith('/client/status'))return {workers:[{id:'worker',kind:'server',state:'ready',capabilities:[toolCapability('extension',ref,'lookup')]}]};
    return {};
  });
  const bundle={graph,dependencies:{}};
  const profile={id:'c',token:'token',scope:'personal',url:'http://127.0.0.1:8787',managed:true};
  await prepareExtensions(profile,bundle,[{id:'worker',kind:'server',state:'ready',lastSeen:1,activeRun:null,capabilities:[]}]);
  expect(bundle.graph.nodes[0]).toMatchObject({kind:'extension',ref,command:'lookup'});
  expect(JSON.parse(uploaded.config.profile)).toMatchObject({transport:'streamable-http',url:'https://tools.invalid/mcp',headers:{Authorization:'Bearer mcp-fixture'},commands:['lookup']});
  expect(JSON.stringify(bundle)).not.toContain('mcp-fixture');
  expect(uploaded.files.map((file:{path:string})=>file.path)).toEqual(['mcp-tool.mjs','package.json']);
});

it('packages saved vision provider settings when the agent needs screen vision',async()=>{
  const {makeProviderToolPackage}=await import('./provider-tool-package');
  const pkg=await makeProviderToolPackage(['desktop_vision_action']);
  expect(JSON.parse(String(pkg.config.desktop_vision_action))).toEqual({name:'vision-model',base:'https://gateway.invalid/v1',key:'saved-test-key'});
  expect(pkg.commands).toEqual(['desktop_vision_action']);
});
