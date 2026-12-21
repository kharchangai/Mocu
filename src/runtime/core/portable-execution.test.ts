import { describe,it,expect } from 'vitest';
import { executeRelease } from './portable-execution';
import type { ModelHost } from './portable-execution-types';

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
