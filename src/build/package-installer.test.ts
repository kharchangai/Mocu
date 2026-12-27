import { readFile, rm, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { AIMessage } from '@langchain/core/messages';
import JSZip from 'jszip';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readArchitectureFile } from './architecture-zip';
import { architectureDesignTemplate } from './architecture-markdown';
import { answerBuildRequest } from './build-assistant';
import { assistantGraph } from './assistant-graph';
import { packageInstaller } from './package-installer';
import { loadSystems } from './storage';
import { readBuildRuns } from './run-history';

const state = vi.hoisted(() => ({root:'',confirm:vi.fn(),stream:vi.fn()}));
vi.mock('@tauri-apps/plugin-dialog', () => ({confirm:state.confirm}));
vi.mock('@tauri-apps/api/path', async () => {
  const path = await import('node:path');
  return {...path,appDataDir:async()=>state.root};
});
vi.mock('@tauri-apps/plugin-fs', async () => {
  const fs = await import('node:fs/promises');
  const {join} = await import('node:path');
  const appPath = (path:string, options?:{baseDir?:number}) => options?.baseDir ? join(state.root,path) : path;
  return {
    BaseDirectory:{AppData:1},
    exists:async (path:string, options?:{baseDir?:number}) => fs.lstat(appPath(path,options)).then(()=>true,()=>false),
    mkdir:(path:string, options?:{baseDir?:number;recursive?:boolean}) => fs.mkdir(appPath(path,options),{recursive:options?.recursive}),
    lstat:async (path:string) => {
      const stat = await fs.lstat(path);
      return {isDirectory:stat.isDirectory(),isFile:stat.isFile(),isSymlink:stat.isSymbolicLink()};
    },
    readDir:async (path:string,options?:{baseDir?:number}) => (await fs.readdir(appPath(path,options),{withFileTypes:true}))
      .map(item=>({name:item.name,isDirectory:item.isDirectory(),isFile:item.isFile(),isSymlink:item.isSymbolicLink()})),
    readTextFile:(path:string,options?:{baseDir?:number}) => fs.readFile(appPath(path,options),'utf8'),
    writeTextFile:(path:string,content:string) => fs.writeFile(path,content),
    writeFile:fs.writeFile,
    remove:fs.rm,
  };
});
vi.mock('../mcp/manager', () => ({listMcpServers:async()=>[], getMcpServerTools:async()=>[]}));
vi.mock('../services/ai/model-stream', () => ({streamChatModelWithTrace:state.stream}));
vi.mock('../services/ai/llm', async importOriginal => ({
  ...await importOriginal<typeof import('../services/ai/llm')>(),
  getSavedAgentLlm:async()=>({model:'test-model',bindTools:()=>({})}),
}));
vi.mock('../extensions/services/extension-service', () => ({
  executeExtensionCommand:async (extension:{path:string;manifest:{id:string;entry:string}}, command:string, args:unknown) => {
    const entry = join(extension.path,extension.manifest.entry);
    if (extension.manifest.id !== 'com.example.mocu-sum') return createRequire(import.meta.url)(entry)[command](args);
    const reply = execFileSync(process.execPath,[entry],{
      input:JSON.stringify({jsonrpc:'2.0',id:1,method:'extension.execute',params:{command,input:args}})+'\n',
      encoding:'utf8',timeout:5000,
    });
    const rpc = JSON.parse(reply);
    expect(rpc).toMatchObject({jsonrpc:'2.0',id:1});
    return rpc.result;
  },
}));

beforeEach(async () => {
  state.root = await mkdtemp(join(tmpdir(),'mocu-build-package-'));
  state.confirm.mockReset().mockResolvedValue(true);
  state.stream.mockReset();
  const values = new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key),setItem:(key:string,value:string)=>values.set(key,value)});
  vi.stubGlobal('window',new EventTarget());
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(state.root,{recursive:true,force:true});
});

