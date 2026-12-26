import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join,delimiter} from 'node:path';
import {tmpdir} from 'node:os';
import {promisify} from 'node:util';
import {extensionPackageSchema,extensionPackagePart,type ExtensionDeployment,type ExtensionPackage} from '../../src/runtime/contracts/extension-package';
import type {Client} from '../../src/runtime/contracts/client';
import type {ModelHost,ToolHost} from '../../src/runtime/core/portable-execution-types';
import {toolCapability} from './model';
import {session,type ExtensionLaunch} from './managed-extensions';
import {uploadedModelHost} from '../../src/runtime/core/uploaded-model';
import {providerToolsExtensionId} from '../../src/runtime/contracts/portable';
import {serverDesktopTool,serverVisionTool} from '../../src/runtime/contracts/gui';

const execute = promisify(execFile);

function extensionLaunch(pkg:ExtensionPackage,dir:string):ExtensionLaunch{
  const entry=join(dir,pkg.entry);
  if(pkg.runtime==='node'){
    const permissions=['--experimental-permission','--allow-fs-read='+dir,'--allow-fs-write='+dir];
    if(pkg.permissions.includes('shell'))permissions.push('--allow-child-process');
    if(pkg.permissions.includes('native'))permissions.push('--allow-addons');
    if(pkg.permissions.includes('worker'))permissions.push('--allow-worker');
    return {dir,executable:process.execPath,args:[...permissions,entry]};
  }
  const executable=join(dir,'.runtime',process.platform==='win32'?'Scripts/python.exe':'bin/python');
  return {dir,executable,args:['-u',entry]};
}

export async function installExtension(pkg:ExtensionPackage,dir:string,signal:AbortSignal):Promise<ExtensionLaunch>{
  for(const file of pkg.files){
    const target=join(dir,file.path);
    mkdirSync(dirname(target),{recursive:true,mode:0o700});
    writeFileSync(target,Buffer.from(file.content,'base64'),{mode:0o600,flag:'wx'});
  }
  const env = {
    PATH:dirname(process.execPath)+delimiter+(process.env.PATH??''),
    SystemRoot:process.env.SystemRoot, HOME:dir, USERPROFILE:dir,
    TMPDIR:dir, TEMP:dir, TMP:dir, npm_config_cache:join(dir,'.npm-cache'),
    PIP_CACHE_DIR:join(dir,'.pip-cache'), PIP_DISABLE_PIP_VERSION_CHECK:'1',
  };
  const install = async(executable:string,args:string[])=>{
    try { await execute(executable,args,{cwd:dir,env,signal,timeout:240000,maxBuffer:1024*1024,windowsHide:true}); }
    catch { throw new Error('Dependency installation failed: '+executable+' '+args[0]+'. Check the package dependencies and server runtime.'); }
  };
  if(pkg.runtime==='node'){
    if(existsSync(join(dir,'package.json'))){
      const npm=process.platform==='win32'?'npm.cmd':'npm';
      // Node distributions ship the npm CLI alongside node, including managed VPS installs.
      const npmCli=join(dirname(process.execPath),'..','lib','node_modules','npm','bin','npm-cli.js');
      const args=[existsSync(join(dir,'package-lock.json'))?'ci':'install','--no-audit','--no-fund'];
      if(existsSync(npmCli))await install(process.execPath,[npmCli,...args]);
      else if(process.platform==='win32') {
        const cli=join(dirname(process.execPath),'node_modules','npm','bin','npm-cli.js');
        await install(process.execPath,[cli,...args]);
      }else await install(npm,args);
    }
    return extensionLaunch(pkg,dir);
  }
  const python=process.platform==='win32'?'python':'python3';
  const venv=join(dir,'.runtime');
  await install(python,['-m','venv',venv]);
  const executable=join(venv,process.platform==='win32'?'Scripts/python.exe':'bin/python');
  if(existsSync(join(dir,'requirements.txt')))await install(executable,['-m','pip','install','-r','requirements.txt']);
  if(existsSync(join(dir,'pyproject.toml'))||existsSync(join(dir,'setup.py')))await install(executable,['-m','pip','install','.']);
  return extensionLaunch(pkg,dir);
}

