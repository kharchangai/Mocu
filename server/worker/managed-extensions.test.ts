import {it,expect,vi} from 'vitest';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {managedTools} from './managed-extensions';
import {toolCapability} from './model';

it('keeps a configured extension alive, restricts commands and resolves agent callbacks',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'managed-test-'));
  const stop=new AbortController();
  try{
    const path=join(dir,'profile.json');
    writeFileSync(path,JSON.stringify({extensions:[{id:'sample',commands:['call','missing'],config:{field:'ok'}}],agents:[{name:'agent',instruction:'Answer',model:'m'}]}));
    const code=`
      import {createInterface} from 'node:readline';
      const send=data=>console.log(JSON.stringify(data));
      let n=0,request;
      createInterface({input:process.stdin}).on('line',line=>{
        const msg=JSON.parse(line);
        if(msg.method==='extension.execute'){
          request=msg;
          send({method:'mocu.agents.run',params:{agentId:'agent',input:'hello'},id:'callback'});
        }else send({id:request.id,result:{success:true,output:[++n,msg.result.text,request.params.config.field]}});
      });
    `;
    const base={capabilities:[],invoke:vi.fn()};
    const model={name:'m',complete:vi.fn(async()=> 'reply')};
    const tools=managedTools(base,model,stop.signal,path,{sample:{commands:['call','other'],agents:true,code}});
    expect(tools.capabilities).toEqual([toolCapability('extension','sample','call')]);
    for(const n of [1,2])expect(await tools.invoke('extension','sample','call',{},stop.signal)).toEqual([n,'reply','ok']);
    await tools.invoke('extension','sample','other',{},stop.signal);
    expect(base.invoke).toHaveBeenCalledOnce();
  }finally{stop.abort();rmSync(dir,{recursive:true,force:true});}
});