const inputCard = {id:'in',kind:'input',ref:'',title:'Input',x:0,y:0};
const connection = {from:'in',to:'out',kind:'flow'};
const nestedNode = (ref:string) => ({id:'out',kind:'system',ref,title:'Nested workflow',x:300,y:0});
async function makePackage(mode:'hybrid'|'ready'|'bad') {
  const zip = new JSZip();
  const json = (path:string, body:unknown) => zip.file(path,JSON.stringify(body));
  json('mocu-build.json',{
    format:'mocu-build/2', main:'main', runInput:'input.json', ...(mode==='hybrid' ? {design:'Finish.md'} : {}),
    resources:[
      {key:'reviewer',kind:'agent-definition',source:'agents/reviewer.json'},
      {key:'child-agent',kind:'agent',name:'Package specialist',description:'Specialist',source:'agents/child.md'},
      {key:'counter',kind:'extension',folder:'extensions/counter'},
      {key:'guide',kind:'skill',name:'Package guide',description:'Guide',source:'skills/guide.md'},
    ],
    systems:[{key:'main',graph:'main.json',draft:mode==='hybrid'},{key:'child',graph:'nested.json'}],
  });
  json('agents/reviewer.json',{agentName:'Package reviewer',description:'Review',mainInstruction:'Review the result.',
    agents:['@child-agent'],extensions:['@counter'],skills:['@guide'],tools:[],llm:null,buildSystemIds:['@child']});
  zip.file('agents/child.md','Specialize in totals.').file('skills/guide.md','Check the result.');
  json('extensions/counter/manifest.json',{id:'com.example.counter',name:'Counter',description:'Sum a list.',version:'1.0.0',
    runtime:'node',entry:'index.cjs',commands:[{id:'count',title:'Count'}]});
  zip.file('extensions/counter/index.cjs',"module.exports.count = require('./lib/sum.cjs');");
  zip.file('extensions/counter/lib/sum.cjs',"module.exports = input => JSON.parse(input).reduce((sum, number) => sum + number, 0);");
  json('nested.json',{id:'original-child',name:'Package nested',nodes:[inputCard,
    {id:'out',kind:'extension',ref:'@counter',command:'count',title:'Count',x:300,y:0}],edges:[connection]});
  json('main.json',{name:'Package main',nodes:mode==='hybrid'?[inputCard]:[inputCard,nestedNode(mode==='bad'?'@missing':'original-child')],
    edges:mode==='hybrid'?[]:[connection]});
  json('input.json',[1,2,3]);
  if (mode==='hybrid') zip.file('Finish.md','# Finish\nConnect the main workflow to the installed child workflow.');
  const bytes = await zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
  return readArchitectureFile(new File([new Uint8Array(bytes)],'Package.zip'));
}

it('installs a hybrid ZIP, finishes its draft and runs the installed extension through a nested graph', async () => {
  const architecture = await makePackage('hybrid');
  expect(architecture.entry).toBe('Finish.md');
  const respond = (id:string,name:string,args:Record<string,unknown>) => new AIMessage({content:'',tool_calls:[{id,name,args}]});
  state.stream.mockResolvedValueOnce(respond('preview','install_build_package',{action:'preview'}))
    .mockImplementationOnce(async ({messages}) => {
      const preview = JSON.parse(messages.at(-1).text);
      expect(preview.design).toBe('Finish.md');
      expect(preview.workflows[0].draft).toBe(true);
      expect(state.confirm).not.toHaveBeenCalled();
      expect(loadSystems()).toEqual([]);
      return respond('install','install_build_package',{action:'install'});
    })
    .mockResolvedValueOnce(respond('design','read_build_architecture',{action:'read'}))
    .mockImplementationOnce(async ({messages}) => {
      expect(JSON.parse(messages.at(-1).text).content).toContain('installed child workflow');
      return respond('inspect','manage_build_graph',{action:'inspect'});
    })
    .mockImplementationOnce(async ({messages}) => {
      const {revision} = JSON.parse(messages.at(-1).text);
      const child = loadSystems().find(item=>item.name==='Package nested')!;
      return respond('complete','manage_build_graph',{action:'patch',revision,requireRunnable:true,edits:[
        {op:'add_node',node:nestedNode(child.id)},{op:'add_edge',edge:connection},
      ]});
    })
    .mockResolvedValueOnce(respond('run','install_build_package',{action:'run'}))
    .mockImplementationOnce(async ({messages}) => {
      expect(JSON.parse(messages.at(-1).text)).toMatchObject({completed:true,output:'6',runId:expect.any(String)});
      return new AIMessage('Installed and ran the package.');
    });
  const onSaved = vi.fn();
  const {answer} = await answerBuildRequest([],'Install, finish and run this package.',undefined,
    new AbortController().signal,vi.fn(),onSaved,undefined,{architecture,runRequested:true});
  expect(answer).toBe('Installed and ran the package.');
  expect(state.confirm).toHaveBeenCalledTimes(1);
  const [main,child] = loadSystems();
  expect(onSaved).toHaveBeenCalledWith(main.id);
  expect(main.nodes[1].ref).toBe(child.id);
  expect(child.nodes[1].ref).toBe('com.example.counter');
  expect(readBuildRuns(main.id)[0]).toMatchObject({status:'completed',output:'6'});
  const agent = JSON.parse(await readFile(join(state.root,'agents','package-reviewer','package-reviewer.json'),'utf8'));
  expect(agent).toMatchObject({agents:['Package specialist'],skills:['package-guide'],extensions:['com.example.counter'],buildSystemIds:[child.id]});
},20000);

