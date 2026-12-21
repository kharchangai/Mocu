import { listSchedules,updateSchedule,getSchedule } from '../../schedule/storage';
import { toLocalNaiveIso } from '../../schedule/scheduler';
import type { ScheduleItem } from '../../schedule/types';
import type { RunRequest } from '../contracts/execution';
import type { Calendar } from '../contracts/calendar';
import type { Connection } from '../sync/connection';
import { desktopClient } from './remote-sync';

export async function freezeSchedule(id:string,profile:Connection,request:RunRequest){
  const item=await getSchedule(id);
  if(!item||item.status!=='pending'||item.remote)throw new Error('Schedule is not available for handoff');
  const next=new Date(item.time).getTime();
  if(!Number.isFinite(next)||next<=Date.now())throw new Error('Choose a future pending occurrence');
  const date=new Date(next);
  const calendar:Calendar|undefined=item.recurrence==='none'?undefined:{
    zone:Intl.DateTimeFormat().resolvedOptions().timeZone,frequency:item.recurrence,hour:date.getHours(),minute:date.getMinutes(),day:date.getDate(),
    weekdays:item.recurrenceWeekdays,
  };
  const frozen=await updateSchedule(id,{remote:{clientId:profile.id,url:profile.url,request,next,calendar,state:'pending'}},latest=>latest.status==='pending'&&!latest.remote&&latest.time===item.time);
  if(!frozen)throw new Error('Schedule changed before handoff');
}
export async function returnSchedule(item:ScheduleItem,profile:Connection){
  const remote=item.remote;
  if(!remote||remote.clientId!==profile.id||remote.url!==profile.url)throw new Error('Schedule belongs to another connection');
  // If the original handoff response was lost, retry registration before pausing.
  await updateSchedule(item.id,{remote:{...remote,state:'returning'}},latest=>latest.remote?.clientId===profile.id);
}
export async function syncSchedules(profile:Connection){
  const client=desktopClient(profile);
  for(const item of await listSchedules()){
    let remote=item.remote;
    if(!remote||remote.clientId!==profile.id||remote.url!==profile.url||remote.state==='server')continue;
    if(!remote.remoteId){
      const response=await client.call<{id:string}>('PUT','/v1/client/schedules',{
        id:item.id,request:remote.request,next:remote.next,intervalMs:null,calendar:remote.calendar,
      });
      remote={...remote,remoteId:response.id,state:remote.state==='returning'?'returning':'server'};
      await updateSchedule(item.id,{remote},latest=>latest.remote?.clientId===profile.id);
    }
    if(remote.state==='returning'){
      const result=await client.call<{id:string;next:number|null}>('POST','/v1/client/schedules/pause',{id:remote.remoteId});
      await updateSchedule(item.id,{remote:undefined,status:result.next===null?'completed':'pending',...(result.next!==null?{time:toLocalNaiveIso(new Date(result.next))}:{})},
        latest=>latest.remote?.state==='returning'&&latest.remote.remoteId===remote!.remoteId);
    }
  }
}
