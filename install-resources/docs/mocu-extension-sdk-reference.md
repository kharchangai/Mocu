---
id: mocu-extension-sdk-reference
title: Mocu Extension SDK Reference
description: Reference for verified Mocu extension SDK APIs, host behavior,
  validation limits, packaging requirements, and shared global resource folders.
  Retrieve it when building or reviewing a Node or Python extension, checking
  SDK availability, or locating SDK source and Mocu-shipped extensions.
keywords:
  - Mocu extension SDK
  - Node SDK
  - Python SDK
  - extension API reference
  - entity extraction
  - Extract API
  - Scaledown Extract
  - structured entity extraction
  - host LLM
  - text summarization
  - speech transcription
  - speech synthesis
  - SDK packaging
  - local vendoring
  - global extension resources
---
# Mocu Extension SDK Reference

## Scope and SDK packages

This reference documents only capabilities verified in the Mocu SDK and host implementation.

- Node package: `@mocu/extension-sdk`
  - Exports `createExtension`, `MocuExtension`, `LlmApi`, `SummarizeApi`, `DecisionApi`, `EmbeddingApi`, `AgentsApi`, `SpeechApi`, `NotificationsApi`, `ExtractApi`, `ExtensionUiApi`, and related types.
- Python package: `mocu_extension_sdk`
  - Exports `create_extension`, `MocuExtension`, and the corresponding API classes, including `SummarizeApi`, `SpeechApi`, `NotificationsApi`, and `ExtractApi`.
- Each extension instance exposes `extension.llm`, `extension.summarize`, `extension.decision`, `extension.embedding`, `extension.agents`, `extension.speech`, `extension.notifications`, and `extension.extract`.
- For each command invocation, the context exposes chat UI access as `context.mocu.ui` in Node or `context["mocu"]["ui"]` in Python.
- Node and Python extensions can call `extension.summarize.text` to summarize source text with Mocu Settings’ separately configured Summarize model.
- Node and Python extensions can call `extension.extract.entities` to extract typed entities with Mocu Settings’ separately configured Extract model.

## Extensions created in Build

The Extension assistant and Build assistant can create dependency-free Node handlers with the signature `(input, {config, context, hostRequest})`. Mocu generates the bidirectional JSON-RPC entry. Use `await hostRequest("mocu.decision.ask", {state, questions})` for structured decisions, or the corresponding host protocol method for other configured models. The callback returns the host result and rejects on host errors. Install the draft and run a test from Build to verify it with your configured models. For SDK-based extensions, use the SDK methods below.

## Host LLM

Use the host LLM API to generate text with the user’s configured Mocu model. Extensions do not need to bundle a model for this API.

**Node:**

```js
const result = await extension.llm.generate({
  prompt: "Summarize this",
  systemPrompt: "Be concise"
});
return result.text;
```

The Node method signature is `extension.llm.generate({prompt, systemPrompt?, temperature?, maxTokens?})`. It returns `{text: string}`.

**Python:**

```python
result = extension.llm.generate("Summarize this", system_prompt="Be concise")
return result["text"]
```

The Python method signature is `extension.llm.generate(prompt, system_prompt=None, temperature=None, max_tokens=None)`. It returns a dictionary containing `text`.

**Host validation and limits:**

- `prompt` must be non-empty and can contain at most 100,000 characters.
- `systemPrompt` can contain at most 20,000 characters.
- A finite `temperature` is clamped to the range `[0, 2]`.
- `maxTokens` is accepted when it is a positive integer.

## Summarization

Use `extension.summarize.text` to summarize source text using the separately configured Summarize model in Mocu Settings. Optionally pass extra requirements such as desired length, language, or format. The response is plain text in a `summary` field; no separate model or API key is needed beyond the user’s Mocu settings.

**Node:**

```js
const result = await extension.summarize.text({
  text: "The complete source text",
  instructions: "Summarize in three bullet points" // optional
});
return result.summary;
```

**Python:**

```python
result = extension.summarize.text(
    "The complete source text",
    instructions="Summarize in three bullet points",  # optional
)
return result["summary"]
```

- Node signature: `extension.summarize.text({text, instructions?})`, returning `{summary: string}`.
- Python signature: `extension.summarize.text(text, instructions=None)`, returning a dictionary with `summary`.
- The host accepts non-empty text and instructions up to 100,000 and 20,000 characters respectively. Summarization uses the configured Summarize LLM.

