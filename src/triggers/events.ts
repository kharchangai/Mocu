import type {Source,Signal} from './types';

type Handler=(event:Signal)=>Promise<void>;
let handler:Handler|undefined;
const observers=new Set<Handler>();
export function subscribeEvents(fn:Handler){observers.add(fn);return ()=>{observers.delete(fn);};}
export function bindEvents(fn?:Handler){handler=fn}
export function event(type:Source,text:string,extra:Partial<Signal>={}):Signal{
  return {id:crypto.randomUUID(),time:Date.now(),path:'',chat:'',origin:'',chain:[],...extra,type,text:text.slice(0,32000)};
}
export function emitEvent(type:Source,text:string,extra:Partial<Signal>={}){
  const signal=event(type,text,extra);
  if(handler) void handler(signal).catch(e=>console.error('Trigger event failed',e));
  for(const observer of observers)void observer(signal).catch(e=>console.error('Trigger observer failed',e));
}
