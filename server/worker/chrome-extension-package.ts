import {createHash,createPrivateKey,createPublicKey,generateKeyPairSync,sign,type KeyObject} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import type {Readable,Writable} from 'node:stream';
import JSZip from 'jszip';

const files=['manifest.json','service-worker.js','browser-actions.js','popup.html','popup.js'];
const nativeHost='com.mocu.server_bridge';
const tokenPath='/var/lib/mocu-gui/extension/token';
const idPath='/opt/mocu/gui-extension-id';

function uint32(value:number){const bytes=Buffer.alloc(4);bytes.writeUInt32LE(value);return bytes;}
function variable(value:number){const bytes=[];while(value>=128){bytes.push((value&127)|128);value>>>=7;}bytes.push(value);return Buffer.from(bytes);}
// CRX3 uses length-delimited protobuf fields. The signature covers the signed ID and ZIP archive.
function field(number:number,value:Buffer){return Buffer.concat([variable(number*8+2),variable(value.length),value]);}
export function extensionIdentity(key:KeyObject){
  const publicKey=createPublicKey(key).export({format:'der',type:'spki'});
  const crxId=createHash('sha256').update(publicKey).digest().subarray(0,16);
  const id=crxId.toString('hex').replace(/./g,digit=>String.fromCharCode(97+parseInt(digit,16)));
  return {publicKey,crxId,id};
}
export function signedCrx(archive:Buffer,key:KeyObject){
  const {publicKey,crxId}=extensionIdentity(key);
  const data=field(1,crxId);
  const signature=sign('sha256',Buffer.concat([Buffer.from('CRX3 SignedData\0'),uint32(data.length),data,archive]),key);
  const proof=Buffer.concat([field(1,publicKey),field(2,signature)]);
  const header=Buffer.concat([field(2,proof),field(10000,data)]);
  return Buffer.concat([Buffer.from('Cr24'),uint32(3),uint32(header.length),header,archive]);
}

type Metadata={id:string;hash:string;revision:number;version:string};
export async function packManagedBrowser(source:string,keyFile:string,previousFile:string,outputDirectory:string){
  if(!existsSync(keyFile))writeFileSync(keyFile,generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600,flag:'wx'});
  const key=createPrivateKey(readFileSync(keyFile));
  const {id,publicKey}=extensionIdentity(key);
  const entries=files.map(name=>({name,bytes:readFileSync(join(source,name))}));
  const hash=createHash('sha256');for(const entry of entries)hash.update(entry.name).update(uint32(entry.bytes.length)).update(entry.bytes);
  const digest=hash.digest('hex');
  const prior:Metadata|undefined=existsSync(previousFile)?JSON.parse(readFileSync(previousFile,'utf8')):undefined;
  if(prior&&(prior.id!==id||!Number.isInteger(prior.revision)||prior.revision<1))throw Error('Invalid managed extension identity or previous version');
  const revision=prior?prior.revision+(prior.hash===digest?0:1):1;
  if(revision>65535*65535)throw Error('Managed extension version limit exceeded');
  const version=`1.${Math.floor(revision/65536)}.${revision%65536}`;
  const zip=new JSZip();
  for(const entry of entries){
    if(entry.name==='manifest.json'){
      const manifest=JSON.parse(entry.bytes.toString('utf8'));
      zip.file(entry.name,JSON.stringify({...manifest,key:publicKey.toString('base64'),version}));
    }else zip.file(entry.name,entry.bytes);
  }
  const archive=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
  const meta:Metadata={id,hash:digest,revision,version};
  writeFileSync(join(outputDirectory,'browser-extension.crx'),signedCrx(archive,key),{mode:0o644});
  writeFileSync(join(outputDirectory,'browser-extension.json'),JSON.stringify(meta),{mode:0o600});
  writeFileSync(join(outputDirectory,'browser-external.json'),JSON.stringify({external_crx:'/opt/mocu/browser-extension.crx',external_version:version}),{mode:0o644});
  writeFileSync(join(outputDirectory,'browser-native.json'),JSON.stringify({name:nativeHost,description:'Mocu server browser authentication',path:'/opt/mocu/gui-native-host',type:'stdio',allowed_origins:[`chrome-extension://${id}/`]}),{mode:0o644});
  return {id,version};
}

// Native messaging is registered only for the GUI service's Chrome profile. The package never contains the token.
export async function sendBrowserToken(origin:string,options:{idFile?:string;tokenFile?:string;input?:Readable;output?:Writable}={}){
  const id=readFileSync(options.idFile??idPath,'utf8').trim();
  if(origin!==`chrome-extension://${id}/`&&origin!==`chrome-extension://${id}`)throw Error('Invalid browser extension origin');
  let input=Buffer.alloc(0);
  for await(const chunk of options.input??process.stdin){
    input=Buffer.concat([input,chunk]);
    if(input.length>4096)throw Error('Invalid native browser request');
    if(input.length<4)continue;
    const length=input.readUInt32LE(0);
    if(length>4092)throw Error('Invalid native browser request');
    if(input.length<4+length)continue;
    const request=JSON.parse(input.subarray(4,4+length).toString('utf8'));
    if(request?.action!=='token')throw Error('Invalid native browser request');
    const token=readFileSync(options.tokenFile??tokenPath,'utf8').trim();
    if(!/^[a-f0-9]{64}$/.test(token))throw Error('Browser token unavailable');
    const response=Buffer.from(JSON.stringify({token}));
    await new Promise<void>((resolve,reject)=>(options.output??process.stdout).write(Buffer.concat([uint32(response.length),response]),error=>error?reject(error):resolve()));
    return;
  }
  throw Error('Incomplete native browser request');
}