## Entity extraction (Scaledown Extract)

Use `extension.extract.entities` to extract entities of specified types from text. It uses the separately configured Extract model in Mocu Settings; no separate API key is needed. The exact host protocol method is `mocu.extract.entities`, and the host delegates the request to its internal entity extraction tool. In the reviewed host implementation, this API does not require a separate permission entry in the extension manifest.

The `entities` argument maps entity type names to non-empty descriptions of what to extract. Each extracted entity includes its type, matched text, confidence, character offsets, and context.

**Node:**

```js
const result = await extension.extract.entities({
  text: "Invoice INV-2041 from Northwind Traders. Total: $4,250.",
  entities: {
    vendor: "Name of the company",
    invoice_number: "Invoice number"
  },
  threshold: 0.7,
  top_n: 10
});
return result.entities;
```

- Node signature: `extension.extract.entities({text, entities, threshold?, top_n?})`.
- It returns `{entities: ExtractedEntity[]}`.

**Python:**

```python
result = extension.extract.entities(
    "Invoice INV-2041 from Northwind Traders. Total: $4,250.",
    {
        "vendor": "Name of the company",
        "invoice_number": "Invoice number"
    },
    threshold=0.7,
    top_n=10
)
return result["entities"]
```

- Python signature: `extension.extract.entities(text, entities, threshold=None, top_n=None)`.
- It returns a dictionary containing `entities`.

Each result entity has these fields:

- `type`: the entity type name from the request.
- `text`: the extracted text.
- `confidence`: the extraction confidence.
- `start` and `end`: offsets for the extracted text.
- `context`: surrounding context for the extracted text.

**Host validation and limits:**

- `text` is trimmed by the host, must be non-empty after trimming, and can contain at most 100,000 characters.
- Supply between 1 and 64 entity definitions. Each entity type name and description must be non-empty.
- If supplied, `threshold` must be finite and in the range `[0, 1]`.
- If supplied, `top_n` must be a positive integer no greater than 10,000.

## Structured decisions (Jev)

Use `extension.decision.ask` for structured probabilistic judgments, not ordinary free-form text generation. The API returns the raw probabilities or decision result, rather than free-form text.

**Node:**

```js
const result = await extension.decision.ask({ state, questions });
```

**Python:**

```python
result = extension.decision.ask(state=state, questions=questions)
```

- `state` is required.
- `questions` must be a non-empty object. Its keys are caller-defined.
- Supported question types are `noul`, `choice`, and `score`.
- Criteria can be expressed as true/false descriptions, keyed choices, or score labels.
- The host currently allows at most 32 questions per call.

## Embeddings

Use the configured Mocu embedding model through `extension.embedding`.

**Node:**

```js
const result = await extension.embedding.embed({ texts: ["first text", "second text"] });
const vector = await extension.embedding.embedText("one text");
```

- `embed({texts: [...]})` returns `{embeddings: number[][]}` in the same order as the input texts.
- `embedText(text)` is a convenience method that returns one `number[]`.

**Python:**

```python
result = extension.embedding.embed(["first text", "second text"])
```

Python `embed(texts)` returns a result dictionary.

**Host validation and limits:**

- At least one non-empty text is required.
- A call can contain at most 64 texts.
- Each text can contain at most 32,000 characters.

## Speech (STT and TTS)

Use `extension.speech` to transcribe audio to text (STT) and synthesize text to speech (TTS) with the STT/TTS models configured by the user in Mocu Settings, including the gateway, API key, models, and voice. No separate API key is needed, and no extra manifest permission is required.

**Node:**

```js
const transcription = await extension.speech.transcribe({
  audio: base64Audio,       // base64-encoded audio (wav / mp3 / ogg / webm)
  mimeType: "audio/webm"    // optional; host defaults to "audio/webm" when omitted
});
return transcription.text;

const speech = await extension.speech.speak({ text: "Hello there" });
// speech.audio is base64-encoded synthesized speech; speech.mimeType is e.g. "audio/mpeg"
```

The Node method signatures are `extension.speech.transcribe({audio, mimeType?})`, returning `{text: string}`, and `extension.speech.speak({text})`, returning `{audio: string, mimeType: string}`.

**Python:**

```python
transcription = extension.speech.transcribe(base64_audio, mime_type="audio/webm")
text = transcription["text"]

speech = extension.speech.speak("Hello there")
audio = speech["audio"]        # base64-encoded synthesized speech
mime = speech["mimeType"]      # e.g. "audio/mpeg"
```

