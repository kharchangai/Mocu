import {describe,expect,it,vi} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {EventEmitter,once} from 'node:events';
import type {ChildProcess} from 'node:child_process';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {guiCall,serveGui} from './gui';
import {desktopInput,browserInput,GuiActionRejected,serverDesktopTool,type GuiStatus} from '../../src/runtime/contracts/gui';
import {toolCapability} from './model';
import {Queue} from '../coordinator/queue';
import {coordinator} from '../coordinator/http';
import {Client} from '../../src/runtime/contracts/client';

const pipe=()=>process.platform==='win32'?'\\\\.\\pipe\\mocu-gui-'+randomUUID():join(tmpdir(),'mocu-gui-'+randomUUID()+'.sock');
describe('managed GUI bridge',()=>{
  it('authenticates the browser extension and returns one correlated browser action through the private socket',async()=>{
    const stop=new AbortController();const socket=pipe();const token=randomBytes(32).toString('hex');
    let ready!:(port:number)=>void;
    const port=new Promise<number>(resolve=>{ready=resolve;});
    const captureFrame=vi.fn(async()=>({jpeg:'fixture',width:1280,height:800}));
    const running=serveGui(stop.signal,{socket,token,worker:'test-vps',port:0,ready,displayProbe:async()=>{},captureFrame});
    try{
      const base='http://127.0.0.1:'+await port;
      expect((await fetch(base+'/poll')).status).toBe(403);
      expect(await guiCall<GuiStatus>('/status',undefined,undefined,socket)).toMatchObject({display:true,browser:false});
      const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
      const poll=fetch(base+'/poll',{headers});
      for(let attempt=0;attempt<30;attempt++){
        if((await guiCall<GuiStatus>('/status',undefined,undefined,socket)).browser)break;
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      const action=guiCall('/browser',{action:'navigateTab',url:'https://example.com/'},undefined,socket);
      const message=await (await poll).json();
      expect(message.action).toEqual({action:'navigateTab',url:'https://example.com/'});
      const frames=await Promise.all([guiCall('/viewer-frame',undefined,undefined,socket),guiCall('/viewer-frame',undefined,undefined,socket)]);
      expect(frames).toEqual([{jpeg:'fixture',width:1280,height:800},{jpeg:'fixture',width:1280,height:800}]);
      expect(captureFrame).toHaveBeenCalledTimes(1);
      expect(await guiCall<GuiStatus>('/status',undefined,undefined,socket)).toMatchObject({activity:[{source:'browser',action:'navigateTab',state:'running'}]});
      await expect(guiCall('/browser',{action:'navigateTab',url:'https://example.net/'},undefined,socket)).rejects.toBeInstanceOf(GuiActionRejected);
      await fetch(base+'/result',{method:'POST',headers,body:JSON.stringify({id:message.id,ok:true,result:{url:'https://example.com/'}})});
      expect(await action).toEqual({url:'https://example.com/'});
      expect((await guiCall<GuiStatus>('/status',undefined,undefined,socket)).activity).toEqual(expect.arrayContaining([expect.objectContaining({source:'browser',action:'navigateTab',state:'completed'})]));
      await expect(guiCall('/browser',{action:'navigateTab',url:'file:///etc/passwd'},undefined,socket)).rejects.toThrow();
    }finally{stop.abort();await running;}
  });
  it('resets tabs at the end of a GUI run, sleeps without a viewer, and wakes for the next run',async()=>{
    const stop=new AbortController(),socket=pipe(),token=randomBytes(32).toString('hex');
    let ready!:(port:number)=>void;
    const port=new Promise<number>(resolve=>{ready=resolve;});
    let starts=0,stops=0;
    const service=serveGui(stop.signal,{socket,token,worker:'test-vps',port:0,ready,displayProbe:async()=>{},idleMs:300,launchBrowser:()=>{
      starts++;const process=new EventEmitter() as ChildProcess;
      process.kill=()=>{stops++;process.emit('exit',0,null);return true;};return process;
    }});
    try{
      const base='http://127.0.0.1:'+await port;
      const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
      const poll=()=>fetch(base+'/poll',{headers});
      const status=()=>guiCall<GuiStatus>('/status',undefined,undefined,socket);
      const initial=poll();
      await vi.waitFor(async()=>expect((await status()).browser).toBe(true));
      await guiCall('/session/begin',{id:'first'},undefined,socket);
      await new Promise(resolve=>setTimeout(resolve,450));
      expect(stops).toBe(0);
      const end=guiCall('/session/end',{id:'first',completed:true},undefined,socket);
      const message=await (await initial).json();
      expect(message.action).toEqual({action:'resetTabs'});
      await fetch(base+'/result',{method:'POST',headers,body:JSON.stringify({id:message.id,ok:true,result:{tabId:1}})});
      await end;
      await vi.waitFor(async()=>expect(await status()).toMatchObject({browser:false,browserAvailable:true,browserState:'sleeping'}),{timeout:2000});
      expect(stops).toBe(1);
      expect(starts).toBe(1);
      const next=guiCall('/session/begin',{id:'second'},undefined,socket);
      await vi.waitFor(()=>expect(starts).toBe(2),{timeout:4000});
      const second=poll();
      await next;
      expect((await status()).browser).toBe(true);
      await guiCall('/session/end',{id:'second',completed:false},undefined,socket);
      // An interrupted/requeued run does not have its tabs reset.
      expect(await (await second).json()).toBeNull();
    }finally{stop.abort();await service;}
  },8000);
  it('checks personal scope, capability, exact VPS and revocation before exposing GUI input and frames',async()=>{
    const queue=new Queue(':memory:');const owner=randomBytes(32).toString('hex');
    const worker=queue.authenticate(queue.pair('local-vps','server').token)!;
    const cap=toolCapability('tool',serverDesktopTool.ref,serverDesktopTool.command);
    queue.heartbeat(worker,[cap]);
    let calls=0;
    const gui:typeof guiCall=async<T>(path:string)=>{if(path==='/status')return {worker:worker.id,display:true,browser:true,width:1280,height:800} as T;calls++;return {ok:true} as T;};
    const server=coordinator(queue,owner,gui);
    server.listen(0,'127.0.0.1');await once(server,'listening');
    const address=server.address();if(!address||typeof address==='string')throw Error('Missing fixture address');
    const pair=(id:string,scope:string,capabilities:string[],devices:string[])=>new Client('http://127.0.0.1:'+address.port,queue.redeemPairing(queue.createPairing({id,scope,capabilities,devices,kind:'desktop',role:'client'}).code).token);
    try{
      const good=pair('good','personal',[cap],[worker.id]);
      const other=pair('other','other',[cap],[worker.id]);
      const ungranted=pair('ungranted','personal',['build.data.v1'],[worker.id]);
      const wrong=pair('wrong','personal',[cap],['other-vps']);
      const path='/v1/client/gui/input';const click={action:'click',x:10,y:15};
      await expect(other.call('POST',path,click)).rejects.toThrow('gui_not_granted');
      await expect(ungranted.call('POST',path,click)).rejects.toThrow('gui_not_granted');
      await expect(wrong.call('GET','/v1/client/gui/frame')).rejects.toThrow('gui_not_granted');
      await expect(good.call('POST',path,{action:'click',x:5000,y:15})).rejects.toThrow('invalid_request');
      expect(calls).toBe(0);
      expect(await good.call('POST',path,click)).toEqual({ok:true});
      expect(calls).toBe(1);
      queue.revoke(worker.id);
      await expect(good.call('GET','/v1/client/gui/frame')).rejects.toThrow('gui_not_granted');
    }finally{await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});queue.close();}
  });
  it('rejects invalid coordinates, option-like keys and non-web URLs',()=>{
    expect(desktopInput.safeParse({action:'key',key:'--help'}).success).toBe(false);
    expect(desktopInput.safeParse({action:'key',key:'ctrl+Shift+Tab'}).success).toBe(true);
    expect(desktopInput.safeParse({action:'drag',x:0,y:0,toX:1280,toY:0}).success).toBe(false);
    expect(browserInput.safeParse({action:'navigateTab',url:'javascript:alert(1)'}).success).toBe(false);
  });
});
