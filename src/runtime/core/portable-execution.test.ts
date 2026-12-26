import { describe,it,expect,vi } from 'vitest';
import { executeRelease } from './portable-execution';
import type { ModelHost } from './portable-execution-types';
import {uploadedModelName} from '../contracts/portable';
import {releaseCapabilities,toolCapability} from '../../../server/worker/model';
import type {System} from './graph';

describe('portable nested agent',()=>{
  it('uses the pinned child model and returns its result to the parent',async()=>{
    let parentCalls=0,childCalls=0;
    const child:ModelHost={name:'child-model',complete:async()=>'',chat:async()=>{childCalls++;return {content:'child answer'};}};
    const parent:ModelHost={name:'parent-model',complete:async()=>'',select:name=>name===child.name?child:undefined,chat:async messages=>{
      parentCalls++;
      return parentCalls===1?{content:null,tool_calls:[{id:'one',type:'function',function:{name:'delegate',arguments:'{"task":"summarize"}'}}]}:{content:'Parent got '+messages[messages.length-1]?.content};
    }};
    const graph={id:'agents',name:'Agents',projectPath:'',nodes:[
      {id:'in',kind:'input',ref:'',title:'Input',x:0,y:0},
      {id:'agent',kind:'agent',ref:'parent',title:'Parent',x:1,y:0,portableAgent:{
        model:parent.name,instruction:'Delegate',skills:[],maxTurns:4,
        tools:[{name:'delegate',kind:'agent',ref:'child',command:'run'}],
        library:{child:{model:child.name,instruction:'Answer',skills:[],tools:[],maxTurns:2}},
      }},
    ],edges:[{from:'in',to:'agent',kind:'flow'}]};
    const result=await executeRelease(graph,'task',new AbortController().signal,'nested',undefined,undefined,parent);
    expect(result.output).toBe('Parent got "child answer"');
    expect(parentCalls).toBe(2);expect(childCalls).toBe(1);
  });
});

it('runs an agent with its uploaded model package and grants the exact deployment capability',async()=>{
  const ref='ext-'+'b'.repeat(64);
  const graph:System={id:'uploaded-model',name:'Agent',projectPath:'',nodes:[
    {id:'in',kind:'input',ref:'',title:'Input',x:0,y:0},
    {id:'a',kind:'agent',ref:'saved',title:'Saved',x:1,y:0,portableAgent:{model:uploadedModelName(ref),instruction:'Answer',skills:[],tools:[],maxTurns:4}},
  ],edges:[{from:'in',to:'a',kind:'flow'}]};
  expect(releaseCapabilities(graph)).toEqual(['build.data.v1',toolCapability('extension',ref,'model_chat')]);
  const invoke=vi.fn(async()=>({content:'Uploaded model answer'}));
  const result=await executeRelease(graph,'Question',new AbortController().signal,'run',undefined,undefined,undefined,undefined,{},[],{capabilities:[],invoke});
  expect(result.output).toBe('Uploaded model answer');
  expect(invoke).toHaveBeenCalledWith('extension',ref,'model_chat',expect.objectContaining({messages:expect.arrayContaining([expect.objectContaining({role:'user',content:'Question'})]),tools:[]}),expect.anything());
});
