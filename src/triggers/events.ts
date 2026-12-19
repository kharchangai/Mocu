import type {Source,Signal} from './types';

type Handler=(event:Signal)=>Promise<void>;
let handler:Handler|undefined;
export function bindEvents(fn?:Handler){handler=fn}
export function event(type:Source,text:string,extra:Partial<Signal>={}):Signal{
  return {id:crypto.randomUUID(),time:Date.now(),path:'',chat:'',origin:'',chain:[],...extra,type,text:text.slice(0,32000)};
}
export function emitEvent(type:Source,text:string,extra:Partial<Signal>={}){
  if(handler) void handler(event(type,text,extra)).catch(e=>console.error('Trigger event failed',e));
}
