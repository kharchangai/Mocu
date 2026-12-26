import {afterEach,expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Queue} from '../coordinator/queue';
import {Client} from '../../src/runtime/contracts/client';
import {extensionInstallCapability,extensionPackageSchema,portableExtensionPath} from '../../src/runtime/contracts/extension-package';
import {installExtension,installedExtensionTools} from './extension-installer';
import {session} from './managed-extensions';
import {toolCapability} from './model';
import {providerToolsExtensionId} from '../../src/runtime/contracts/portable';
import {serverDesktopTool,serverVisionTool} from '../../src/runtime/contracts/gui';

const pkg=extensionPackageSchema.parse({
  id:'example.user-created',runtime:'node',entry:'start.mjs',commands:['calculate'],
  agentsAccess:false,config:{multiplier:3},agents:[],
  files:[
    {path:'package.json',content:Buffer.from(JSON.stringify({name:'user-extension',version:'1.0.0',type:'module',dependencies:{'user-math':'file:vendor/math'}})).toString('base64')},
    {path:'vendor/math/package.json',content:Buffer.from(JSON.stringify({name:'user-math',version:'1.0.0',type:'module',exports:'./index.mjs'})).toString('base64')},
    {path:'vendor/math/index.mjs',content:Buffer.from('export function multiply(x,y){return x*y}').toString('base64')},
    {path:'start.mjs',content:Buffer.from(`
      import {createInterface} from 'node:readline';
      import {multiply} from 'user-math';
      createInterface({input:process.stdin}).on('line',line=>{
        const request=JSON.parse(line);
        console.log(JSON.stringify({id:request.id,result:{success:true,output:multiply(request.params.input,request.params.config.multiplier)}}));
      });
    `).toString('base64')},
  ],
});

afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();});

it('runs the uploaded provider tool through the real Node extension process',async()=>{
  const stop=new AbortController();
  const config={summarize_text:JSON.stringify({model:'summary',endpoint:'https://provider.invalid/v1/chat/completions',key:'fixture'})};
  const providerRuntime=readFileSync(new URL('../../src/runtime/desktop/provider-tool-runtime.mjs',import.meta.url),'utf8');
  const code="globalThis.fetch=async(_url,init)=>Response.json({choices:[{message:{content:JSON.parse(init.body).messages[1].content}}]});\n"+providerRuntime;
  const host=session({agents:false,code},config,[],undefined,stop.signal);
  try{expect(await host.run('summarize_text',{text:'Source passed to provider'},AbortSignal.timeout(5000))).toBe('Source passed to provider');}
  finally{stop.abort();await host.closed;}
});

it('uses an uploaded vision profile through the managed GUI host',async()=>{
  const queue=new Queue(':memory:'),stop=new AbortController();
  const profile={name:'vision',base:'https://provider.invalid',key:'fixture-key'};
  const pkg=extensionPackageSchema.parse({id:providerToolsExtensionId,runtime:'node',entry:'vision.mjs',commands:[serverVisionTool.command],agentsAccess:false,config:{[serverVisionTool.command]:JSON.stringify(profile)},agents:[],files:[{path:'vision.mjs',content:Buffer.from('throw Error("The GUI host must handle this command")').toString('base64')}]});
  let host:ReturnType<typeof installedExtensionTools>|undefined;
  try{
    const worker=queue.authenticate(queue.pair('vision-server','server').token)!;
    const client=queue.authenticateClient(queue.redeemPairing(queue.createPairing({id:'vision-client',scope:'personal',role:'client',kind:'desktop',capabilities:[extensionInstallCapability],devices:[worker.id]}).code).token)!;
    const data=Buffer.from(JSON.stringify(pkg)),hash=createHash('sha256').update(data).digest('hex');
    queue.prepareBlob(client.scope,hash,data.length);queue.uploadBlobPart(client.scope,hash,0,data.toString('base64'));queue.commitBlob(client.scope,hash);
    const {ref}=queue.deployExtension(client,hash);
    const transport=vi.fn(async(url:RequestInfo|URL,init?:RequestInit)=>{
      const path=new URL(String(url)).pathname,body=JSON.parse(String(init?.body??'{}'));
      if(path.endsWith('/part'))return Response.json(queue.extensionPart(worker,body.ref,body.index));
      if(path.endsWith('/status'))return Response.json(queue.extensionStatus(worker,body.ref,body.status,body.error));
      return Response.json(queue.workerDeployments(worker));
    });
    const vision=vi.fn(async()=>({analysis:'Visible page',width:1280,height:800}));
    host=installedExtensionTools(new Client('http://127.0.0.1:8787','worker',transport),{capabilities:[toolCapability('tool',serverDesktopTool.ref,serverDesktopTool.command)],invoke:vi.fn()},undefined,stop.signal,vision);
    const capability=toolCapability('extension',ref,serverVisionTool.command);
    await vi.waitFor(async()=>expect(await host!.refresh()).toContain(capability),{timeout:5000});
    const input={userRequest:'Locate the search field'};
    expect(await host.tools.invoke('extension',ref,serverVisionTool.command,input,stop.signal)).toMatchObject({analysis:'Visible page'});
    expect(vision).toHaveBeenCalledWith(profile,input,stop.signal);
  }finally{stop.abort();await host?.closed();queue.close();}
},10000);