The Python method signatures are `extension.speech.transcribe(audio, mime_type=None)` and `extension.speech.speak(text)`. Both return dictionaries.

**Host behavior and limits:**

- The protocol methods are `mocu.stt.transcribe` and `mocu.tts.speak`.
- `audio` must be a non-empty base64 string. The host accepts at most 40,000,000 base64 characters (about 30 MB of raw audio).
- A missing or empty `mimeType` defaults to `"audio/webm"` on the host.
- TTS `text` must be non-empty and can contain at most 20,000 characters per call.
- This API does not require an additional permission entry in the extension manifest.

## Saved agents

Saved-agent listing and invocation require the manifest permission `permissions: ["agents.invoke"]`. This is the permission currently enforced by the host for both `agents.list` and `agents.run`.

**Node:**

```js
const agents = await extension.agents.list();
const result = await extension.agents.run({ agentId, input }, { timeoutMs, signal });
```

- `extension.agents.list()` returns public descriptors shaped as `{id, name, description}[]`.
- `extension.agents.run({agentId, input}, {timeoutMs?, signal?})` returns `{agentId, name, text}`.

**Python:**

```python
agents = extension.agents.list()
result = extension.agents.run(agent_id, input, timeout=timeout, cancel_event=cancel_event)
```

**Host behavior and limits:**

- Agent ID and input must be non-empty.
- Input is limited to 100,000 characters.
- Extensions cannot select an arbitrary project or filesystem path. The agent runs with an empty `projectPath`.
- Do not invoke a user’s saved agents without a user request or need. If no saved agent is available, disclose that gracefully.

## Chat interaction

Only a command declared with `interactive: true` may use the chat interaction API.

**Node:**

```js
const result = await context.mocu.ui.interact(
  { title, message, input: true, inputPlaceholder, buttons },
  signal
);
```

**Python:**

```python
result = context["mocu"]["ui"].interact(
    title=title,
    message=message,
    input=True,
    input_placeholder=input_placeholder,
    buttons=buttons,
    cancel_event=cancel_event,
)
```

The user can enter text, click a button, or do both. The result is `{actionId, input?}`.

- A button requires a unique, non-empty `id` and a `label`. Its optional `variant` must be `primary`, `secondary`, or `danger`.
- A maximum of 8 buttons is allowed.
- Enable text input or provide a valid button.
- The interaction waits indefinitely for a reply or cancellation. The context must contain an active chat.
- The host permits only one pending interaction per chat.
- Use interaction only when genuinely required, and offer clear choices and a cancellation path.

## Progress and cancellation

A command must declare `streaming: true` to report progress. The SDK exposes `extension.notify(method, params)` for notifications.

For a live chat card, send a one-way `mocu.extension.activity` notification containing the context’s `toolCallId`, `toolName`, and accumulated `text`. Keep updates bounded and useful. Ordinary stdout is not progress.

Cancellation can arrive through `mocu.extension.interaction.cancel`. The SDK supports:

- Node `AbortSignal` for agent and UI calls.
- Python `cancel_event` for agent and UI calls.

## Shared global resource folders

When an agent or extension author needs Mocu’s shared global resources, use the absolute app-data root supplied in the `MOCU GLOBAL DIRECTORY` context. Append the relevant folder name, such as `extension-system` or `extensions-default`. Do not hard-code a user, profile, or platform-specific path, and do not guess the global path from the project directory.

For Tauri-side code that does not receive injected context, resolve the app-data directory with `appDataDir()` or `BaseDirectory.AppData`.

Do not assume a child extension process receives a global-path environment variable. The host currently sets `MOCU_EXTENSION_ID` and `MOCU_EXTENSION_ROOT`.

The global folders serve different purposes:

- `extension-system` contains SDK source packages: `sdk-node`, `sdk-python`, and `contracts`. These are useful as build-time dependencies or source references.
- `extensions-default` contains Mocu-shipped, browsable and installable extension folders. Inspect each extension’s `manifest.json` and source to verify its APIs and capabilities.
- User-installed extensions are stored separately under global app data at `extensions/<sanitized id>`.
- Node SDK modules include `extension-system/sdk-node/src/index.ts`, `extension.ts`, `llm.ts`, `summarize.ts`, `decision.ts`, `embedding.ts`, `agents.ts`, `speech.ts`, `extract.ts`, and `ui.ts`.
- Python SDK modules include matching modules under `extension-system/sdk-python/mocu_extension_sdk`, including `summarize.py`, `speech.py`, and `extract.py`.
- Contracts include `extension-system/contracts/src/{llm,summarize,decision,embedding,agents,speech,protocol}.ts`. The verified Extract contract is `extension-system/contracts/src/extract.ts`.

