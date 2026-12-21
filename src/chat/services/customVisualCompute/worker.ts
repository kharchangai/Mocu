import { executeGuest, warmGuest } from "./guest";
import type { GuestRequest } from "./protocol";

const scope = self;
scope.onmessage = async (event: MessageEvent<{runId:string; sequence:number; request:GuestRequest}>) => {
  const {runId,sequence,request} = event.data;
  try {
    scope.postMessage({runId,sequence,reply:await executeGuest(request)});
  } catch {
    scope.postMessage({runId,sequence,reply:{ok:false,reason:"invalid"}});
  }
};
void warmGuest().then(() => scope.postMessage({ready:true}), () => scope.postMessage({failed:true}));
