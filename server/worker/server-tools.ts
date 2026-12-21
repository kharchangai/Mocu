import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { readFileSync, statfsSync, statSync } from 'node:fs';
import { arch, cpus, freemem, hostname, platform, release, totalmem, uptime } from 'node:os';
import { z } from 'zod';
import type { ToolHost } from '../../src/runtime/core/portable-execution-types';
import { serverInfoTool, serverTerminalTool } from '../../src/runtime/contracts/server-tools';
import { toolCapability } from './model';

const socketPath = '/run/mocu-terminal.sock';
const commandSchema = z.object({command:z.string().min(1).max(8000)}).strict();
const maxOutput = 8 * 1024;
const resultSchema = z.object({stdout:z.string(),stderr:z.string(),exitCode:z.number().int().nullable(),timedOut:z.boolean(),truncated:z.boolean(),signal:z.string().nullable()}).strict();

export function inspectServer() {
  let osRelease = '';
  try { osRelease = readFileSync('/etc/os-release','utf8').slice(0,4096); } catch { /* non-Linux hosts */ }
  const disk = statfsSync(process.cwd());
  return { hostname:hostname(), platform:platform(), architecture:arch(), kernel:release(), osRelease,
    cpu:{count:cpus().length,model:cpus()[0]?.model}, memory:{totalBytes:totalmem(),freeBytes:freemem()},
    uptimeSeconds:uptime(), disk:{totalBytes:disk.blocks*disk.bsize,availableBytes:disk.bavail*disk.bsize} };
}

// Runs inside the dedicated terminal service account, never inside the worker.
export async function executeTerminal(input: unknown, signal: AbortSignal, shell = {executable:'/bin/sh',args:['-c']}) {
  const {command} = commandSchema.parse(input);
  signal.throwIfAborted();
  return new Promise<z.infer<typeof resultSchema>>((resolve,reject) => {
    const child = spawn(shell.executable,[...shell.args,command],{cwd:process.cwd(),env:{PATH:process.env.PATH??'/usr/bin:/bin',HOME:process.cwd(),LANG:'C.UTF-8'},stdio:['ignore','pipe','pipe'],detached:process.platform!=='win32'});
    let stdout=Buffer.alloc(0),stderr=Buffer.alloc(0),timedOut=false,truncated=false;
    function kill(){
      try { if(process.platform!=='win32'&&child.pid)process.kill(-child.pid,'SIGKILL');else child.kill('SIGKILL'); } catch { /* already stopped */ }
    }
    const timeout=setTimeout(()=>{timedOut=true;kill();},30_000);
    const abort=()=>kill();
    signal.addEventListener('abort',abort,{once:true});
    const cleanup=()=>{clearTimeout(timeout);signal.removeEventListener('abort',abort);};
    const append=(current:Buffer,chunk:Buffer)=>{
      if(current.length+chunk.length>maxOutput)truncated=true;
      return Buffer.concat([current,chunk.subarray(0,Math.max(0,maxOutput-current.length))]);
    };
    child.stdout.on('data',(chunk:Buffer)=>{stdout=append(stdout,chunk);});
    child.stderr.on('data',(chunk:Buffer)=>{stderr=append(stderr,chunk);});
    child.once('error',error=>{cleanup();reject(error);});
    child.once('close',(code,exitSignal)=>{
      cleanup();
      if(signal.aborted){reject(new Error('Terminal command cancelled'));return;}
      resolve({stdout:stdout.toString('utf8'),stderr:stderr.toString('utf8'),exitCode:code,timedOut,truncated,signal:exitSignal});
    });
    if(signal.aborted)abort();
  });
}

// systemd accepts a private Unix socket connection and starts one isolated process per call.
export async function serveTerminal(signal: AbortSignal) {
  // Read one newline-delimited request; the peer keeps its socket open for the result.
  const request = await new Promise<string>((resolve,reject)=>{
    let input='';
    const stream=process.stdin;
    function cleanup(){stream.removeListener('data',onData);stream.removeListener('end',onEnd);stream.removeListener('error',onError);stream.pause();}
    function onError(error:Error){cleanup();reject(error);}
    function onEnd(){onError(new Error('Incomplete terminal request'));}
    function onData(chunk:string){
      input+=chunk;
      if(Buffer.byteLength(input)>64*1024){onError(new Error('Terminal request exceeds limit'));return;}
      const end=input.indexOf('\n');
      if(end>=0){cleanup();resolve(input.slice(0,end));}
    }
    stream.setEncoding('utf8');stream.on('data',onData);stream.once('end',onEnd);stream.once('error',onError);
  });
  const disconnected=new AbortController();
  const abort=()=>disconnected.abort();
  const stream=process.stdin;
  stream.once('end',abort);stream.once('close',abort);stream.once('error',abort);
  stream.resume();
  if(stream.readableEnded||stream.destroyed)abort();
  try{
    const result=await executeTerminal(JSON.parse(request),AbortSignal.any([signal,disconnected.signal]));
    await new Promise<void>((resolve,reject)=>process.stdout.write(JSON.stringify(result)+'\n',error=>error?reject(error):resolve()));
  }finally{
    stream.removeListener('end',abort);stream.removeListener('close',abort);stream.removeListener('error',abort);stream.pause();
  }
}

export function callTerminal(input:unknown,signal:AbortSignal,path=socketPath) {
  const request=commandSchema.parse(input);
  signal.throwIfAborted();
  return new Promise<z.infer<typeof resultSchema>>((resolve,reject)=>{
    const socket=createConnection(path);
    let response='',settled=false;
    const finish=(error?:Error,value?:z.infer<typeof resultSchema>)=>{
      if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',abort);socket.destroy();
      if(error)reject(error);else resolve(value!);
    };
    const abort=()=>finish(new Error('Terminal request cancelled'));
    const timer=setTimeout(()=>finish(new Error('Terminal service timed out')),40_000);
    signal.addEventListener('abort',abort,{once:true});
    socket.setEncoding('utf8');
    socket.once('connect',()=>socket.write(JSON.stringify(request)+'\n'));
    socket.on('data',chunk=>{
      response+=chunk;
      if(Buffer.byteLength(response)>128*1024){finish(new Error('Terminal response exceeds limit'));return;}
      if(response.includes('\n')){try{finish(undefined,resultSchema.parse(JSON.parse(response)));}catch{finish(new Error('Invalid terminal response'));}}
    });
    socket.once('error',()=>finish(new Error('Terminal service unavailable')));
    socket.once('end',()=>{try{finish(undefined,resultSchema.parse(JSON.parse(response)));}catch{finish(new Error('Invalid terminal response'));}});
    socket.once('close',()=>finish(new Error('Terminal connection closed')));
    if(signal.aborted)abort();
  });
}

export function withServerTools(base:ToolHost,path=socketPath):ToolHost {
  const infoCapability=toolCapability('tool',serverInfoTool.ref,serverInfoTool.command);
  const terminalCapability=toolCapability('tool',serverTerminalTool.ref,serverTerminalTool.command);
  const enabled=()=>{try{return process.platform==='linux'&&statSync(path).isSocket();}catch{return false;}};
  return {
    get capabilities(){return [...new Set([...base.capabilities,infoCapability,...(enabled()?[terminalCapability]:[])])];},
    async invoke(kind,ref,command,input,signal,nodePath){
      const capability=toolCapability(kind,ref,command);
      if(capability===infoCapability){signal.throwIfAborted();return inspectServer();}
      if(capability===terminalCapability&&enabled())return callTerminal(input,signal,path);
      return base.invoke(kind,ref,command,input,signal,nodePath);
    },
  };
}
