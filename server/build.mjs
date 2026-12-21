import {build} from 'esbuild';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';

const root=resolve('install-resources/extensions-default');
const catalog={};
for(const name of readdirSync(root)){
  const dir=resolve(root,name);
  if(!existsSync(resolve(dir,'manifest.json')))continue;
  const manifest=JSON.parse(readFileSync(resolve(dir,'manifest.json'),'utf8'));
  const permissions=manifest.permissions??[];
  if(manifest.id==='com.mocu.browser-bridge')continue; // The managed graphical worker supplies these commands directly.
  if(manifest.runtime!=='node'||!manifest.commands?.length||permissions.some(p=>!['agents.invoke','network','filesystem'].includes(p)))continue;
  const alias=Object.fromEntries(['extension-sdk','extension-contracts'].map(pkg=>['@mocu/'+pkg,resolve(dir,'vendor',pkg,'dist/index.js')]));
  try{
    const result=await build({entryPoints:[resolve(dir,manifest.entry)],alias,platform:'node',target:'node22',bundle:true,format:'esm',write:false,logLevel:'silent',minify:true,metafile:true});
    const imports=Object.values(result.metafile.outputs).flatMap(out=>out.imports);
    if(imports.some(i=>!i.path.startsWith('node:')||['node:child_process','node:worker_threads','node:cluster'].includes(i.path)))continue;
    catalog[manifest.id]={code:result.outputFiles[0].text,agents:permissions.includes('agents.invoke'),commands:manifest.commands.map(c=>c.id)};
  }catch(error){
    if(!error.errors?.every(e=>e.text.startsWith('Could not resolve')))throw error;
    console.warn('Requires separate host dependencies:',manifest.id);
  }
}
console.log('Bundled Node extensions:',Object.keys(catalog).join(', '));
await build({entryPoints:['cli/mocu.ts'],bundle:true,platform:'node',format:'esm',target:'node22',outfile:'server/dist/mocu.mjs',define:{MOCU_NODE_CATALOG:JSON.stringify(catalog)}});
