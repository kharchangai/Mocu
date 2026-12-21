import { z } from "zod";

export const guestLimits = {
  sourceBytes: 12 * 1024,
  inputBytes: 64 * 1024,
  outputBytes: 64 * 1024,
  memoryBytes: 16 * 1024 * 1024,
  stackBytes: 320 * 1024,
  interruptChecks: 1024,
  computationMs: 250,
  startupMs: 10000,
} as const;

// Desktop isolation and scoped source persistence must be verified before enabling generation.
export const CUSTOM_VISUAL_COMPUTE_ENABLED = false;
const num = z.number().finite().min(-1e15).max(1e15);
const numericData = z.union([num, z.array(num).max(500)]);
const inputSchema = z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/), numericData).refine(input => Object.keys(input).length <= 16);
const outputSchema = z.strictObject({ value: num, points: z.array(num).max(500).optional() });

export type GuestInput = z.infer<typeof inputSchema>;
export type GuestOutput = z.infer<typeof outputSchema>;
export interface GuestRequest { source: string; input: GuestInput }
export type GuestReply = { ok: true; output: GuestOutput } | { ok: false; reason: "invalid" | "stopped" };

export function validateGuestRequest(request: GuestRequest): boolean {
  if (!request || typeof request.source !== "string" || new TextEncoder().encode(request.source).length > guestLimits.sourceBytes) return false;
  return inputSchema.safeParse(request.input).success && new TextEncoder().encode(JSON.stringify(request.input)).length <= guestLimits.inputBytes;
}

export function parseGuestOutput(raw: string): GuestReply {
  if (new TextEncoder().encode(raw).length > guestLimits.outputBytes) return { ok:false, reason:"invalid" };
  try {
    const result = outputSchema.safeParse(JSON.parse(raw));
    return result.success ? { ok:true, output:result.data } : { ok:false, reason:"invalid" };
  } catch { return { ok:false,reason:"invalid" }; }
}
