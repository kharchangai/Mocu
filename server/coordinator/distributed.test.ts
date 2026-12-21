import { describe,it,expect,vi } from 'vitest';
import { Queue } from './queue';
import { executeRelease } from '../worker/graph';
import { modelCapability } from '../worker/model';

const input={id:'in',kind:'input',ref:'',title:'Input',x:0,y:0};
const data={id:'one',kind:'tool',ref:'data',command:'sum',title:'Sum',x:1,y:0};
const graph={id:'split',name:'Split',projectPath:'',nodes:[input,data],edges:[{from:'in',to:'one',kind:'flow'}]};
describe('distributed coordinator',()=>{
  it('pins two each branches and delivers one aggregate',async()=>{
    const q=new Queue(':memory:');
    try{
      const s=q.authenticate(q.pair('server','server').token)!,d=q.authenticate(q.pair('desktop','desktop').token)!;
      q.heartbeat(s,['build.data.v1']);q.heartbeat(d,['build.data.v1']);
      const release=q.publish(graph);
      const parent=q.submit({v:1,requestId:'each',releaseId:release.id,input:[1,2],placement:{mode:'hybrid',strategy:'each',eachDevices:['server','desktop']}});
      q.driveDistributed();
      const a=q.claim(s)!,b=q.claim(d)!;
      expect(a.id).not.toBe(b.id);
      q.finish(a.id,s,a.epoch,{output:3});
      q.finish(b.id,d,b.epoch,{output:3});
      await vi.waitFor(()=>expect(q.get(String(parent.id)).status).toBe('succeeded'));
      expect(q.inbox()).toHaveLength(1);
      expect(q.get(String(parent.id)).result).toMatchObject({branches:[{deviceId:'server',result:{output:3}},{deviceId:'desktop',result:{output:3}}]});
    }finally{q.close();}
  });
  it('dispatches split steps to their pinned hosts and preserves upstream value',async()=>{
    const q=new Queue(':memory:');
    try{
      const s=q.authenticate(q.pair('server','server').token)!,d=q.authenticate(q.pair('desktop','desktop').token)!;
      q.heartbeat(s,['build.data.v1']);q.heartbeat(d,['build.data.v1']);
      const release=q.publish({...graph,nodes:[input,{...data,placement:{mode:'server_only'}},{...data,id:'two',command:'identity',placement:{mode:'desktop_only',deviceId:'desktop'}}],edges:[...graph.edges,{from:'one',to:'two',kind:'flow'}]});
      const parent=q.submit({v:1,requestId:'split',releaseId:release.id,input:[4,5],placement:{mode:'hybrid',strategy:'split'}});
      q.driveDistributed();
      let first:ReturnType<Queue['claim']>;await vi.waitFor(()=>{first=q.claim(s);expect(first).not.toBeNull();});
      expect(q.claim(d)).toBeNull();
      const result=await executeRelease(first!.graph,first!.input,new AbortController().signal,first!.id);
      q.finish(first!.id,s,first!.epoch,result);
      let second:ReturnType<Queue['claim']>;await vi.waitFor(()=>{second=q.claim(d);expect(second).not.toBeNull();});
      expect(second!.input).toBe(9);
      const last=await executeRelease(second!.graph,second!.input,new AbortController().signal,second!.id);
      q.finish(second!.id,d,second!.epoch,last);
      await vi.waitFor(()=>expect(q.get(String(parent.id)).status).toBe('succeeded'));
      expect(q.get(String(parent.id)).result).toMatchObject({output:9});
      expect(q.inbox()).toHaveLength(1);
    }finally{q.close();}
  });
  it('requires explicit permission to duplicate external effects',()=>{
    const q=new Queue(':memory:');
    try{
      q.pair('server','server');q.pair('desktop','desktop');
      const release=q.publish({...graph,nodes:[input,{...data,ref:'model',command:'fixture'}]});
      const request={v:1,requestId:'unsafe',releaseId:release.id,input:{prompt:'test'},placement:{mode:'hybrid',strategy:'each',eachDevices:['desktop','server']}};
      expect(()=>q.submit(request)).toThrow('duplicate_effects_require_explicit_permission');
      expect(modelCapability('fixture')).toMatch(/^model\./);
    }finally{q.close();}
  });
});
