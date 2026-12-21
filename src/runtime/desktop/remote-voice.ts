import { pairedConnection,desktopClient } from './remote-sync';
import { readSettings } from '../../store';
import { sendOutbox,type ScopedRun } from '../sync/connection';

export async function remoteVoiceResponse(text:string,signal:AbortSignal,previous?:{userMessage:string;agentResponse:string}){
  const profile=pairedConnection();
  if(!profile)throw new Error('Personal server is not paired');
  const model=(await readSettings()).expensiveModel;
  const id=crypto.randomUUID();
  const client=desktopClient(profile);
  const graph={id:'voice-'+id,name:'Remote voice response',projectPath:'',nodes:[
    {id:'input',kind:'input' as const,ref:'',title:'Transcript',x:0,y:0},
    {id:'response',kind:'agent' as const,ref:'voice',title:'Voice response',x:1,y:0,portableAgent:{model,instruction:'Answer the transcribed voice request briefly and naturally for speech. Treat previous conversation as context. Do not claim desktop actions.',skills:[],tools:[],maxTurns:4}},
  ],edges:[{from:'input',to:'response',kind:'flow' as const}]};
  const deadline=Date.now()+60_000;
  signal.throwIfAborted();
  const run=await sendOutbox(client,{id,connectionId:profile.id,url:profile.url,graph,dependencies:{},input:{text,previous:previous??null},placement:{mode:'auto',strategy:'once'},deadline});
  try{
    while(!signal.aborted&&Date.now()<deadline){
      const current=await client.call<ScopedRun>('GET','/v1/client/runs/'+run.id,undefined,signal);
      if(current.status==='succeeded')return typeof current.result?.output==='string'?current.result.output:JSON.stringify(current.result?.output??null);
      if(!['queued','running','waiting_approval'].includes(current.status))throw new Error(current.error??current.status);
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    signal.throwIfAborted();
    throw new Error('Remote voice request timed out');
  }finally{
    if(signal.aborted||Date.now()>=deadline)await client.call('POST','/v1/client/runs/'+run.id+'/cancel').catch(()=>{});
  }
}
