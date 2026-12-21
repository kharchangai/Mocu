import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect,it } from 'vitest';
import { callTerminal, executeTerminal, inspectServer } from './server-tools';

const shell=process.platform==='win32'?{executable:process.execPath,args:['-e']}:{executable:'/bin/sh',args:['-c']};
const firstCommand=process.platform==='win32'?"process.stdout.write('hello');process.stderr.write('problem');process.exitCode=7":'printf hello; printf problem >&2; exit 7';
const largeCommand=process.platform==='win32'?"process.stdout.write('abcdefghijklmnop'.repeat(1000))":"i=0; while [ $i -lt 1000 ]; do printf 'abcdefghijklmnop'; i=$((i+1)); done";
it('returns real host operating system and resource data',()=>{
  const info=inspectServer();
  expect(info.platform).toBe(process.platform);
  expect(info.cpu.count).toBeGreaterThan(0);
  expect(info.memory.totalBytes).toBeGreaterThan(0);
  expect(info.disk.totalBytes).toBeGreaterThan(0);
});
it('runs an actual process via the terminal protocol and returns failure output',async()=>{
  const path=process.platform==='win32'?'\\\\.\\pipe\\mocu-terminal-'+randomUUID():join(tmpdir(),'mocu-terminal-'+randomUUID()+'.sock');
  const server=createServer({allowHalfOpen:true},socket=>{
    let request='';
    socket.setEncoding('utf8');
    socket.on('error',()=>{});
    socket.on('data',chunk=>{
      request+=chunk;
      if(!request.includes('\n'))return;
      socket.pause();
      void executeTerminal(JSON.parse(request),new AbortController().signal,shell)
        .then(result=>socket.end(JSON.stringify(result)+'\n')).catch(()=>socket.destroy());
    });
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(path,resolve);});
  try{
    const result=await callTerminal({command:firstCommand},new AbortController().signal,path);
    expect(result).toMatchObject({stdout:'hello',stderr:'problem',exitCode:7,timedOut:false,truncated:false});
    const limited=await callTerminal({command:largeCommand},new AbortController().signal,path);
    expect(limited.truncated).toBe(true);
    expect(Buffer.byteLength(limited.stdout)).toBeLessThanOrEqual(8192);
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
},20000);
