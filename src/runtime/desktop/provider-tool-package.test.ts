import {afterEach,expect,it,vi} from 'vitest';
import source from './provider-tool-runtime.mjs?raw';

const moduleUrl='data:text/javascript;base64,'+Buffer.from(source).toString('base64');
afterEach(()=>vi.unstubAllGlobals());

it('executes all four portable tools using their actual saved provider request formats',async()=>{
  const {invokeProviderTool}=await import(/* @vite-ignore */ moduleUrl);
  const fetch=vi.fn().mockResolvedValueOnce(Response.json({choices:[{message:{content:'Search result'}}]}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{content:'Summary'}}]}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"entities":[{"name":"Alice"}]}'}}]}))
    .mockResolvedValueOnce(Response.json({answers:{amount:{value:42}}}));
  vi.stubGlobal('fetch',fetch);
  const profile={key:'fixture',endpoint:'https://provider.invalid/v1/chat/completions',model:'configured-model'};
  expect(await invokeProviderTool('perplexity_search',{query:'latest news'},profile)).toBe('Search result');
  expect(await invokeProviderTool('summarize_text',{text:'Full article',instructions:'Short'},profile)).toBe('Summary');
  expect(await invokeProviderTool('extract_entities',{text:'Alice',entities:{person:'A name'},threshold:0.6,top_n:2},profile)).toEqual({entities:[{name:'Alice'}]});
  expect(await invokeProviderTool('extract_typed_fields',{state:'Total 42',fields:{amount:{type:'number'}},reference_date:'2026-12-21'},{...profile,endpoint:'https://provider.invalid/extractions'})).toEqual({answers:{amount:{value:42}}});
  const bodies=fetch.mock.calls.map(([,init])=>JSON.parse(init.body));
  expect(bodies[0]).toMatchObject({model:'configured-model',messages:[{role:'system',content:expect.stringContaining('Search the web')},{role:'user',content:'latest news'}]});
  expect(bodies[1].messages[0].content).toContain('Short');
  expect(bodies[2].provider).toEqual({options:{scaledown:{entities:{person:'A name'},threshold:0.6,top_n:2}}});
  expect(bodies[3]).toEqual({model:'configured-model',state:'Total 42',fields:{amount:{type:'number'}},reference_date:'2026-12-21'});
  expect(fetch.mock.calls.every(([,init])=>init.headers.Authorization==='Bearer fixture')).toBe(true);
});

it('uses the uploaded original model name and sends the agent’s granted tool schemas',async()=>{
  const {invokeProviderTool}=await import(/* @vite-ignore */ moduleUrl);
  const fetch=vi.fn(async(_url:URL,_init:RequestInit)=>Response.json({choices:[{message:{content:'A real model response'}}]}));
  vi.stubGlobal('fetch',fetch);
  const messages=[{role:'user',content:'Question'}];
  const tool={name:'lookup',kind:'extension',ref:'custom',command:'lookup',inputSchema:{type:'object'}};
  expect(await invokeProviderTool('model_chat',{messages,tools:[tool],reasoningEffort:'none'},{key:'fixture',endpoint:'https://provider.invalid/v1/chat/completions',model:'custom/model'})).toEqual({content:'A real model response',tool_calls:undefined});
  expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toMatchObject({model:'custom/model',messages,reasoning:{effort:'none'},tools:[{type:'function',function:{name:'lookup',parameters:{type:'object'}}}]});
});

