import { raceWithAbort } from "./abort";
import { ToolMessage, type BaseMessage } from "@langchain/core/messages";

type Result = { toolMessage: ToolMessage; summary: string };
type Job = { done: Promise<Result>; result?: Result };

export const delegationInstructions =
  "Determine from the full user request whether delegation is appropriate. An agent mention or selection is a reference and does not by itself request execution. Discuss, inspect or manage an agent directly when that is what the user asks. When delegation is appropriate, delegate independent work early. Issue multiple independent agent calls together, before your own tools. Agents run in the background across rounds. Continue your own independent work immediately (e.g. read local files during browser research). Never duplicate a pending assignment. For dependent steps, shared writes or shared browser sessions, wait for the relevant result first. When blocked or ready to finish with assignments pending, respond without tool calls. The coordinator will wait and return actual results before you continue. Do not poll.";

// One coordinator per invocation. Keep each result in its original tool-call slot
// so parallel completion order cannot break the model's message protocol.
export class Delegations {
  private jobs = new Map<ToolMessage, Job>();
  private controller = new AbortController();
  private cancel = () => this.controller.abort();

  constructor(private names: Set<string>, private parent?: AbortSignal) {
    if (parent?.aborted) this.cancel();
    else parent?.addEventListener("abort", this.cancel, { once: true });
  }

  close() {
    this.parent?.removeEventListener("abort", this.cancel);
    this.cancel();
  }

  run(name: string, id: string, execute: (signal?: AbortSignal) => Promise<Result>): Promise<Result> {
    if (!this.names.has(name)) return execute(this.parent);
    const toolMessage = new ToolMessage({
      name, tool_call_id: id,
      content: "Assignment running in background. Continue independent tools now. If blocked, respond without calls to wait. Do not retry.",
    });
    const job: Job = {
      done: Promise.resolve().then(() => execute(this.controller.signal)).catch(error => {
        const content = "Assignment failed: " + String(error);
        return { toolMessage: new ToolMessage({ name, tool_call_id: id, content, status: "error" }), summary: "[" + name + "] " + content };
      }),
    };
    this.jobs.set(toolMessage, job);
    void job.done.then(result => { job.result = result; });
    return Promise.resolve({ toolMessage, summary: "" });
  }

  checkpoint(message: BaseMessage) {
    if (!(message instanceof ToolMessage)) return message;
    const job = this.jobs.get(message);
    if (!job) return message;
    return job.result?.toolMessage ?? new ToolMessage({
      name: message.name, tool_call_id: message.tool_call_id,
      content: "Assignment interrupted before result was recorded. Check for partial effects before retrying.",
    });
  }

  async waitNext() {
    if (this.jobs.size) {
      await raceWithAbort(Promise.race([...this.jobs.values()].map(job => job.done)), this.parent);
    }
  }

  async collect(messages: BaseMessage[], summaries: string[], wait = false) {
    if (wait) await raceWithAbort(Promise.all([...this.jobs.values()].map(job => job.done)), this.parent);
    for (const [placeholder, job] of this.jobs) {
      if (!job.result) continue;
      const index = messages.indexOf(placeholder);
      if (index < 0) throw new Error("Missing delegated tool message");
      messages[index] = job.result.toolMessage;
      summaries.push(job.result.summary);
      this.jobs.delete(placeholder);
    }
    return this.jobs.size;
  }
}
