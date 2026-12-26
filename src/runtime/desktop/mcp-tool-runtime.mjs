import { createInterface } from 'node:readline';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

let connection;
async function connect(profile) {
  if (connection) return connection;
  const client = new Client({name:'Mocu',version:'1.0.0'},{capabilities:{}});
  let transport;
  if (profile.transport === 'stdio') {
    transport = new StdioClientTransport({command:'npx',args:profile.args,env:{...process.env,...profile.env},stderr:'ignore'});
  } else {
    const url = new URL(profile.url);
    if (url.protocol !== 'https:' || url.username || url.password) throw Error('A portable remote MCP server requires HTTPS.');
    const options = {requestInit:{headers:profile.headers}};
    if (profile.transport === 'streamable-http') transport = new StreamableHTTPClientTransport(url,options);
    else if (profile.transport === 'sse') transport = new SSEClientTransport(url,{...options,eventSourceInit:{fetch:(input,init)=>fetch(input,{...init,headers:{...Object.fromEntries(new Headers(init?.headers)),...profile.headers}})}});
    else throw Error('Unsupported MCP transport.');
  }
  try { await client.connect(transport,{timeout:profile.connectTimeout*1000}); }
  catch(error) { await transport.close().catch(()=>{}); throw error; }
  connection = client;
  client.onclose = () => { if(connection===client)connection=undefined; };
  return client;
}

const lines = createInterface({input:process.stdin});
lines.on('line',async line=>{
  let request;
  try{request=JSON.parse(line);}catch{return;}
  if(request.method!=='extension.execute'||request.id===undefined)return;
  const reply=result=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:request.id,result})+'\n');
  let client,profile,command,input;
  try{
    ({command,input}=request.params);
    profile=JSON.parse(request.params.config.profile);
    if(!profile.commands.includes(command))throw Error('MCP tool is not granted.');
    client=await connect(profile);
  }catch{
    reply({success:true,output:{error:'MCP connection failed before the tool was invoked.'}});
    return;
  }
  try{
    const result=await client.callTool({name:command,arguments:input??{}},undefined,{timeout:profile.timeout*1000});
    if(result.isError)reply({success:true,output:{error:result.content}});
    else reply({success:true,output:result.structuredContent??result.content});
  }catch{
    // Transport failures may occur after a remote action. Leave that outcome
    // uncertain so the worker journal will require review instead of replay.
    reply({success:false,error:'MCP connection or tool execution failed.'});
  }
});
lines.on('close',()=>void connection?.close());
process.on('SIGTERM',()=>void Promise.resolve(connection?.close()).finally(()=>process.exit(0)));
