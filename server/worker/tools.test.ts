import { afterEach, describe,it,expect,vi } from 'vitest';
import { mkdtempSync,writeFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { configuredTools } from './tools';

afterEach(()=>vi.unstubAllEnvs());
describe('approved process, extension and MCP hosts',()=>{
  it('runs real approved commands without arbitrary tool access',async()=>{
    const dir=mkdtempSync(join(tmpdir(),'mocu-host-'));
    try{
      const extension=join(dir,'extension.cjs');
      writeFileSync(extension,"require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const r=JSON.parse(line);console.log(JSON.stringify({jsonrpc:'2.0',id:r.id,result:{success:true,output:r.params.input}}));});");
      const profile=join(dir,'profile.json');
      writeFileSync(profile,JSON.stringify({tools:[
        {kind:'extension',ref:'fixture',command:'echo',driver:'extension',process:{executable:process.execPath,args:[extension]}},
        {kind:'tool',ref:'terminal_executor',command:'echo',driver:'process',process:{executable:process.execPath,args:['-e','process.stdin.pipe(process.stdout)']}},
        {kind:'mcp',ref:'fixture-mcp',command:'echo',driver:'mcp',transport:'stdio',process:{executable:process.execPath,args:[resolve('src/mcp/testing/fixture-server.mjs')]}},
      ]}));
      vi.stubEnv('MOCU_HOST_PROFILE',profile);
      const host=await configuredTools(),signal=new AbortController().signal;
      expect(await host.invoke('extension','fixture','echo',{x:2},signal)).toEqual({x:2});
      expect(await host.invoke('tool','terminal_executor','echo',{x:3},signal)).toEqual({x:3});
      expect(await host.invoke('mcp','fixture-mcp','echo',{text:'fixture'},signal)).toMatchObject({content:[{type:'text',text:'echo: fixture'}]});
      await expect(host.invoke('tool','terminal_executor','shell',{},signal)).rejects.toThrow('not approved');
    }finally{rmSync(dir,{recursive:true,force:true});}
  },20000);
});
