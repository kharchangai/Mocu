import {withGuiTools} from './gui-tools';
import { withServerTools } from './server-tools';
import { installedExtensionTools } from './extension-installer';
import { managedTools } from './managed-extensions';
import { Client } from '../../src/runtime/contracts/client';
import { runWorkerLoop } from '../../src/runtime/core/worker-loop';
import { configuredModel,modelCapability } from './model';
import { configuredTools } from './tools';
export async function workerLoop(client:Client,stop:AbortSignal){
  const model=configuredModel();
  const base=withServerTools(managedTools(await configuredTools(model),model,stop));
  const gui=withGuiTools(base);
  const extensions=installedExtensionTools(client,gui.tools,model,stop,gui.invokeVision);
  let refreshing=false;
  const refresh=async()=>{
    if(refreshing||stop.aborted)return;
    refreshing=true;
    try{await extensions.refresh();}catch{/* worker will retry the coordinator */}
    finally{refreshing=false;}
  };
  void refresh();
  const timer=setInterval(()=>void refresh(),2000);
  try{
    await runWorkerLoop(client,stop,async()=>{await gui.refresh(stop);return ['build.data.v1',...(model?(model.names??[model.name]).map(modelCapability):[]),...extensions.tools.capabilities];},model,extensions.tools,gui.lifecycle);
  }finally{
    clearInterval(timer);
    if(stop.aborted)await extensions.closed();
  }
}
