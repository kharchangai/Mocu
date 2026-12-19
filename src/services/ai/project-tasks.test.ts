import { expect, it, vi } from 'vitest';
import { controlTask, ready, startTask, syncDiscussion, type Task } from './project-tasks';

const mock = vi.hoisted(()=>({executeTaskJob:vi.fn(),reportTask:vi.fn()}));
vi.mock('./project-agent',()=>mock);
const jobs = () => ['agent_market','agent_news'].map((tool,i)=>({
  tool,args:{},required:i===0,status:'running' as const,log:[]
}));
it('gates reports by success and never repeats consumed results',()=>{
  const t:Task = {id:'1',chat:'c',path:'p',title:'x',snapshot:'',request:'',model:'',agents:[],servers:[],extensions:[],
    policy:'all',followUp:'',jobs:jobs(),started:0,consumed:[],reports:[]};
  t.jobs[0].status='done';
  expect(ready(t)).toEqual([]);
  t.policy='required';
  expect(ready(t)).toEqual([0]);
  t.policy='none';
  expect(ready(t)).toEqual([]);
  t.policy='any';
  expect(ready(t)).toEqual([0]);
  t.consumed=[0];
  t.jobs[1].status='done';
  expect(ready(t)).toEqual([]);
  t.policy='each';
  expect(ready(t)).toEqual([1]);
  t.paused=true;
  expect(ready(t)).toEqual([]);
});
it('detaches jobs, waits for current discussion and reports once in the owning scope',async()=>{
  vi.stubGlobal('window',new EventTarget());
  mock.executeTaskJob.mockResolvedValue({text:'evidence',failed:false});
  mock.reportTask.mockResolvedValue('combined');
  const t=startTask({chat:'a',path:'p',title:'topic',snapshot:'before',request:'goal',model:'',agents:[],servers:[],extensions:[],
    policy:'all',followUp:'report',jobs:jobs()});
  syncDiscussion(t,[],true);
  syncDiscussion({...t,chat:'b',jobs:jobs()},[{role:'user',content:'private'}],false);
  await vi.waitFor(()=>expect(t.jobs.map(j=>j.output)).toEqual(['evidence','evidence']));
  expect(mock.reportTask).not.toHaveBeenCalled();
  controlTask(t,'update','new scope');
  syncDiscussion(t,[{role:'assistant',content:'new evidence'}],false);
  await vi.waitFor(()=>expect(t.reports).toEqual([{text:'combined'}]));
  expect(mock.reportTask).toHaveBeenCalledExactlyOnceWith(t,[0,1],'assistant new evidence',expect.any(AbortSignal));
  vi.unstubAllGlobals();
});
