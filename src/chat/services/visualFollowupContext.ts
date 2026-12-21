import { validatedVisuals } from "../types/inlineVisual";
import type { ChatMessage } from "../types/chat";

/** The request may refer to a visual already present in this conversation. */
export function visualFollowupContext(request: string, messages: ChatMessage[]): string {
  if (!/(?:\b(?:same|this|previous|that)\s+(?:chart|graph|scenario|visual)|همین\s*(?:نمودار|گراف|سناریو)|نمودار\s*(?:قبلی|بالا)|گراف\s*قبلی)/i.test(request)) return "";
  for (const message of [...messages].reverse()) {
    if (message.role !== "assistant") continue;
    const visuals = validatedVisuals(message.content, message.visuals);
    if (!visuals.length) continue;
    return JSON.stringify(visuals.map(v => v.spec)).slice(0, 64 * 1024);
  }
  return "";
}
