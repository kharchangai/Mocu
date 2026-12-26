/** Contract shared by the Build extension authoring paths. See the extension SDK reference. */
export const extensionHostGuide = `Mocu extensions can call the host's configured models during command execution using async JSON-RPC callbacks. These are extension APIs and need no canvas capability links or separate model credentials. Choose the API that fits the requested behavior and use it in the draft immediately:
- mocu.llm.generate({prompt, systemPrompt?, temperature?, maxTokens?}) -> {text}
- mocu.summarize.text({text, instructions?}) -> {summary}
- mocu.extract.entities({text, entities: {typeName: description}, threshold?, top_n?}) -> {entities: [{type,text,confidence,start,end,context}]}
- mocu.extract.typed_fields({state, fields: {fieldName: {type, ...options}}, reference_date?}) -> raw {answers}. Types: text, number, date, datetime, time, duration, list, estimate, forecast. Uses the configured Clairic extraction model.
- mocu.decision.ask({state, questions}) -> raw response {answers: {questionKey: answer}}. Each question has type "noul", "choice" or "score", optional instructions and criteria: {true: description, false: description} for noul, keyed option descriptions for choice, ordered label array for score. Ask at most 32 questions per call. For example:
  const result = await hostRequest("mocu.decision.ask", {state: input, questions: {relevant: {type: "noul", criteria: {true: "The condition holds", false: "The condition does not hold"}}}});
  const answer = result.answers?.relevant;
  const probability = answer?.noul ?? answer?.probabilities?.true;
  if (!Number.isFinite(probability) || probability < 0 || probability > 1) throw new Error("Invalid decision response");
  return {relevant: probability >= 0.5, probability};
  Choice answers may include choice, selected, value, answer or probabilities keyed by option; score answers have score (zero-based ordered index). Validate the actual answer before branching. Never treat a decision result as generated text or a boolean.
- mocu.embedding.embed({texts: [string]}) -> {embeddings: number[][]}
- mocu.stt.transcribe({audio: base64String, mimeType?}) -> {text}
- mocu.tts.speak({text}) -> {audio: base64String, mimeType}
The host also supports saved agents (mocu.agents.list and mocu.agents.run with {agentId,input}) when the manifest declares agents.invoke, and desktop notifications (mocu.notification.show) with notifications.show. Respect existing permissions. Model callbacks above require no additional manifest permission.
For new Build extensions use the supplied hostRequest(method, params) function. The same helper is available in existing entries that already define it. For existing SDK-based extensions use their existing SDK instance (extension.decision.ask, extension.llm.generate, extension.summarize.text, extension.extract.entities, extension.embedding.embed, extension.speech.transcribe/speak) and preserve the existing runtime. For older plain JSON-RPC entries without callback support, implement a bidirectional request helper and dispatch responses by ID before handling extension.execute; do not add another stdin reader. Never invent an API or ask the user for the documented interface.`;

export const newExtensionGuide = `Draft a dependency-free CommonJS Node extension. Declare const handlers = { ... } with one async function per command ID. Each function receives (input, { config, context, hostRequest }), returns JSON-serializable output, and throws an Error with an actionable message for invalid input. Use built-in Node modules as needed. Mocu supplies the bidirectional newline-delimited JSON-RPC runtime and manifest. Do not add a reader, write to stdout, require external dependencies, add permissions, or execute the code.`;

/** Generates an installed entry with an asynchronous bidirectional RPC channel. */
export function extensionEntry(handlers: string): string {
  return `const readline = require('node:readline');

${handlers}

const pendingHostRequests = new Map();
let nextHostRequestId = 0;
function hostRequest(method, params) {
  return new Promise((resolve, reject) => {
    const id = 'host-' + ++nextHostRequestId;
    const message = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    const timer = setTimeout(() => {
      pendingHostRequests.delete(id);
      reject(new Error('Host request timed out: ' + method));
    }, 90000);
    pendingHostRequests.set(id, { resolve, reject, timer });
    process.stdout.write(message + '\\n');
  });
}

const reader = readline.createInterface({ input: process.stdin });
reader.on('close', () => {
  for (const pending of pendingHostRequests.values()) {
    clearTimeout(pending.timer);
    pending.reject(new Error('Mocu extension host disconnected'));
  }
  pendingHostRequests.clear();
});
reader.on('line', async (line) => {
  let request;
  try { request = JSON.parse(line); } catch { return; }
  if (!request || request.id === undefined) return;
  if (!request.method) {
    const pending = pendingHostRequests.get(request.id);
    if (!pending) return;
    pendingHostRequests.delete(request.id);
    clearTimeout(pending.timer);
    if (request.error) pending.reject(new Error(request.error.message || 'Host request failed'));
    else pending.resolve(request.result);
    return;
  }
  const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\\n');
  try {
    const { command, input, config, context } = request.params || {};
    if (request.method !== 'extension.execute' || !Object.hasOwn(handlers, command) || typeof handlers[command] !== 'function') {
      throw new Error('Unknown command');
    }
    reply({ success: true, output: await handlers[command](input, { config, context, hostRequest }) });
  } catch (error) {
    reply({ success: false, error: String(error.message || error) });
  }
});
`;
}