export function installedExtensionTools(client:Client,base:ToolHost,model:ModelHost|undefined,stop:AbortSignal,invokeVision?:(profile:unknown,input:unknown,signal:AbortSignal)=>Promise<unknown>){
  const active=new Map<string,{pkg:ExtensionPackage;launch:ExtensionLaunch;host?:ReturnType<typeof session>}>();
  const attempts=new Map<string,number>();
  const working=new Set<string>();
  const dataRoot=process.env.MOCU_EXTENSION_DATA;
  if(dataRoot)mkdirSync(dataRoot,{recursive:true,mode:0o700});
  async function prepare(deployment:ExtensionDeployment){
    if(active.has(deployment.ref)||working.has(deployment.ref)||(attempts.get(deployment.ref)??0)>Date.now())return;
    if(!/^ext-[a-f0-9]{64}$/.test(deployment.ref))return;
    working.add(deployment.ref);
    const dir=dataRoot?join(dataRoot,deployment.ref):mkdtempSync(join(tmpdir(),'mocu-uploaded-extension-'));
    const marker=join(dir,'.mocu','runtime.json');
    let installed=false;
    try{
      await client.call('POST','/v1/workers/extensions/status',{ref:deployment.ref,status:'pending'},stop);
      const chunks:Buffer[]=[];
      for(let index=0;index<Math.ceil(deployment.size/extensionPackagePart);index++){
        const part=await client.call<{data:string}>('POST','/v1/workers/extensions/part',{ref:deployment.ref,index},stop);
        chunks.push(Buffer.from(part.data,'base64'));
      }
      const bytes=Buffer.concat(chunks);
      if(bytes.length!==deployment.size||createHash('sha256').update(bytes).digest('hex')!==deployment.hash)throw Error('Extension package hash mismatch');
      const pkg=extensionPackageSchema.parse(JSON.parse(bytes.toString('utf8')));
      let launch:ExtensionLaunch|undefined;
      if(dataRoot&&existsSync(dir)){
        if(lstatSync(dir).isSymbolicLink())throw Error('Unsafe extension cache');
        if(existsSync(marker)){
          const cached=JSON.parse(readFileSync(marker,'utf8')) as {hash:string;nodeVersion:string};
          const candidate=extensionLaunch(pkg,dir);
          if(cached.hash===deployment.hash&&cached.nodeVersion===process.version&&existsSync(candidate.executable)&&existsSync(join(dir,pkg.entry))){
            launch=candidate;
            installed=true;
          }
        }
        if(!launch)rmSync(dir,{recursive:true,force:true});
      }
      if(!launch){
        mkdirSync(dir,{recursive:true,mode:0o700});
        launch=await installExtension(pkg,dir,stop);
        if(dataRoot){
          mkdirSync(dirname(marker),{recursive:true,mode:0o700});
          writeFileSync(marker,JSON.stringify({hash:deployment.hash,nodeVersion:process.version}),{mode:0o600,flag:'wx'});
          installed=true;
        }
      }
      await client.call('POST','/v1/workers/extensions/status',{ref:deployment.ref,status:'ready'},stop);
      active.set(deployment.ref,{pkg,launch});
    }catch(error){
      try{if(!installed&&(!existsSync(dir)||!lstatSync(dir).isSymbolicLink()))rmSync(dir,{recursive:true,force:true});}catch{/* temporary directory */}
      attempts.set(deployment.ref,Date.now()+60000);
      if(!stop.aborted)await client.call('POST','/v1/workers/extensions/status',{ref:deployment.ref,status:'failed',error:error instanceof Error&&error.message.startsWith('Dependency installation failed')?error.message.slice(0,512):'Unable to prepare extension package'},stop).catch(()=>{});
    }finally{working.delete(deployment.ref);}
  }
  const isUploadedVision=(pkg:ExtensionPackage,command:string)=>pkg.id===providerToolsExtensionId&&command===serverVisionTool.command;
  const capabilities=()=>{
    const available=base.capabilities;
    const visionAvailable=Boolean(invokeVision&&available.includes(toolCapability('tool',serverDesktopTool.ref,serverDesktopTool.command)));
    const deployed=[...active].flatMap(([ref,{pkg}])=>pkg.commands.filter(command=>!isUploadedVision(pkg,command)||visionAvailable).map(command=>toolCapability('extension',ref,command)));
    return [...available,...deployed];
  };
  const tools:ToolHost={
    get capabilities(){return capabilities();},
    async invoke(kind,ref,command,input,signal,nodePath){
      const extension=kind==='extension'?active.get(ref):undefined;
      if(!extension)return base.invoke(kind,ref,command,input,signal,nodePath);
      if(!extension.pkg.commands.includes(command))throw Error('Extension command not granted');
      if(isUploadedVision(extension.pkg,command)){
        if(!invokeVision)throw Error('Uploaded vision requires the managed GUI worker');
        try{return await invokeVision(JSON.parse(String(extension.pkg.config[command])),input,signal);}
        catch(error){signal.throwIfAborted();return {error:error instanceof Error?error.message.slice(0,500):'Screen vision failed.'};}
      }
      if(!extension.host?.active())extension.host=session({agents:extension.pkg.agentsAccess},extension.pkg.config,extension.pkg.agents,callbackModel,stop,extension.launch);
      return extension.host.run(command,input,signal);
    },
  };
  const callbackModel:ModelHost={
    name:model?.name??'',
    async complete(input,signal){if(!model)throw Error('Default model unavailable');return model.complete(input,signal);},
    select(name){return (model?.name===name?model:model?.select?.(name))??uploadedModelHost(name,tools);},
  };
  stop.addEventListener('abort',()=>{
    if(dataRoot)return;
    for(const {launch,host} of active.values())void (host?.closed??Promise.resolve()).then(()=>{
      try{rmSync(launch.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}catch{/* system temporary directory */}
    });
  },{once:true});
  return {tools,async closed(){
    await Promise.all([...active.values()].map(item=>item.host?.closed));
  },async refresh(){
    const deployments=await client.call<ExtensionDeployment[]>('GET','/v1/workers/extensions',undefined,stop);
    // Install one package at a time without delaying heartbeats or existing jobs.
    const next=deployments.find(d=>!active.has(d.ref)&&!working.has(d.ref)&&(attempts.get(d.ref)??0)<=Date.now());
    if(next&&!working.size)void prepare(next);
    return capabilities();
  }};
}
