import {expect,it,vi} from 'vitest';
import {prepareExtensions} from './extension-deployment';
import type {System} from '../core/graph';
import {extensionInstallCapability} from '../contracts/extension-package';

const mocks=vi.hoisted(()=>({call:vi.fn(),readFile:vi.fn(async()=>new TextEncoder().encode('source'))}));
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
