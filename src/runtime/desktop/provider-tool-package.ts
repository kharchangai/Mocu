import { readSettings } from '../../store';
import { encodeBase64 } from '../sync/project';
import { extensionPackageSchema } from '../contracts/extension-package';
import {portableToolSchema,providerToolsExtensionId,uploadedModelCommand,type PortableTool} from '../contracts/portable';
import {serverVisionTool} from '../contracts/gui';
import runtime from './provider-tool-runtime.mjs?raw';

export const providerToolPackageId=providerToolsExtensionId;
export const uploadedModelPackageId='com.mocu.runtime.model';
const schemas={
  perplexity_search:{description:'Search the live web using the configured Perplexity provider. Return current information and sources.',properties:{query:{type:'string'}},required:['query']},
  summarize_text:{description:'Summarize supplied text using the configured Summarize LLM.',properties:{text:{type:'string'},instructions:{type:'string'}},required:['text']},
  extract_entities:{description:'Extract named entities using the configured Extract LLM.',properties:{text:{type:'string'},entities:{type:'object',additionalProperties:{type:'string'}},threshold:{type:'number',minimum:0,maximum:1},top_n:{type:'integer',minimum:1}},required:['text','entities']},
  extract_typed_fields:{description:'Extract typed fields using the configured Extractions API, including confidence and null probability.',properties:{state:{anyOf:[{type:'string'},{type:'object'},{type:'array'}]},fields:{type:'object',additionalProperties:{type:'object',properties:{type:{enum:['text','number','date','datetime','time','duration','list','estimate','forecast']}},required:['type'],additionalProperties:true}},reference_date:{type:'string'}},required:['state','fields']},
  desktop_vision_action:{description:serverVisionTool.description,properties:{userRequest:{type:'string'}},required:['userRequest']},
} as const;
type ProviderTool=keyof typeof schemas;
export function isProviderTool(ref:string,command:string):ref is ProviderTool{
  return ref===command&&Object.prototype.hasOwnProperty.call(schemas,ref);
}
export function providerToolDefinition(ref:ProviderTool,name:string):PortableTool{
  const {description,properties,required}=schemas[ref];
  return portableToolSchema.parse({name,kind:'tool',ref,command:ref,description,inputSchema:{type:'object',properties,required:[...required],additionalProperties:false}});
}

export async function makeProviderToolPackage(commands:readonly string[]){
  const settings=await readSettings();
  const chat=(base:string)=>base.trim().replace(/\/+$/,'')+'/chat/completions';
  const profiles={
    perplexity_search:{model:settings.perplexityModel||'sonar',endpoint:chat(settings.perplexityBaseUrl||settings.mediumBaseUrl),key:settings.perplexityApiKey||settings.apiKey},
    summarize_text:{model:settings.summarizeModel,endpoint:chat(settings.gatewayBaseUrl),key:settings.apiKey},
    extract_entities:{model:settings.extractModel,endpoint:chat(settings.gatewayBaseUrl),key:settings.apiKey},
    extract_typed_fields:{model:settings.clairicModel,endpoint:settings.extractionEndpointUrl,key:settings.apiKey},
  };
  const config:Record<string,string>={};
  for(const command of [...commands].sort()){
    if(!isProviderTool(command,command))throw Error('Unknown provider tool: '+command);
    if(command==='desktop_vision_action'){
      const name=settings.visionModel||settings.mediumModel,base=settings.visionBaseUrl||settings.mediumBaseUrl,key=settings.visionApiKey||settings.apiKey;
      let endpoint:URL|undefined;
      try{endpoint=new URL(base);}catch{/* missing vision provider */}
      if(!name?.trim()||!key?.trim()||endpoint?.protocol!=='https:'||endpoint.username||endpoint.password)throw Error('Configure an HTTPS vision model and API key in Models before using screen vision on the VPS.');
      config[command]=JSON.stringify({name,base,key});
      continue;
    }
    const profile=profiles[command];
    let endpoint:URL|undefined;
    try{endpoint=new URL(profile.endpoint);}catch{/* missing provider setting */}
    if(!profile.model?.trim()||!profile.key?.trim()||endpoint?.protocol!=='https:'||endpoint.username||endpoint.password)throw Error('Configure the HTTPS model and API key for '+command+' in Models before running it on the server.');
    config[command]=JSON.stringify(profile);
  }
  return extensionPackageSchema.parse({id:providerToolPackageId,runtime:'node',entry:'provider-tools.mjs',commands:Object.keys(config),agentsAccess:false,permissions:[],config,agents:[],files:[{path:'provider-tools.mjs',content:encodeBase64(new TextEncoder().encode(runtime))}]});
}

export async function makeModelPackage(name:string){
  const settings=await readSettings();
  const base=settings.mediumBaseUrl||settings.cheapBaseUrl||settings.expensiveBaseUrl;
  let endpoint:URL|undefined;
  try{endpoint=new URL(base.trim().replace(/\/+$/,'')+'/chat/completions');}catch{/* missing gateway */}
  if(!name.trim()||!settings.apiKey?.trim()||endpoint?.protocol!=='https:'||endpoint.username||endpoint.password)throw Error('Configure an HTTPS API gateway and API key for model '+name+' in Models.');
  const config={[uploadedModelCommand]:JSON.stringify({model:name,endpoint:endpoint.href,key:settings.apiKey})};
  return extensionPackageSchema.parse({id:uploadedModelPackageId,runtime:'node',entry:'model-gateway.mjs',commands:[uploadedModelCommand],agentsAccess:false,permissions:[],config,agents:[],files:[{path:'model-gateway.mjs',content:encodeBase64(new TextEncoder().encode(runtime))}]});
}
