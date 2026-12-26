import {getStoredMcpConfig,getStoredMcpSecrets} from '../../mcp/storage';
import {buildRemoteHeaders} from '../../mcp/connection';
import {extensionPackageSchema} from '../contracts/extension-package';
import {encodeBase64} from '../sync/project';
import runtime from './mcp-tool-runtime.mjs?raw';

export const mcpPackageKey=(ref:string)=>'mcp:'+ref;

export async function makeMcpToolPackage(ref:string,commands:readonly string[]){
  const config=await getStoredMcpConfig(ref);
  if(!config?.enabled)throw Error('Enable the selected MCP server '+ref+' before running its tools on the VPS.');
  const secrets=await getStoredMcpSecrets(ref);
  const selected=[...commands].sort();
  const timing={connectTimeout:Math.min(config.connectTimeoutSeconds??30,40),timeout:Math.min(config.timeoutSeconds??60,70)};
  let profile:Record<string,unknown>;
  if(config.transport==='stdio'){
    const executable=config.command?.replace(/\\/g,'/').split('/').pop()?.toLowerCase();
    const args=config.args??[];
    if(!['npx','npx.cmd','npx.exe'].includes(executable??'')||config.cwd||args.some(arg=>/^[A-Za-z]:[\\/]|^\.{1,2}[\\/]|^file:|^\//i.test(arg)))throw Error('MCP server '+config.name+' requires a local process or file. Use a portable npm MCP package or deploy the service with an HTTPS endpoint.');
    profile={transport:'stdio',args:args.includes('-y')||args.includes('--yes')?args:['-y',...args],env:secrets.env??{},commands:selected,...timing};
  }else{
    let url:URL|undefined;
    try{url=new URL(config.url??'');}catch{/* missing endpoint */}
    if(url?.protocol!=='https:'||url.username||url.password)throw Error('Configure an HTTPS endpoint reachable from the VPS for MCP server '+config.name+'.');
    profile={transport:config.transport,url:url.href,headers:buildRemoteHeaders(config,secrets),commands:selected,...timing};
  }
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(ref))),byte=>byte.toString(16).padStart(2,'0')).join('');
  const files=[{path:'mcp-tool.mjs',source:runtime},{path:'package.json',source:JSON.stringify({name:'mocu-portable-mcp-tool',private:true,type:'module',dependencies:{'@modelcontextprotocol/sdk':'1.30.0'}})}];
  return extensionPackageSchema.parse({id:'com.mocu.runtime.mcp.'+hash,runtime:'node',entry:'mcp-tool.mjs',commands:selected,agentsAccess:false,permissions:config.transport==='stdio'?['shell']:[],config:{profile:JSON.stringify(profile)},agents:[],files:files.map(file=>({path:file.path,content:encodeBase64(new TextEncoder().encode(file.source))}))});
}
