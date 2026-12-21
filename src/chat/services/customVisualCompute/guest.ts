import { getQuickJS } from "quickjs-emscripten";
import { guestLimits, parseGuestOutput, validateGuestRequest, type GuestReply, type GuestRequest } from "./protocol";

export const warmGuest = () => getQuickJS();

/** Run only from the dedicated worker in the app. No host capabilities are installed in the guest. */
export async function executeGuest(request: GuestRequest): Promise<GuestReply> {
  if (!validateGuestRequest(request)) return {ok:false,reason:"invalid"};
  const engine = await warmGuest();
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(guestLimits.memoryBytes);
  runtime.setMaxStackSize(guestLimits.stackBytes);
  let checks = 0;
  let interrupted = false;
  const deadline = performance.now() + guestLimits.computationMs;
  runtime.setInterruptHandler(() => {
    interrupted = ++checks > guestLimits.interruptChecks || performance.now() >= deadline;
    return interrupted;
  });
  const context = runtime.newContext();
  try {
    // All values are transferred as JSON. No native JS functions, handles or callbacks are injected.
    const input = JSON.stringify(JSON.stringify(request.input));
    const source = `
      "use strict";
      Object.defineProperty(globalThis, "Date", {value:undefined, writable:false, configurable:false});
      Object.defineProperty(Math, "random", {value:undefined, writable:false, configurable:false});
      const data = JSON.parse(${input});
      const stringify = JSON.stringify.bind(JSON);
      const output = (function calculate(input) {
        "use strict";
        ${request.source}
      })(data);
      const serialized = stringify(output);
      if (typeof serialized !== "string" || serialized.length > ${guestLimits.outputBytes}) throw Error("invalid result");
      serialized;
    `;
    const result = context.evalCode(source,"mocu-computation.js",{type:"global"});
    if (result.error) {
      result.error.dispose();
      return {ok:false,reason:interrupted?"stopped":"invalid"};
    }
    try {
      if (context.typeof(result.value) !== "string") return {ok:false,reason:"invalid"};
      return parseGuestOutput(context.getString(result.value));
    } finally { result.value.dispose(); }
  } catch {
    return {ok:false,reason:interrupted?"stopped":"invalid"};
  } finally {
    context.dispose();
    runtime.dispose();
  }
}