The source checkout contains copies under `install-resources/extension-system` and `install-resources/extensions-default`. These locations are source-checkout paths, not a substitute for resolving the user’s global app-data root at runtime. For a portable extension, vendor required SDK packages locally and do not depend on any global resource folder after installation.

## Packaging and SDK availability

The import examples in this reference show SDK package names; they do not guarantee that those packages can currently be fetched from a public registry.

- As of 2026-10-05, `npm view @mocu/extension-sdk@0.1.0 version` returned E404. Do not tell extension authors to rely on public npm availability.
- Independent distributable extensions must vendor the built Node SDK and its contracts dependency inside the extension directory and use local dependencies.
- Mocu runs `npm install` after extraction and has no source-repository path. Packaging therefore cannot depend on SDK files available only in the source repository.
- For Python, do not assume PyPI availability; Mocu does not run `pip`.
- See [SDK Local Vendoring and Packaging](mocu-extension-sdk-local-vendoring-and-packaging.md) for the canonical guide to the required packaging layout and verification.
- See also [Extension Development](mocu-extension-development.md) and [Extension Runtime](mocu-extension-runtime.md).

## Permissions, safety, and implementation boundaries

- Do not treat permissions as a generic prompt or assume unverified permission strings.
- The reviewed host implementation specifically checks `agents.invoke` before listing or running saved agents.
- Entity extraction does not require a separate permission entry in the extension manifest in the reviewed host implementation. Speech (STT/TTS) also does not require an additional manifest permission.
- Other host APIs are routed through `host-service`; do not invent permission strings or promise additional enforcement.
- Handle user and API-key data carefully, validate inputs, and catch errors.
- Never print protocol data to stdout.

## Verified implementation sources

- Node SDK: `extension-system/sdk-node/src/index.ts`, `extension.ts`, `llm.ts`, `summarize.ts`, `decision.ts`, `embedding.ts`, `agents.ts`, `speech.ts`, `extract.ts`, and `ui.ts`.
- Python SDK: matching modules under `extension-system/sdk-python/mocu_extension_sdk`, including `summarize.py`, `speech.py`, and `extract.py`.
- Contracts: `extension-system/contracts/src/{llm,summarize,decision,embedding,agents,speech,protocol}.ts`.
- Extract contract: `extension-system/contracts/src/extract.ts`. The host protocol method is `mocu.extract.entities`, and the host delegates entity extraction to its internal entity extraction tool.

## When to use this document

Retrieve this reference when building or reviewing a Mocu extension that needs verified Node or Python SDK capabilities, including host LLM calls, embeddings, structured decisions, saved agents, chat interaction, speech transcription or synthesis, summarization with the separately configured Summarize model, or typed entity extraction with the separately configured Extract model. Use it to check API identifiers, return fields, manifest requirements, validation limits, host behavior, cancellation, or streaming progress; to verify public SDK availability and local vendoring requirements; or to locate shared global resource folders and distinguish global SDK source from Mocu-shipped and user-installed extensions.


## Desktop notifications

Declare `"notifications.show"` in an extension manifest's `permissions` to display customizable, always-on-top notifications when Mocu is minimized. The host checks this permission each time.

**Node:** `await extension.notifications.show({ title, body, icon, html, css, javascript, sound, position, monitorIndex, x, y, width, height, durationMs })` returns `{ id }`.

**Python:** `extension.notifications.show(title="...", body="...", position="top-right")` returns a dictionary containing `id`.

**Extension App UI:** `await window.mocu.notifications.show({ title, body, ... })` has the same permission requirement.

`position` accepts `top-left`, `top-center`, `top-right`, `center`, `bottom-left`, `bottom-center`, `bottom-right`, or `custom` (which requires physical desktop `x` and `y`). `monitorIndex` is zero-based and defaults to the primary display. `icon` must be an image data URL, and `sound` an audio data URL. Custom HTML/CSS/JavaScript is executed in a sandboxed notification iframe without same-origin access or network connections.
