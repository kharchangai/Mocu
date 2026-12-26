import { expect,it } from 'vitest';
import { agentKey,chatGraph,checkServer,longTask,selectedPath,serverIntent } from './dispatch';
import { modelCapability,toolCapability } from '../../../server/worker/model';
import type {ServerWorkerStatus} from '../contracts/server-status';

it('recognizes requests without treating questions or refusals as authorization',()=>{
  expect(agentKey('تلگرام')).toBe(agentKey('telegram'));
  expect(serverIntent('ایجنت تلگرام روی سرور اجرا بشه')).toBe(true);
  expect(serverIntent('روی سرور اجرا نکن')).toBe(false);
  expect(serverIntent('چطور روی سرور اجرا کنم؟')).toBe(false);
  expect(serverIntent('Run this on my server')).toBe(true);
  expect(serverIntent('/server task')).toBe(true);
  expect(longTask('این کار ممکنه طول بکشه')).toBe(true);
});
it('limits selected files to safe project paths',()=>{
  expect(selectedPath('E:/repo','E:/repo/docs/a.md')).toBe('docs/a.md');
  for(const path of ['E:/repo2/a','E:/repo/../a','E:/repo/.env','E:/repo/.mocu/chat'])expect(()=>selectedPath('E:/repo',path)).toThrow();
});
it('checks all grants on one server including child agents',async()=>{
  const graph=chatGraph('one','hello',{agent:'parent',skills:['read'],extensions:[],files:[]},false);
  const agent={model:'m',instruction:'run',tools:[],skills:[],maxTurns:2};
  graph.nodes[1].portableAgent={...agent,library:{child:{...agent,tools:[{name:'t',kind:'extension',ref:'e',command:'c'}]}}};
  const worker=(cap:string[]):ServerWorkerStatus=>({kind:'server',id:'s',state:'ready',lastSeen:1,activeRun:null,capabilities:['build.data.v1',...cap]});
  const m=modelCapability('m'),t=toolCapability('extension','e','c');
  await expect(checkServer({graph,dependencies:{}},[worker([m]),worker([t])])).rejects.toThrow('e/c');
  await checkServer({graph,dependencies:{}},[worker([m,t])]);
});

it('preserves selected tools when a required capability cannot be prepared', async () => {
  const graph=chatGraph('confirm','hello',{agent:'parent',skills:[],extensions:[],files:[]},false);
  graph.nodes[1].portableAgent={model:'m',instruction:'run',tools:[{name:'t',kind:'tool',ref:'custom',command:'run'}],skills:[],maxTurns:2};
  const worker:ServerWorkerStatus={kind:'server',id:'s',state:'ready',lastSeen:1,activeRun:null,capabilities:['build.data.v1',modelCapability('m')]};
  await expect(checkServer({graph,dependencies:{}},[worker])).rejects.toThrow('custom/run');
  expect(graph.nodes[1].portableAgent?.tools).toEqual([{name:'t',kind:'tool',ref:'custom',command:'run'}]);
});
