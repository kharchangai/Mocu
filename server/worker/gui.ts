import {execFile,spawn,type ChildProcess} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {createServer,request,type IncomingMessage,type ServerResponse} from 'node:http';
import {chmodSync,readFileSync,readdirSync} from 'node:fs';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {browserInput,desktopInput,GuiActionRejected,guiHeight,guiPath,guiWidth,type GuiStatus,type GuiActivity,type GuiFrame} from '../../src/runtime/contracts/gui';

const run=promisify(execFile);
const maxBytes=2*1024*1024;
const bridgePort=38742;
const send=(res:ServerResponse,status:number,value:unknown)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
async function read(req:IncomingMessage){
  const chunks:Buffer[]=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>maxBytes)throw new Error('Request too large');chunks.push(chunk);}
  return JSON.parse(Buffer.concat(chunks).toString());
}
function taskPressure(){
  try{
    const group=readFileSync('/proc/self/cgroup','utf8').split('\n').find(line=>line.startsWith('0::'))?.slice(3);
    if(group===undefined)return '';
    const readCounter=(name:string)=>readFileSync('/sys/fs/cgroup'+group+'/'+name,'utf8').trim();
    return ` (cgroup tasks=${readCounter('pids.current')}/${readCounter('pids.max')}; ${readCounter('pids.events')})`;
  }catch{return '';}
}
let lastTaskWarning=0;
async function xdo(...args:string[]){
  for(let attempt=0;;attempt++){
    try{return (await run('xdotool',args,{timeout:5000,maxBuffer:16384})).stdout.trim();}
    catch(error){
      const failure=error as NodeJS.ErrnoException;
      if(failure.code!=='EAGAIN'||failure.syscall!=='spawn xdotool')throw error;
      if(Date.now()-lastTaskWarning>=30_000){
        lastTaskWarning=Date.now();
        console.warn('Mocu GUI: Linux could not start xdotool (EAGAIN)'+taskPressure());
      }
      if(attempt===2)throw new GuiActionRejected('The server could not start desktop input. Try again shortly; check the mocu-gui service log if it keeps happening.');
      await delay(100*(attempt+1));
    }
  }
}
async function pasteText(value:string){
  await new Promise<void>((resolve,reject)=>{
    const child=spawn('xclip',['-selection','clipboard','-in'],{stdio:['pipe','ignore','ignore']});
    const timeout=setTimeout(()=>{child.kill();reject(new Error('Clipboard timed out'));},5000);
    child.once('error',error=>{clearTimeout(timeout);reject(error);});
    child.once('exit',code=>{clearTimeout(timeout);if(code===0)resolve();else reject(new Error('Clipboard unavailable'));});
    child.stdin.on('error',reject);child.stdin.end(value);
  });
  await xdo('key','--clearmodifiers','ctrl+v');
}
function applications(){
  return readdirSync('/usr/share/applications').filter(file=>file.endsWith('.desktop')).flatMap(file=>{
    let text:string;try{text=readFileSync('/usr/share/applications/'+file,'utf8').split('[Desktop Action')[0];}catch{return [];}
    if(/^NoDisplay=true$|^Hidden=true$/m.test(text))return [];
    return [{id:file.slice(0,-8),name:/^Name=(.+)$/m.exec(text)?.[1]??file}];
  });
}
async function windows(){
  const {stdout}=await run('wmctrl',['-lpGx'],{timeout:5000,maxBuffer:65536});
  let focused=0;try{focused=Number(await xdo('getactivewindow'));}catch{/* no focused window */}
  return stdout.split(/\r?\n/).flatMap(line=>{
    const match=/^(0x[0-9a-f]+)\s+(-?\d+)\s+(\d+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+\S+\s*(.*)$/i.exec(line);
    if(!match)return [];
    const id=Number(match[1]);
    return [{id,pid:Number(match[3]),x:Number(match[4]),y:Number(match[5]),width:Number(match[6]),height:Number(match[7]),app:match[8],title:match[9],focused:id===focused}];
  });
}
export async function desktopAction(input:unknown){
  const action=desktopInput.parse(input);
  switch(action.action){
    case 'inspect':return {title:await xdo('getactivewindow','getwindowname'),width:guiWidth,height:guiHeight};
    case 'click':await xdo('mousemove',String(action.x),String(action.y),'click','--repeat',String(action.count),String({left:1,middle:2,right:3}[action.button]));break;
    case 'scroll':await xdo('mousemove',String(action.x),String(action.y),'click','--repeat',String(action.steps),String({up:4,down:5,left:6,right:7}[action.direction]));break;
    case 'key':await xdo('key','--clearmodifiers',action.key);break;
    case 'text':if(action.text.length===1&&/^[ -~]$/.test(action.text))await xdo('type','--clearmodifiers','--',action.text);else await pasteText(action.text);break;
    case 'drag':await xdo('mousemove',String(action.x),String(action.y),'mousedown','1','mousemove',String(action.toX),String(action.toY),'mouseup','1');break;
    case 'move':await xdo('mousemove',String(action.x),String(action.y));break;
    case 'windows':return windows();
    case 'window':{
      if(!(await windows()).some(window=>window.id===action.windowId))throw new Error('Window no longer exists');
      const id=String(action.windowId),hex='0x'+action.windowId.toString(16);
      if(action.operation==='focus')await xdo('windowactivate','--sync',id);
      else if(action.operation==='minimize')await xdo('windowminimize',id);
      else if(action.operation==='close')await run('wmctrl',['-ic',hex],{timeout:5000});
      else if(action.operation==='maximize')await run('wmctrl',['-ir',hex,'-b','add,maximized_vert,maximized_horz'],{timeout:5000});
      else{await run('wmctrl',['-ir',hex,'-b','remove,maximized_vert,maximized_horz'],{timeout:5000});await xdo('windowactivate','--sync',id);}
      break;
    }
    case 'applications':return applications();
    case 'launch':if(!applications().some(app=>app.id===action.app))throw new Error('Application is not installed');await run('gtk-launch',[action.app],{timeout:5000,maxBuffer:16384});break;
  }
  return {ok:true};
}
export function guiCall<T=unknown>(path:string,input?:unknown,signal?:AbortSignal,socketPath=guiPath,timeout=25000):Promise<T>{
  return new Promise((resolve,reject)=>{
    const req=request({socketPath,path,method:input===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},signal:signal?AbortSignal.any([signal,AbortSignal.timeout(timeout)]):AbortSignal.timeout(timeout)},res=>{
      const chunks:Buffer[]=[];let size=0;
      res.on('data',chunk=>{size+=chunk.length;if(size>maxBytes){req.destroy(new Error('GUI response too large'));return;}chunks.push(chunk);});
      res.on('error',reject);res.on('end',()=>{try{const value=JSON.parse(Buffer.concat(chunks).toString());if(res.statusCode!==200)throw value.rejected===true?new GuiActionRejected(value.error):new Error(value.error??'GUI unavailable');resolve(value);}catch(error){reject(error);}});
    });
    req.on('error',reject);req.end(input===undefined?undefined:JSON.stringify(input));
  });
}

