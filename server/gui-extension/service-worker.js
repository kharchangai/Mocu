import {runAction} from './browser-actions.js';
const base='http://127.0.0.1:38742';
let running=false;
async function publishStatus(bridgeStatus,bridgeMessage){
  await chrome.storage.local.set({bridgeStatus,bridgeMessage});
  try{await chrome.runtime.sendMessage({type:'bridgeStatus',bridgeStatus,bridgeMessage});}catch{}
}
async function execute(action){
  if(action.action==='resetTabs'){
    const oldTabs=await chrome.tabs.query({});
    const fresh=await chrome.tabs.create({active:true});
    for(const tab of oldTabs){if(tab.id!==undefined&&tab.id!==fresh.id){try{await chrome.tabs.remove(tab.id);}catch(error){if((await chrome.tabs.query({})).some(item=>item.id===tab.id))throw error;}}}
    return {tabId:fresh.id};
  }
  if(action.action==='switchTab'){const tab=await chrome.tabs.update(action.tabId,{active:true});await chrome.windows.update(tab.windowId,{focused:true});return {tabId:tab.id};}
  const result=await runAction(action);
  // The portable agent protocol places a 128,000-character limit on each tool result.
  if(result&&typeof result==='object'&&!Array.isArray(result)){
    if(typeof result.html==='string'&&result.html.length>30000){result.html=result.html.slice(0,30000);result.htmlTruncated=true;}
    if(Array.isArray(result.elements)){while(JSON.stringify(result).length>110000&&result.elements.length){result.elements.pop();result.elementsTruncated=true;}}
  }
  if(JSON.stringify(result??null).length>120000)throw Error('Browser result is too large; request a smaller page section or JSON value.');
  return result??null;
}
async function connect(){
  if(running)return;running=true;
  try{
    const {token}=await chrome.runtime.sendNativeMessage('com.mocu.server_bridge',{action:'token'});
    if(typeof token!=='string'||!token)throw Error('Browser identity unavailable');
    const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
    let connected=false;
    while(true){
      const response=await fetch(base+'/poll',{headers,cache:'no-store',signal:AbortSignal.timeout(18000)});
      if(!response.ok)throw Error('Bridge unavailable');
      if(!connected){connected=true;await publishStatus('connected','Connected to the managed Mocu server desktop.');}
      const message=await response.json();
      if(!message)continue;
      let result;
      try{result={id:message.id,ok:true,result:await execute(message.action)};}catch(error){result={id:message.id,ok:false,error:String(error.message??error)};}
      await fetch(base+'/result',{method:'POST',headers,body:JSON.stringify(result),signal:AbortSignal.timeout(5000)});
    }
  }catch{await publishStatus('disconnected','Reconnecting to the managed Mocu server desktop.');setTimeout(()=>void connect(),2000);}finally{running=false;}
}
chrome.runtime.onMessage.addListener((message,_sender,sendResponse)=>{
  if(message?.type==='getBridgeStatus'){void chrome.storage.local.get(['bridgeStatus','bridgeMessage']).then(sendResponse);return true;}
  if(message?.type==='reconnect'){void connect();sendResponse({ok:true});return true;}
  return false;
});
chrome.runtime.onStartup.addListener(()=>void connect());
chrome.runtime.onInstalled.addListener(()=>void connect());
chrome.alarms.onAlarm.addListener(()=>void connect());
void chrome.alarms.create('mocu-reconnect',{periodInMinutes:0.5});
void connect();
