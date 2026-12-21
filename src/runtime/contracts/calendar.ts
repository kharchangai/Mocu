import { z } from 'zod';

export const calendarSchema=z.object({
  zone:z.string().refine(zone=>{try{new Intl.DateTimeFormat('en-US',{timeZone:zone});return true;}catch{return false;}}),
  frequency:z.enum(['daily','weekly','monthly']),hour:z.number().int().min(0).max(23),minute:z.number().int().min(0).max(59),
  weekdays:z.array(z.number().int().min(0).max(6)).max(7).optional(),day:z.number().int().min(1).max(31).optional(),
}).strict();
export type Calendar=z.infer<typeof calendarSchema>;
function localParts(time:number,zone:string){
  const values=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(time)).filter(part=>part.type!=='literal').map(part=>[part.type,Number(part.value)]));
  return values;
}
function wallMillis(time:number,zone:string){
  const {year,month,day,hour,minute}=localParts(time,zone);
  return Date.UTC(year,month-1,day,hour,minute);
}
/** Resolve an IANA wall-clock value. Use the earlier instant for repeated times and shift forward across a DST gap. */
export function resolveWall(wall:number,zone:string){
  const offsets=new Set<number>();
  for(let delta=-36;delta<=36;delta+=3){
    const sample=wall+delta*3600000;
    offsets.add(wallMillis(sample,zone)-sample);
  }
  const candidates=[...offsets].map(offset=>wall-offset);
  const exact=candidates.filter(candidate=>wallMillis(candidate,zone)===wall).sort((a,b)=>a-b);
  if(exact.length)return exact[0];
  const later=candidates.map(candidate=>({candidate,difference:wallMillis(candidate,zone)-wall})).filter(item=>item.difference>0).sort((a,b)=>a.difference-b.difference||a.candidate-b.candidate);
  if(!later.length)throw new Error('Cannot resolve calendar time');
  return later[0].candidate;
}
export function nextCalendar(time:number,calendar:Calendar){
  const local=localParts(time,calendar.zone);
  const cursor=new Date(Date.UTC(local.year,local.month-1,local.day,calendar.hour,calendar.minute));
  if(calendar.frequency==='monthly'){
    const day=calendar.day??cursor.getUTCDate();
    cursor.setUTCDate(1);cursor.setUTCMonth(cursor.getUTCMonth()+1);
    const last=new Date(Date.UTC(cursor.getUTCFullYear(),cursor.getUTCMonth()+1,0)).getUTCDate();
    cursor.setUTCDate(Math.min(day,last));
  }else if(calendar.frequency==='weekly'&&!calendar.weekdays?.length)cursor.setUTCDate(cursor.getUTCDate()+7);
  else{
    cursor.setUTCDate(cursor.getUTCDate()+1);
    if(calendar.frequency==='weekly')while(!calendar.weekdays!.includes(cursor.getUTCDay()))cursor.setUTCDate(cursor.getUTCDate()+1);
  }
  return resolveWall(cursor.getTime(),calendar.zone);
}
