import { z } from 'zod';
import { validateRelativePath } from '../sync/project';

const fileSchema=z.object({path:z.string(),encoding:z.enum(['utf8','base64']),content:z.string(),hash:z.string()}).strict();
export const fileChangeSchema=z.object({path:z.string(),baseHash:z.string().regex(/^[a-f0-9]{64}$/).nullable(),file:z.object({path:z.string(),encoding:z.enum(['utf8','base64']),content:z.string().max(128*1024)}).strict().nullable()}).strict();
export type FileChange=z.infer<typeof fileChangeSchema>;
export function createWorkspace(input:unknown) {
  const values=typeof input==='object'&&input!==null&&'files' in input?z.array(fileSchema).parse(input.files):[];
  const originals=new Map(values.map(file=>[file.path,file]));
  const files=new Map(originals);
  const changes=new Map<string,FileChange>();
  const decode=(content:string)=>Uint8Array.from(atob(content),char=>char.charCodeAt(0));
  const hash=async(file:{content:string;encoding:'utf8'|'base64'})=>{
    const bytes=file.encoding==='base64'?decode(file.content):new TextEncoder().encode(file.content);
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
  };
  return {
    changes:()=>[...changes.values()],
    async invoke(command:string,input:unknown,prefix=''):Promise<unknown>{
      if(command==='list')return [...files.values()].filter(file=>file.path.startsWith(prefix)).map(({path,encoding,hash})=>({path:path.slice(prefix.length),encoding,hash}));
      const args=z.object({path:z.string(),content:z.string().max(128*1024).optional(),encoding:z.enum(['utf8','base64']).default('utf8'),expectedHash:z.string().nullable().optional(),offset:z.number().int().nonnegative().optional(),length:z.number().int().min(1).max(64*1024).optional()}).strict().parse(input);
      const path=validateRelativePath(prefix+validateRelativePath(args.path));
      const current=files.get(path);
      if(command==='read'){
        if(!current)throw new Error('File not in approved snapshot');
        const offset=args.offset??0,length=args.length??64*1024;
        if(current.encoding==='utf8'){
          if(current.content.length<=length&&!offset)return current;
          return {...current,content:current.content.slice(offset,offset+length),offset,total:current.content.length};
        }
        const data=decode(current.content);
        if(data.length<=length&&!offset)return current;
        return {...current,content:btoa(Array.from(data.slice(offset,offset+length),byte=>String.fromCharCode(byte)).join('')),offset,total:data.length};
      }
      if(args.expectedHash===undefined||args.expectedHash!==(current?.hash??null))throw new Error('File version conflict; supply the current hash');
      if(command==='delete'){if(!current)throw new Error('File does not exist');files.delete(path);changes.set(path,{path,baseHash:originals.get(path)?.hash??null,file:null});return {path,deleted:true};}
      if(command!=='write'||args.content===undefined)throw new Error('Unsupported file operation');
      const file={path,encoding:args.encoding,content:args.content};
      if(file.encoding==='base64'&&btoa(Array.from(decode(file.content),byte=>String.fromCharCode(byte)).join(''))!==file.content)throw new Error('Invalid base64');
      const next={...file,hash:await hash(file)};
      files.set(path,next);
      changes.set(path,{path,baseHash:originals.get(path)?.hash??null,file});
      return {path,hash:next.hash};
    },
  };
}