it('accepts ready ZIPs without Markdown, remaps saved IDs and rejects bad or declined packages before saving', async () => {
  const graph = assistantGraph(undefined,'',vi.fn());
  const options = {onInstalled:vi.fn()};
  const [bad] = packageInstaller(await makePackage('bad'),graph,options);
  await expect(bad.invoke({action:'install'})).rejects.toThrow('Unknown system package reference: @missing');
  expect(state.confirm).not.toHaveBeenCalled();
  const ready = await makePackage('ready');
  expect(ready.entry).toBe('mocu-build.json');
  state.confirm.mockResolvedValueOnce(false);
  const [declined] = packageInstaller(ready,graph,options);
  await expect(declined.invoke({action:'install'})).rejects.toThrow('declined');
  expect(loadSystems()).toEqual([]);
  await expect(readFile(join(state.root,'extensions','com.example.counter','manifest.json'))).rejects.toThrow('ENOENT');
  const [approved] = packageInstaller(ready,graph,options);
  const receipt = JSON.parse(await approved.invoke({action:'install'}));
  const [main,child] = loadSystems();
  expect(receipt.mainId).toBe(main.id);
  expect(child.id).not.toBe('original-child');
  expect(main.nodes[1].ref).toBe(child.id);
  expect(readBuildRuns(main.id)).toEqual([]);
},15000);

it('builds the exact files printed in the design template into a working ZIP', async () => {
  const markdown = architectureDesignTemplate();
  const zip = new JSZip();
  for (const [,path,content] of markdown.matchAll(/^### File: ([^\n]+)\n\x60{3}(?:json|javascript)\n([\s\S]*?)\n\x60{3}$/gm)) zip.file(path,content);
  const bytes = await zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
  const attachment = await readArchitectureFile(new File([new Uint8Array(bytes)],'Template example.zip'));
  const [installer] = packageInstaller(attachment,assistantGraph(undefined,'',vi.fn()),{onInstalled:vi.fn()});
  expect(JSON.parse(await installer.invoke({action:'preview'}))).toMatchObject({main:'main',runInput:'examples/input.json'});
  const installed = JSON.parse(await installer.invoke({action:'install'}));
  expect(installed.installed).toContainEqual({key:'reviewer',kind:'agent',ref:'Example Total Reviewer'});
  const run = JSON.parse(await installer.invoke({action:'run'}));
  expect(run).toMatchObject({completed:true,output:'{"total":6}',runId:expect.any(String)});
  await expect(installer.invoke({action:'run',input:'{"numbers":["wrong"]}'})).rejects.toThrow('array of finite numbers');
},20000);
