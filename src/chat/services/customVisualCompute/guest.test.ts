import { describe, expect, it } from "vitest";
import { executeGuest } from "./guest";
import { CUSTOM_VISUAL_COMPUTE_ENABLED, guestLimits } from "./protocol";

describe("disabled custom visual compute prototype", () => {
  it("uses only numerical JSON and keeps release gate closed", async () => {
    expect(CUSTOM_VISUAL_COMPUTE_ENABLED).toBe(false);
    expect(await executeGuest({source:"return {value: input.a*2, points:[0,input.a*2]}",input:{a:4}})).toEqual({ok:true,output:{value:8,points:[0,8]}});
  });
  it("does not expose host, network, filesystem, clock or uncontrolled randomness", async () => {
    const source = "return {value: [typeof fetch,typeof document,typeof window,typeof process,typeof require,typeof localStorage,typeof __TAURI__,typeof Date,typeof Math.random].every(x=>x==='undefined') ? 1:0}";
    expect(await executeGuest({source,input:{}})).toEqual({ok:true,output:{value:1}});
  });
  it("interrupts runaway loops and recovers for the next calculation", async () => {
    expect(await executeGuest({source:"while(true){}",input:{}})).toEqual({ok:false,reason:"stopped"});
    expect(await executeGuest({source:"return {value:2}",input:{}})).toEqual({ok:true,output:{value:2}});
  });
  it("bounds memory and rejects invalid output and oversized source", async () => {
    expect((await executeGuest({source:"return {value: new Array(100000000).fill(1).length}",input:{}})).ok).toBe(false);
    expect((await executeGuest({source:"return {value:0, points:['bad']}",input:{}})).ok).toBe(false);
    expect((await executeGuest({source:"return {value:Infinity}",input:{}})).ok).toBe(false);
    expect((await executeGuest({source:" ".repeat(guestLimits.sourceBytes+1),input:{}})).ok).toBe(false);
  });
});
