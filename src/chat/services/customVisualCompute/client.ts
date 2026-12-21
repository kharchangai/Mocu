import { guestLimits, parseGuestOutput, validateGuestRequest, type GuestReply, type GuestRequest } from "./protocol";

/** Independent watchdog and worker lifetime. A result from any earlier request is ignored. */
export function calculateInWorker(request: GuestRequest, signal?: AbortSignal): Promise<GuestReply> {
  if (!validateGuestRequest(request)) return Promise.resolve({ok:false,reason:"invalid"});
  if (signal?.aborted) return Promise.resolve({ok:false,reason:"stopped"});
  return new Promise(resolve => {
    const worker = new Worker(new URL("./worker.ts",import.meta.url),{type:"module"});
    const runId = crypto.randomUUID();
    let done = false;
    let ready = false;
    let timer: ReturnType<typeof setTimeout>;
    const finish = (reply:GuestReply) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort",abort);
      worker.terminate();
      resolve(reply);
    };
    const abort = () => finish({ok:false,reason:"stopped"});
    timer = setTimeout(abort,guestLimits.startupMs);
    signal?.addEventListener("abort",abort,{once:true});
    worker.onerror = () => finish({ok:false,reason:"invalid"});
    worker.onmessage = ({data}) => {
      if (data?.failed) { finish({ok:false,reason:"invalid"}); return; }
      if (data?.ready && !ready) {
        ready = true;
        clearTimeout(timer);
        timer = setTimeout(abort,guestLimits.computationMs);
        worker.postMessage({runId,sequence:1,request});
        return;
      }
      if (ready && data?.runId === runId && data.sequence === 1) {
        const reply = data.reply;
        finish(reply?.ok === true ? parseGuestOutput(JSON.stringify(reply.output)) :
          {ok:false,reason:reply?.reason === "stopped" ? "stopped" : "invalid"});
      }
    };
  });
}
