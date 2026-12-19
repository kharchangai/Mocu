import {describe,it,expect,vi} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {fresh,matches,eligible} from './types';
import {classify,startEngine,simulate,propose} from './engine';
import {event,emitEvent} from './events';
import {save,history,configure} from './store';
import {differences} from './sources';

const specialist=vi.hoisted(()=>vi.fn(async()=> 'agent output'));
vi.mock('../chat/agent/agent-runner',()=>({runAgentByName:specialist}));
const decide=vi.hoisted(()=>vi.fn());
vi.mock('../services/ai/tools/decision/Jev_model',()=>({getJevDecision:decide}));
vi.mock('@tauri-apps/api/event',()=>({listen:async()=>()=>{}}));
vi.mock('@tauri-apps/plugin-sql',()=>({default:{load:async()=>{
  const sql=new DatabaseSync(':memory:');
  return {
    execute:async(q:string,args: string[]=[])=>sql.prepare(q).run(...args),
    select:async(q:string,args: string[]=[])=>sql.prepare(q).all(...args)
  };
}}}));
describe('Event routing',()=>{
  it('scopes matching and rejects cycles',()=>{
    const r={...fresh(),path:'A',filter:'interest | stock'};
    const e=event('chat.turn.completed','Stock prices',{path:'A'});
    expect(matches(r,e)).toBe(true);
    expect(matches(r,{...e,path:'B'})).toBe(false);
    expect(matches(r,{...e,chain:[r.id]})).toBe(false);
    expect(matches(r,{...e,text:'different'})).toBe(false);
    expect(eligible(r,[{id:'a',rid:r.id,status:'done',time:4,detail:'',event:'x'}],1000)).toBe('Cooldown');
  });
  it('detects file changes without reading content',()=>{
    expect(differences({a:'1',b:'1',d:'1'},{a:'2',c:'3',d:'1'})).toEqual([
      {file:'a',type:'file.modified'},{file:'b',type:'file.deleted'},{file:'c',type:'file.created'}]);
  });
  it('batches independent conditions and skips AI for plain filters',async()=>{
    const a={...fresh(),condition:'stress?'}, b={...fresh(),condition:'AI?'}, c=fresh();
    decide.mockResolvedValue({answers:{q0:{noul:0.91},q1:{probabilities:{true:0.1}}}});
    const e=event('chat.turn.completed','chip news');
    const scores=await classify([a,b,c],e);
    expect([...scores.values()]).toEqual([1,0.91,0.1]);
    expect(decide).toHaveBeenCalledTimes(1);
    expect(await simulate(c,[e])).toContain('Match');
    expect(decide).toHaveBeenCalledTimes(1);
  });
  it('requires explicit project authorization for automatic activation',async()=>{
    const r={...fresh(),target:'Research',path:'P',condition:'Markets?'};
    expect((await propose(r)).mode).toBe('suggested');
    await configure('discovery:P',{mode:'automatic',allowed:['Research']});
    expect((await propose(r)).mode).toBe('active');
    expect((await propose({...r,target:'Other'})).mode).toBe('suggested');
  });
  it('executes a detached specialist with the event payload and isolated chat ID',async()=>{
    vi.stubGlobal('window',new EventTarget());
    const rule=await save({...fresh(),target:'Research',path:'Scoped',mode:'active',delivery:'silent'});
    const stop=startEngine();
    try{
      emitEvent('chat.turn.completed','prior user request',{path:'Scoped',chat:'chat_1',data:{user:'original',assistant:'context'}});
      await vi.waitFor(async()=>expect((await history(rule.id))[0]?.status).toBe('done'),{timeout:8000});
      expect(specialist).toHaveBeenCalledWith('Research',expect.stringContaining('original'),'Scoped',
        expect.objectContaining({configurable:expect.objectContaining({triggerChain:[rule.id],mocuChatId:expect.not.stringMatching(/^chat_1$/)})}));
      expect((await history(rule.id))[0].detail).toBe('agent output');
    }finally{stop();vi.unstubAllGlobals()}
  });
  it('persists and deduplicates events, shadow evaluates without a second notification',async()=>{
    vi.stubGlobal('window',new EventTarget());
    vi.stubGlobal('CustomEvent',class extends Event{});
    const notice=vi.fn();
    window.addEventListener('mocu-trigger-notice',notice);
    const a=await save({...fresh(),action:'notify',path:'A',mode:'active'});
    const b=await save({...a,id:crypto.randomUUID(),mode:'shadow'});
    const stop=startEngine();
    try{
      for(let i=0;i<2;i++)emitEvent('chat.turn.completed','new',{id:'same',path:'A'});
      await vi.waitFor(async()=>expect((await history(b.id))[0]?.status).toBe('shadow'),{timeout:4000});
      expect((await history(a.id)).length).toBe(1);
      expect(notice).toHaveBeenCalledTimes(1);
    }finally{stop();vi.unstubAllGlobals()}
  });
});
