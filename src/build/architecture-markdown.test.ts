import { afterEach, expect, it, vi } from 'vitest';
import { architectureDesignTemplate, exportBuildArchitecture } from './architecture-markdown';
import { architectureAttachmentTool } from './architecture-attachment';
import { saveBuildRun } from './run-history';
import { storeSystems } from './storage';
import type { System } from './system';

vi.mock('./resources', () => ({
  loadCatalog:async () => ({
    agents:[{agentName:'Writer',description:'Summarizes',mainInstruction:'Return JSON with summary.',agents:[],skills:[],
      tools:['summarize_text'],extensions:[],llm:null,path:'private-agent-path'}],
    skills:[],extensions:[],servers:[],
  }),
}));

afterEach(() => vi.unstubAllGlobals());

it('exports the main graph, nested graph, exact mappings, prompts and opt-in tool traces as Markdown', async () => {
  const values = new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(key:string) => values.get(key),setItem:(key:string,value:string) => values.set(key,value)});
  vi.stubGlobal('window',new EventTarget());
  const input = {id:'input',kind:'input' as const,ref:'',title:'Input',x:30,y:30};
  const child: System = {id:'child',name:'Extract',projectPath:'',nodes:[input,
    {...input,id:'worker',kind:'agent',ref:'Writer',title:'Writer',input:'Summarize {{input}}',x:330}],
    edges:[{from:'input',to:'worker',kind:'flow'}]};
  const main: System = {id:'root',name:'Report',projectPath:'',nodes:[input,
    {...input,id:'call',kind:'system',ref:'child',title:'Call nested',x:330}],
    edges:[{from:'input',to:'call',kind:'flow',outputPath:'record',field:'document'}]};
  storeSystems([main,child]);
  saveBuildRun({id:'child-run',startedAt:'2026-12-26T12:00:00Z',status:'completed',graph:child,steps:{
    worker:{status:'done',tools:[{id:'one',name:'summarize_text',status:'done',input:'historical input',output:'historical tool output'}]},
  }});
  const {markdown} = await exportBuildArchitecture('root');
  const documents = Array.from(markdown.matchAll(/\x60{3}json\n([\s\S]*?)\n\x60{3}/g),match => JSON.parse(match[1]));
  expect(documents).toEqual(expect.arrayContaining([main,child,expect.objectContaining({mainInstruction:'Return JSON with summary.'})]));
  expect(markdown).toContain('input → call · flow · outputPath=record · field=document');
  expect(markdown).toContain('Resource: tool / summarize_text');
  expect(markdown).not.toContain('private-agent-path');
  expect(markdown).not.toContain('historical tool output');
  const withRun = await exportBuildArchitecture('root',true);
  expect(withRun.markdown).toContain('historical tool output');
  const attachment = architectureAttachmentTool({name:'Report.md',markdown:withRun.markdown});
  const {sections} = JSON.parse(await attachment.invoke({action:'outline'}));
  const exact = sections.find((section:{title:string}) => section.title === 'Exact graph');
  expect(JSON.parse(await attachment.invoke({action:'read',offset:exact.offset,characters:exact.length})).content)
    .toContain('"outputPath": "record"');
});

it('produces a stand-alone design brief and ignores fake headings inside source fences', async () => {
  const template = architectureDesignTemplate();
  expect(template).toContain('Mocu Build contract');
  expect(template).toContain('Resources to reuse or build');
  const ticks = String.fromCharCode(96).repeat(3);
  const markdown = '# طرح\n' + ticks + 'text\n## belongs to source\n' + ticks + '\n## inputs\n😀 payload';
  const reader = architectureAttachmentTool({name:'design.md',markdown});
  const {sections} = JSON.parse(await reader.invoke({action:'outline'}));
  expect(sections.map((section:{title:string}) => section.title)).toEqual(['طرح','inputs']);
  const emoji = markdown.indexOf('😀');
  const first = JSON.parse(await reader.invoke({action:'read',offset:emoji - 1,characters:2}));
  expect(first).toMatchObject({content:'\n',nextOffset:emoji});
  expect(JSON.parse(await reader.invoke({action:'read',offset:emoji,characters:2})).content).toBe('😀');
});