it('installs a user-created multi-file extension, advertises its versioned command and executes it',async()=>{
  const queue=new Queue(':memory:');
  const stop=new AbortController();
  const restarted=new AbortController();
  const dataRoot=mkdtempSync(join(tmpdir(),'mocu-extension-cache-test-'));
  vi.stubEnv('MOCU_EXTENSION_DATA',dataRoot);
  let firstHost:ReturnType<typeof installedExtensionTools>|undefined;
  let secondHost:ReturnType<typeof installedExtensionTools>|undefined;
  try{
    const worker=queue.authenticate(queue.pair('server-one','server').token)!;
    const other=queue.authenticate(queue.pair('server-two','server').token)!;
    const code=queue.createPairing({id:'c',scope:'personal',role:'client',kind:'desktop',capabilities:['build.data.v1',extensionInstallCapability],devices:[worker.id]}).code;
    const client=queue.authenticateClient(queue.redeemPairing(code).token)!;
    const data=Buffer.from(JSON.stringify(pkg)),hash=createHash('sha256').update(data).digest('hex');
    queue.prepareBlob(client.scope,hash,data.length);
    queue.uploadBlobPart(client.scope,hash,0,data.toString('base64'));
    queue.commitBlob(client.scope,hash);
    expect(()=>queue.deployExtension({...client,capabilities:[]},hash)).toThrow('extension_install_not_granted');
    const {ref}=queue.deployExtension(client,hash);
    expect(queue.deployExtension(client,hash)).toEqual({ref});
    expect(queue.workerDeployments(other)).toEqual([]);
    expect(()=>queue.extensionPart(other,ref,0)).toThrow('extension_not_granted');
    const transport=vi.fn(async(url:RequestInfo|URL,init?:RequestInit)=>{
      const path=new URL(String(url)).pathname;
      const body=JSON.parse(String(init?.body??'{}'));
      if(path.endsWith('/part'))return Response.json(queue.extensionPart(worker,body.ref,body.index));
      if(path.endsWith('/status'))return Response.json(queue.extensionStatus(worker,body.ref,body.status,body.error));
      return Response.json(queue.workerDeployments(worker));
    });
    const host=installedExtensionTools(new Client('http://127.0.0.1:8787','worker',transport),{capabilities:[],invoke:vi.fn()},undefined,stop.signal);
    firstHost=host;
    const capability=toolCapability('extension',ref,'calculate');
    await host.refresh();
    await vi.waitFor(async()=>expect(await host.refresh()).toContain(capability),{timeout:18000});
    expect(queue.clientDeployments(client,ref)[0].status).toBe('ready');
    queue.heartbeat(worker,['build.data.v1',capability]);
    expect(queue.clientStatus(client).workers[0].capabilities).toContain(capability);
    expect(queue.clientStatus(client).extensions).toMatchObject([{name:'example.user-created',status:'ready'}]);
    const graph={id:'workflow',name:'Custom',projectPath:'',nodes:[
      {id:'input',kind:'input',title:'Input',ref:'',x:0,y:0},
      {id:'ext',kind:'extension',title:'Custom extension',ref,command:'calculate',x:1,y:0},
    ],edges:[{from:'input',to:'ext',kind:'flow'}]};
    expect(queue.clientPublish(client,graph).id).toBeTruthy();
    expect(()=>queue.clientPublish({...client,scope:'other'},graph)).toThrow('capability_not_granted');
    const marker=join(dataRoot,ref,'.mocu','runtime.json');
    const installedAt=statSync(marker).mtimeMs;
    stop.abort();
    await host.closed();
    const resumed=installedExtensionTools(new Client('http://127.0.0.1:8787','worker',transport),{capabilities:[],invoke:vi.fn()},undefined,restarted.signal);
    secondHost=resumed;
    await resumed.refresh();
    await vi.waitFor(async()=>expect(await resumed.refresh()).toContain(capability),{timeout:10000});
    expect(statSync(marker).mtimeMs).toBe(installedAt);
    expect(await resumed.tools.invoke('extension',ref,'calculate',2,AbortSignal.any([restarted.signal,AbortSignal.timeout(10000)]))).toBe(6);
    await expect(resumed.tools.invoke('extension',ref,'unapproved',7,restarted.signal)).rejects.toThrow();
  }finally{
    stop.abort();restarted.abort();queue.close();
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      await Promise.race([Promise.all([firstHost?.closed(),secondHost?.closed()]),new Promise<void>((_,reject)=>{
        timer=setTimeout(()=>reject(new Error('Node extension did not exit')),5000);
      })]);
    }finally{if(timer)clearTimeout(timer);}
    rmSync(dataRoot,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
},25000);

it('rejects unsafe package paths and duplicate file names',()=>{
  for(const path of ['../entry.mjs','/entry.mjs','C:/entry.mjs','a\\b','a/.env','a/node_modules/x'])expect(portableExtensionPath(path)).toBe(false);
  expect(extensionPackageSchema.safeParse({...pkg,files:[...pkg.files,pkg.files[0]]}).success).toBe(false);
});

const pythonAvailable=spawnSync(process.platform==='win32'?'python':'python3',['-c','import venv,ensurepip'],{windowsHide:true}).status===0;
it.skipIf(!pythonAvailable)('prepares an independent Python runtime and runs an uploaded extension',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'mocu-python-test-'));
  const stop=new AbortController();
  const pythonPackage=extensionPackageSchema.parse({
    id:'example.python',runtime:'python',entry:'main.py',commands:['calculate'],
    agentsAccess:false,config:{multiplier:4},agents:[],
    files:[
      {path:'logic.py',content:Buffer.from('def multiply(x, y): return x * y\n').toString('base64')},
      {path:'main.py',content:Buffer.from([
        'import sys, json',
        'from logic import multiply',
        'for line in sys.stdin:',
        '    msg = json.loads(line)',
        '    params = msg["params"]',
        '    print(json.dumps({"id":msg["id"], "result":{"success":True,"output":multiply(params["input"],params["config"]["multiplier"])}}), flush=True)',
      ].join('\n')).toString('base64')},
    ],
  });
  let host:ReturnType<typeof session>|undefined;
  try{
    const launch=await installExtension(pythonPackage,dir,stop.signal);
    host=session({agents:false},pythonPackage.config,[],undefined,stop.signal,launch);
    expect(await host.run('calculate',6,AbortSignal.any([stop.signal,AbortSignal.timeout(10000)]))).toBe(24);
  }finally{
    stop.abort();
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      if(host)await Promise.race([host.closed,new Promise<never>((_,reject)=>{
        timer=setTimeout(()=>reject(new Error('Python extension did not exit')),5000);
      })]);
    }finally{if(timer)clearTimeout(timer);}
    rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
},60000);
