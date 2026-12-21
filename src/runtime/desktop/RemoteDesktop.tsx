import {useEffect,useRef,useState} from 'react';
import type {KeyboardEvent,MouseEvent} from 'react';
import {Expand,Monitor,Pause,Play,Minimize,MousePointer2} from 'lucide-react';
import {desktopClient} from './remote-sync';
import type {Connection} from '../sync/connection';
import type {DesktopInput,GuiFrame,GuiStatus} from '../contracts/gui';
import {guiHeight,guiWidth} from '../contracts/gui';

const keys:Record<string,string>={Enter:'Return',Escape:'Escape',Backspace:'BackSpace',Tab:'Tab',Delete:'Delete',ArrowLeft:'Left',ArrowRight:'Right',ArrowDown:'Down',ArrowUp:'Up',Home:'Home',End:'End',PageUp:'Page_Up',PageDown:'Page_Down',' ':'space'};
export function RemoteDesktop({profile,live,busy}:{profile:Connection;live:boolean;busy:boolean}) {
  const [watch,setWatch]=useState(false);
  const [control,setControl]=useState(false);
  const controlling=useRef(false);
  const [expanded,setExpanded]=useState(false);
  const [frame,setFrame]=useState<GuiFrame>();
  const [status,setStatus]=useState<GuiStatus>();
  const [error,setError]=useState('');
  const [interactionError,setInteractionError]=useState('');
  const screen=useRef<HTMLImageElement>(null);
  const press=useRef<{x:number;y:number}|undefined>(undefined);
  const inputQueue=useRef<Promise<void>>(Promise.resolve());
  const generation=useRef(0);
  const [text,setText]=useState('');
  useEffect(()=>{
    generation.current++;
    if(!live||!watch){setControl(false);return;}
    let closed=false;let timer:ReturnType<typeof setTimeout>;
    const client=desktopClient(profile);
    async function refresh(){
      try{
        if(document.visibilityState==='hidden')return;
        const state=await client.call<GuiStatus>('GET','/v1/client/gui/status');
        if(closed)return;setStatus(state);
        if(!state.display)throw Error('The server display is starting.');
        const image=await client.call<GuiFrame>('GET','/v1/client/gui/frame');
        if(closed)return;setFrame(image);setError('');
      }catch(error){if(!closed){setError(String(error));setControl(false);}}
      finally{if(!closed)timer=setTimeout(()=>void refresh(),controlling.current?450:850);}
    }
    void refresh();
    return()=>{closed=true;clearTimeout(timer);generation.current++;};
  },[watch,live,profile.id,profile.token,profile.url]);
  useEffect(()=>{controlling.current=control;if(!control)generation.current++;},[control]);
  function input(action:DesktopInput){
    if(!control||!live||!watch||error||document.visibilityState==='hidden')return;
    const revision=generation.current;
    inputQueue.current=inputQueue.current.catch(()=>{}).then(async()=>{
      if(revision!==generation.current)return;
      try{await desktopClient(profile).call('POST','/v1/client/gui/input',action);setInteractionError('');}catch(error){setInteractionError(String(error));setControl(false);}
    });
  }
  function coordinates(event:{clientX:number;clientY:number}){
    const bounds=screen.current!.getBoundingClientRect();
    return {x:Math.max(0,Math.min(guiWidth-1,Math.floor((event.clientX-bounds.left)/bounds.width*guiWidth))),y:Math.max(0,Math.min(guiHeight-1,Math.floor((event.clientY-bounds.top)/bounds.height*guiHeight)))};
  }
  function click(event:MouseEvent<HTMLImageElement>,button:'left'|'right'|'middle'='left'){
    if(!control)return;event.preventDefault();screen.current?.focus();input({action:'click',...coordinates(event),button,count:1});
  }
  function key(event:KeyboardEvent<HTMLImageElement>){
    if(!control||['Shift','Control','Alt','Meta'].includes(event.key))return;
    event.preventDefault();
    if(event.key.length===1&&!event.ctrlKey&&!event.altKey&&!event.metaKey){input({action:'text',text:event.key});return;}
    const mapped=keys[event.key]??(/^[a-zA-Z0-9]$|^F(?:[1-9]|1[0-2])$/.test(event.key)?event.key.toLowerCase().replace(/^f(\d+)$/,'F$1'):'');
    if(mapped)input({action:'key',key:[event.ctrlKey?'ctrl':'',event.altKey?'alt':'',event.shiftKey?'shift':'',event.metaKey?'super':'',mapped].filter(Boolean).join('+')});
  }
  const connected=live&&watch&&!error&&!!frame;
  return <section className={`server-section remote-desktop${expanded?' remote-desktop-expanded':''}`}>
    <div className="server-section-heading"><div><h2>Server desktop</h2><p>Watch Google Chrome and applications running on your VPS.</p></div><div className="server-actions">
      <button className="server-action" disabled={!live&&!watch} onClick={()=>{setWatch(!watch);if(watch){setControl(false);setExpanded(false);setFrame(undefined);setError('');}}}>{watch?<Pause size={15}/>:<Play size={15}/>} {watch?'Pause viewer':'Open viewer'}</button>
      {watch&&<button className="server-action" onClick={()=>setExpanded(!expanded)} aria-label={expanded?'Exit expanded viewer':'Expand viewer'}>{expanded?<Minimize size={16}/>:<Expand size={16}/>}</button>}
    </div></div>
    <div className="server-panel remote-desktop-panel">
      <div className="remote-desktop-toolbar"><span className="remote-desktop-state"><span className={'remote-desktop-dot'+(connected?' live':'')}/>{connected?'Live · '+(status?.activity?.some(item=>item.source==='browser'&&item.state==='running')?'Browser action running':status?.browser?'Chrome connected':status?.browserState==='sleeping'?'Chrome sleeping':status?.browserState==='starting'?'Starting Chrome':'Chrome reconnecting'):watch?(error?'Connection interrupted':'Connecting…'):'Viewer paused'}</span>
        <button className={control?'server-primary':'server-action'} disabled={!connected} aria-pressed={control} onClick={()=>setControl(!control)}><MousePointer2 size={14}/>{control?'Release control':'Take control'}</button></div>
      {busy&&watch&&<div className="remote-desktop-note">An agent is running. Manual control uses the same desktop session.</div>}
      {error&&watch&&<div className="remote-desktop-note" role="alert">{error}. Graphical support requires a compatible Ubuntu or Debian VPS. For an older installation, update it from Connection management.</div>}
      {interactionError&&<div className="remote-desktop-note" role="alert">{interactionError}</div>}
      <div className={`remote-desktop-screen${control?' controlling':''}`}>
        {watch&&frame?<img ref={screen} alt="Live VPS graphical desktop" draggable={false} src={'data:image/jpeg;base64,'+frame.jpeg} tabIndex={control?0:-1} onPointerDown={event=>{if(control&&event.button===0){press.current=coordinates(event);event.currentTarget.setPointerCapture(event.pointerId);screen.current?.focus();}}} onPointerUp={event=>{if(!control||event.button!==0||!press.current)return;const start=press.current;press.current=undefined;const end=coordinates(event);if(Math.hypot(start.x-end.x,start.y-end.y)>6)input({action:'drag',...start,toX:end.x,toY:end.y});else input({action:'click',...end});}} onPointerCancel={()=>{press.current=undefined;}} onContextMenu={event=>click(event,'right')} onAuxClick={event=>{if(event.button===1)click(event,'middle');}} onKeyDown={key} onPaste={event=>{if(control){event.preventDefault();const pasted=event.clipboardData.getData('text').slice(0,2000);if(pasted)input({action:'text',text:pasted});}}} onWheel={event=>{if(control&&event.deltaY)input({action:'scroll',...coordinates(event),direction:event.deltaY>0?'down':'up',steps:Math.min(5,Math.max(1,Math.round(Math.abs(event.deltaY)/100)))});}}/>:<div className="remote-desktop-placeholder"><Monitor size={40}/><strong>{watch?'Waiting for the desktop':'Your VPS desktop'}</strong><span>{watch?'The live image will appear when the display is available.':'Open the viewer to see activity in the browser.'}</span></div>}
        {watch&&frame&&!connected&&<span className="remote-desktop-stale">Last frame · disconnected</span>}
      </div>
      {watch&&!!status?.activity?.length&&<details className="remote-desktop-activity"><summary>Recent desktop activity <span>{status.activity[0].action.replace(/([a-z])([A-Z])/g,'$1 $2')} · {status.activity[0].state}</span></summary><ul>{status.activity.map(item=><li key={item.id}><span>{new Date(item.at).toLocaleTimeString()}</span><strong>{item.action.replace(/([a-z])([A-Z])/g,'$1 $2')}</strong><span>{item.source==='browser'?'Browser bridge':item.source==='manual'?'You':'Agent'}</span><span>{item.state}</span></li>)}</ul></details>}
      {control&&<form className="remote-desktop-text" onSubmit={event=>{event.preventDefault();if(text.trim()){input({action:'text',text});setText('');screen.current?.focus();}}}><input aria-label="Text to type on server" placeholder="Type or paste text into the remote desktop" value={text} maxLength={2000} onChange={event=>setText(event.target.value)}/><button className="server-action" disabled={!text.trim()}>Send text</button></form>}
    </div>
  </section>;
}
