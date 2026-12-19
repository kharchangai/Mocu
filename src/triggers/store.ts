import type Database from '@tauri-apps/plugin-sql';
import { type Rule, type Signal, type RecordRow, validate } from './types';

let pool:Promise<Database>|undefined;
async function open() {
  const {default:SQLite}=await import('@tauri-apps/plugin-sql');
  const db=await SQLite.load('sqlite:mocu-triggers.db');
  for(const sql of [
    'CREATE TABLE IF NOT EXISTS rules(id TEXT PRIMARY KEY, body TEXT NOT NULL)',
    "CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY, time INTEGER, body TEXT NOT NULL, state TEXT DEFAULT 'pending')",
    'CREATE INDEX IF NOT EXISTS by_state ON events(state,time)',
    'CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,rid TEXT,time INTEGER,status TEXT,detail TEXT,event TEXT,task TEXT)',
    'CREATE INDEX IF NOT EXISTS by_rule ON runs(rid,time)',
    'CREATE TABLE IF NOT EXISTS settings(id TEXT PRIMARY KEY, body TEXT NOT NULL)'
  ]) await db.execute(sql);
  return db;
}
export function db(){ return pool??=open().catch(e=>{pool=undefined;throw e}); }
export async function setting<T>(id:string,fallback:T):Promise<T>{
  const row=(await (await db()).select<{body:string}[]>('SELECT body FROM settings WHERE id=?',[id]))[0];
  return row?JSON.parse(row.body):fallback;
}
export async function configure(id:string,value:unknown) {
  await (await db()).execute('INSERT OR REPLACE INTO settings VALUES(?,?)',[id,JSON.stringify(value)]);
}
export async function rules():Promise<Rule[]>{
  return (await (await db()).select<{body:string}[]>('SELECT body FROM rules ORDER BY rowid DESC')).map(r=>JSON.parse(r.body));
}
const listeners=new Set<()=>void>();
export const subscribe=(fn:()=>void)=>{listeners.add(fn);return ()=>{listeners.delete(fn)}};
export function changed(){listeners.forEach(f=>f())}
export async function save(r:Rule){
  validate(r);
  const record={...r,updated:Date.now()};
  await (await db()).execute('INSERT OR REPLACE INTO rules VALUES(?,?)',[r.id,JSON.stringify(record)]);
  changed();
  return record;
}
export async function removeRule(id:string) {
  await (await db()).execute('DELETE FROM rules WHERE id=?',[id]);
  changed();
}
export async function history(id?:string,limit=200):Promise<RecordRow[]>{
  return (await db()).select('SELECT * FROM runs '+(id?'WHERE rid=? ':'')+'ORDER BY time DESC LIMIT ?',id?[id,limit]:[limit]);
}
export async function log(rid:string,e:Signal,status:string,detail:string,id=crypto.randomUUID() as string,task=''){
  await (await db()).execute('INSERT OR REPLACE INTO runs VALUES(?,?,?,?,?,?,?)',
    [id,rid,Date.now(),status,detail.slice(0,32000),e.id,task]);
  changed();
  return id;
}
export async function recent(limit=100){
  const rows=await (await db()).select<{body:string}[]>('SELECT body FROM events ORDER BY time DESC LIMIT ?',[limit]);
  return rows.map(({body})=>JSON.parse(body) as Signal);
}
export async function enqueue(e:Signal){
  await (await db()).execute('INSERT OR IGNORE INTO events(id,time,body) VALUES(?,?,?)',[e.id,e.time,JSON.stringify(e)]);
}
