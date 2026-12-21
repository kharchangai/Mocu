import type { TextModelInput } from './text-model';
import type { AgentModel } from './portable-agent';

export interface ModelHost {
  name:string;
  names?:string[];
  select?:(name:string)=>ModelHost|undefined;
  complete(input:TextModelInput,signal:AbortSignal):Promise<string>;
  chat?:AgentModel;
}
export interface ToolHost{
  capabilities:string[];
  invoke(kind:string,ref:string,command:string,input:unknown,signal:AbortSignal,nodePath?:string):Promise<unknown>;
}
