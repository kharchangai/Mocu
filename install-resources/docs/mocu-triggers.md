# Mocu triggers

Use Triggers for event-driven work. Use Schedule for clock-based work and Build for multi-step actions. The main Mocu window owns the queue. Closing Mocu completely stops event collection. Pending SQLite events are processed on restart. Interrupted actions are marked interrupted and must be inspected before running again.

## Project chat

Choose Chat turn completed to evaluate the request and final answer together. Chat message any checks each message separately. Select a project or explicitly review the All projects scope. The optional Contains filter matches any literal separated by |, ignoring case. Leave AI decision empty for deterministic routing. Otherwise ask a single question such as "Does this discussion include evidence of market stress?" A group of eligible rules can share one Decision request. A missing model decision never authorizes an action.

Choose an installed agent by name. Give it a specific assignment. Choose History only, Notify me, Notify if important, Send to chat, Project report, or Project memory where available. Project report uses the originating task and relevant recent conversation. Memory delivery is for a specific project. Review the saved agent's tool permissions before enabling automation. Event data can be untrusted.

New editor drafts start in Shadow. Shadow performs matching, including any model calls, without starting actions. Test match checks one sample. Replay checks up to 20 matching candidates from the selected project history or retained events. It does not replay side effects or simulate the full scheduler. History lists recent decisions and outputs. The engine cleans up processed events and run records older than 30 days on startup. Task history is separate.

## Project agent tool

Use trigger_manager with action list_events, list, get, create, suggest, update, pause, enable, delete, history, test or simulate. Inspect existing project rules first. For create, suggest or update, pass configJson as a JSON string containing a rule, for example:

    {"name":"Stress monitor","source":"chat.turn.completed","condition":"Is there evidence of market stress?","action":"agent","target":"Market Stress Analyst","instruction":"Explain the evidence and uncertainty.","delivery":"notify","daily":4,"cooldown":1800}

Verify the actual installed name first. Creation normally produces a reviewable suggestion. Updates create a separate proposal. The existing rule stays enabled until explicitly changed. Activation, pause and deletion through this tool require user confirmation. Check the returned mode before claiming a rule is active. The Triggers editor can change a rule in place.

Discovery defaults to Suggest. It examines recurring specialist assignments in each project. Manual disables discovery. Automatic limits activation to approved agents for chat-based analysis with notification delivery. Changes to discovery settings do not revoke already enabled rules. Pause those separately.

## Build and external events

Drag Trigger from Inputs onto the Build canvas. Configure its event and connect the output. This is a workflow input with ref trigger. Add more trigger cards for independent entry paths. Only the matching trigger input is active during an event run. Manual Run supplies the normal workflow input. For chat turns the payload contains user and assistant. File events supply path, folder and type. Use a Condition or Decision after the input for additional routing.

Folder watches compare direct file entries roughly every four seconds. The first snapshot establishes a baseline. Files created and removed between scans may be missed. Changes are detected by timestamp and size. File contents are not read by the watcher.

An already running extension can issue a JSON-RPC notification using the SDK:

    extension.notify("mocu.event", { name: "news.received", data: { headline: "Example" } });

Select the sending extension in the trigger editor. Filter on the notification name if needed. The payload is {name, data}. This does not start a persistent extension process. For extension actions choose a non-interactive command that accepts the event payload. Use Build to reshape arguments.

Local webhook delivery is off by default. From Triggers → Webhook, start the listener, copy the session URL and token, and send a local HTTP/1.1 POST with a JSON body, Content-Length and Authorization: Bearer <token>. Maximum 64 KiB. Browser-origin requests are rejected. Stop the listener to revoke the token. Never include a token in a prompt, event or log. A 202 acknowledges forwarding to the app, not action completion.

## Limits

Cooldown and rolling daily run limits apply before the AI check. AI check budgets count condition evaluations, not currency. For rapid events use zero cooldown and debounce to combine nearby payloads into an array. Merge combines waiting events in the same scope after a busy run. Queue preserves individual events. Ignore skips busy runs. Parallel starts separate tasks. Replace requests cancellation; it cannot undo external side effects. After three successive action failures, inspect the error and save the corrected rule. Use trigger.completed with a source rule ID for chaining. Avoid loops through external files and services.