// A single interactive browser session, served to the worker and coordinator over a private Unix socket.
export async function serveGui(signal:AbortSignal,options:{token?:string;worker?:string;socket?:string;port?:number;ready?:(port:number)=>void;displayProbe?:()=>Promise<void>;browserExecutable?:string;idleMs?:number;launchBrowser?:()=>ChildProcess;captureFrame?:()=>Promise<GuiFrame>}={}){
  const token=options.token??readFileSync('/var/lib/mocu-gui/extension/token','utf8').trim();
  const worker=options.worker??process.env.MOCU_GUI_WORKER;
  const socket=options.socket??guiPath;
  if(!worker||token.length<32)throw new Error('Missing managed GUI identity');
  let extensionId:string|undefined;try{extensionId=readFileSync('/opt/mocu/gui-extension-id','utf8').trim();}catch{/* fixture or previous session */}
  let lastPoll=0;
  const executable=options.browserExecutable??process.env.MOCU_GUI_BROWSER;
  const managed=Boolean(executable||options.launchBrowser);
  const idleMs=options.idleMs??60_000;
  let child:ChildProcess|undefined;
  let stopping=false,verified=false;
  let nextStart=0,nextReset=0;
  let lastUse=Date.now();
  let hold:{id:string;expires:number}|undefined;
  let resetRequested=false;
  let resetting:Promise<void>|undefined;
  function touch(){lastUse=Date.now();}
  function startBrowser(){
    if(!managed||child||signal.aborted||Date.now()<nextStart)return;
    nextStart=Date.now()+2000;
    lastPoll=0;
    const process=options.launchBrowser?.()??spawn(executable!,['--user-data-dir=/var/lib/mocu-gui/profile','--no-first-run','--no-default-browser-check','--disable-dev-shm-usage','--disable-background-mode','--window-position=0,0','--window-size=1280,800','--ozone-platform=x11','--restore-last-session'],{stdio:['ignore','ignore','inherit']});
    child=process;
    const ended=()=>{if(child===process){child=undefined;stopping=false;lastPoll=0;if(poll){send(poll,200,null);poll=undefined;}pending?.reject(new Error('Chrome closed during browser action'));}};
    process.once('error',ended);process.once('exit',ended);
    touch();
  }
  async function ensureBrowser(){
    if(!managed)return;
    const deadline=Date.now()+25_000;
    touch();
    while(Date.now()<deadline&&!signal.aborted){
      startBrowser();
      if(child&&!stopping&&Date.now()-lastPoll<25000)return;
      await delay(150,undefined,{signal});
    }
    throw new GuiActionRejected('Google Chrome did not become ready');
  }
  function stopBrowser(){
    if(!child||stopping)return;
    stopping=true;const process=child;
    // Chrome handles SIGTERM gracefully, persisting its dedicated profile.
    process.kill('SIGTERM');
    const fallback=setTimeout(()=>{if(child===process)process.kill('SIGKILL');},8000);
    fallback.unref();process.once('exit',()=>clearTimeout(fallback));
  }
  type Pending={id:string;action:unknown;resolve:(value:unknown)=>void;reject:(error:Error)=>void;sent:boolean};
  let pending:Pending|undefined;
  let poll:ServerResponse|undefined;
  const dispatch=()=>{if(poll&&pending&&!pending.sent){const response=poll;poll=undefined;pending.sent=true;send(response,200,{id:pending.id,action:pending.action});}};
  const browser= (action:ReturnType<typeof browserInput.parse>|{action:'resetTabs'},response?:ServerResponse)=>{
    if(Date.now()-lastPoll>25000)throw new GuiActionRejected('Browser extension is disconnected');
    if(pending)throw new GuiActionRejected('Browser is processing another action');
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{const sent=pending?.sent;pending=undefined;reject(sent?new Error('Browser action timed out; inspect the browser before retrying'):new GuiActionRejected('Browser action was not delivered to Chrome'));},action.action==='executeJavaScript'?120000:20000);
      pending={id:randomUUID(),action,sent:false,resolve:value=>{clearTimeout(timer);pending=undefined;resolve(value);},reject:error=>{clearTimeout(timer);pending=undefined;reject(error);}};
      const cancel=()=>{if(pending&&!pending.sent&&pending.id===id)pending.reject(new Error('Browser request cancelled'));};
      const id=pending.id;
      response?.once('close',cancel);
      dispatch();
    });
  };
  const bridge=createServer(async(req,res)=>{
    try{
      const auth=Buffer.from(req.headers.authorization??'');const expected=Buffer.from('Bearer '+token);
      if(auth.length!==expected.length||!timingSafeEqual(auth,expected)){send(res,403,{error:'Forbidden'});return;}
      if(req.method==='GET'&&req.url==='/poll'){
        lastPoll=Date.now();verified=true;if(poll)send(poll,200,null);poll=res;
        const timer=setTimeout(()=>{if(poll===res){poll=undefined;send(res,200,null);}},12000);
        res.on('close',()=>{clearTimeout(timer);if(poll===res)poll=undefined;});dispatch();return;
      }
      if(req.method==='POST'&&req.url==='/result'){
        const result=await read(req); lastPoll=Date.now();
        if(pending&&result.id===pending.id&&pending.sent){if(result.ok===true)pending.resolve(result.result);else pending.reject(new Error(String(result.error??'Browser action failed').slice(0,2000)));}
        send(res,200,{ok:true});return;
      }
      send(res,404,{error:'Unknown browser endpoint'});
    }catch(error){send(res,400,{error:String(error)});}
  });
  const activity:GuiActivity[]=[];
  async function record(source:GuiActivity['source'],action:string,execute:()=>Promise<unknown>){
    const event:GuiActivity={id:randomUUID(),action,source,state:'running',at:Date.now()};
    activity.unshift(event);if(activity.length>12)activity.pop();
    try{const result=await execute();event.state='completed';return result;}
    catch(error){event.state='failed';throw error;}
  }
  let capturing:Promise<GuiFrame>|undefined;
  let lastFrame:{image:GuiFrame;at:number}|undefined;
  let displayProbe:Promise<boolean>|undefined;
  let lastDisplay:{available:boolean;at:number}|undefined;
  async function displayAvailable(){
    if(lastDisplay&&Date.now()-lastDisplay.at<2000)return lastDisplay.available;
    displayProbe??=(async()=>{
      try{if(options.displayProbe)await options.displayProbe();else await xdo('getdisplaygeometry');return true;}catch{return false;}
    })().then(available=>{lastDisplay={available,at:Date.now()};return available;}).finally(()=>{displayProbe=undefined;});
    return displayProbe;
  }
  async function capture(viewer:boolean){
    if(viewer&&lastFrame&&Date.now()-lastFrame.at<1000)return lastFrame.image;
    capturing??=(options.captureFrame?.()??run('import',['-window','root','-quality','65','jpeg:-'],{encoding:'buffer',timeout:5000,maxBuffer:1024*1024}).then(({stdout})=>({jpeg:stdout.toString('base64'),width:guiWidth,height:guiHeight})))
      .then(image=>{lastFrame={image,at:Date.now()};return image;}).finally(()=>{capturing=undefined;});
    return capturing;
  }
  let inputBusy=false;
  function resetTabs(){
    if(resetting)return resetting;
    if(!resetRequested||pending||inputBusy||Date.now()-lastPoll>25000||Date.now()<nextReset)return;
    nextReset=Date.now()+5000;
    resetting=record('browser','resetTabs',()=>browser({action:'resetTabs'})).then(()=>{resetRequested=false;touch();},()=>{/* Retry when the extension returns. */}).finally(()=>{resetting=undefined;});
    return resetting;
  }
  async function prepareBrowser(){
    await ensureBrowser();
    if(resetRequested){
      const deadline=Date.now()+25_000;
      while(pending&&!resetting&&Date.now()<deadline)await delay(100,undefined,{signal});
      nextReset=0;
      await resetTabs();
      if(resetRequested)throw new GuiActionRejected('The previous browser session is still being reset');
    }
  }
  function sessionId(input:unknown){
    if(typeof input!=='object'||input===null||!('id' in input)||typeof input.id!=='string'||input.id.length>200||!input.id)throw Error('Invalid GUI session');
    return input.id;
  }
  const idleTimer=setInterval(()=>{
    if(managed&&!verified&&!child)startBrowser();
    if(hold&&hold.expires<=Date.now()){hold=undefined;touch();}
    if(!hold)void resetTabs();
    if(managed&&!hold&&!pending&&!resetting&&!inputBusy&&Date.now()-lastUse>=idleMs)stopBrowser();
  },250);
  idleTimer.unref();
  const control=createServer(async(req,res)=>{
    try{
      if(req.method==='GET'&&req.url==='/status'){
        const display=await displayAvailable();
        const status:GuiStatus={worker,display,browser:display&&Date.now()-lastPoll<25000,browserAvailable:display&&(verified||Date.now()-lastPoll<25000),browserState:Date.now()-lastPoll<25000?'ready':child?'starting':'sleeping',width:guiWidth,height:guiHeight,activity,extensionId};send(res,200,status);return;
      }
      if(req.method==='POST'&&req.url==='/session/begin'){
        const id=sessionId(await read(req));hold={id,expires:Date.now()+60_000};touch();await prepareBrowser();send(res,200,{ok:true});return;
      }
      if(req.method==='POST'&&req.url==='/session/renew'){
        const id=sessionId(await read(req));if(hold?.id===id)hold.expires=Date.now()+60_000;send(res,200,{ok:true});return;
      }
      if(req.method==='POST'&&req.url==='/session/end'){
        const input=await read(req),id=sessionId(input);
        if(hold?.id===id){hold=undefined;touch();if(input.completed===true){resetRequested=true;await resetTabs();}}
        send(res,200,{ok:true});return;
      }
      if(req.method==='GET'&&(req.url==='/frame'||req.url==='/viewer-frame')){
        if(req.url==='/viewer-frame'&&!hold){touch();startBrowser();}
        send(res,200,await capture(req.url==='/viewer-frame'));return;
      }
      if(req.method==='POST'&&(req.url==='/input'||req.url==='/manual-input')){
        const input=desktopInput.parse(await read(req));if(inputBusy||pending||resetting)throw new GuiActionRejected('The desktop is processing another action');touch();startBrowser();
        inputBusy=true;try{send(res,200,await record(req.url==='/manual-input'?'manual':'agent',input.action,()=>desktopAction(input)));}finally{if(req.url==='/manual-input')lastFrame=undefined;inputBusy=false;}return;
      }
      if(req.method==='POST'&&req.url==='/browser'){const action=browserInput.parse(await read(req));touch();await prepareBrowser();if(inputBusy)throw new GuiActionRejected('The desktop is processing another action');send(res,200,await record('browser',action.action,()=>browser(action,res)));return;}
      send(res,404,{error:'Unknown GUI endpoint'});
    }catch(error){send(res,503,{error:error instanceof Error?error.message:String(error),rejected:error instanceof GuiActionRejected});}
  });
  await new Promise<void>((resolve,reject)=>{bridge.once('error',reject);bridge.listen(options.port??bridgePort,'127.0.0.1',resolve);});
  try{await new Promise<void>((resolve,reject)=>{control.once('error',reject);control.listen(socket,()=>{if(process.platform!=='win32')chmodSync(socket,0o660);resolve();});});}catch(error){bridge.close();throw error;}
  startBrowser();
  const address=bridge.address();
  if(address&&typeof address!=='string')options.ready?.(address.port);
  await new Promise<void>(resolve=>{const close=()=>{clearInterval(idleTimer);stopBrowser();pending?.reject(new Error('GUI session stopped'));if(poll)send(poll,200,null);bridge.closeAllConnections();control.closeAllConnections();bridge.close();control.close();resolve();};if(signal.aborted)close();else signal.addEventListener('abort',close,{once:true});});
}
