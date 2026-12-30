---
id: mocu-desktop-cli
title: Mocu Desktop CLI
description: Automate Mocu desktop workspaces, chat, Build, resources, settings, schedules and paired servers from another program.
keywords: [CLI, terminal, desktop automation, JSON, workflow]
---
# Mocu Desktop CLI

With the desktop app running, `mocu desktop` calls the same local services used by Mocu. Programs that can start a local process can call it. The command writes a JSON value to stdout on success and a message to stderr with a nonzero exit code on failure.

## Open Mocu and run a command

Mocu starts its local CLI automatically. In an installed build, open **Settings → Command Line & Integrations**, then copy and run the example command in your terminal. It uses the bundled `mocu-cli` executable via its full path, so you do not need to change your PATH, install Node.js, or set a token. If that executable is already on your PATH, just use `mocu-cli commands`. Replace `commands` with the operation you want.

In a source checkout, start Mocu as usual with `npm run tauri dev` and use `npm run mocu -- desktop commands` from the repository root. For machine use, run `node server/dist/mocu.mjs desktop commands` to get JSON without npm's script banner.

Programs running under the same operating system account can use the CLI. Mocu uses a loopback connection, a fresh private session file in the user's app data, and mutual authentication. Commands become available after Mocu's normal first-run setup and keep working when Mocu is hidden in the notification area. They stop when Mocu quits. The [Personal Server CLI](mocu-server.md) has separate commands and credentials.

## Discover commands and pass arguments

```powershell
mocu-cli commands
mocu-cli doc.list
mocu-cli system.list
mocu-cli system.create --file graph.json
mocu-cli system.run --file run.json
```

`commands` returns command names, descriptions and JSON input schemas. Arguments can be provided as one JSON object via `--file <path>`, `--stdin`, or `--json <object>`. Calls without arguments send `{}`. The local protocol caps each request and response at 8 MiB. Use paged reads for large results where the command supports them.

## Connect another app with MCP

1. Open Mocu and finish first-run setup. Keep it open and run the other app under the same operating system account. Make sure the client can find Node.js 22 or later. If the client cannot find `node`, set `command` to the absolute path to the Node executable.
2. In Mocu, open **Settings → Command Line & Integrations → Connect another app (MCP)**. Choose a format and copy the configuration. For VS Code, add the `mocu` entry under `servers` in `.vscode/mcp.json` or in your user MCP configuration. For Claude Desktop, add it under `mcpServers` in `claude_desktop_config.json`. Keep any existing entries. Other clients that support local MCP over stdio can use the same command and arguments in their own configuration format.
3. Reload the configuration in your client (fully quit and reopen Claude Desktop), enable the Mocu server, and try `mocu_run` with `{"command":"system.list"}`. Use `mocu_commands` to discover commands and query an exact command's argument schema.

For VS Code's current Copilot harness, editor-managed `servers` entries may be forwarded, but editor discovery alone does not establish that the Copilot session can call the tools. For new Copilot configurations, use the generic `mcpServers` preset with the same local command and arguments in Copilot Global (`~/.copilot/mcp-config.json`, or `$COPILOT_HOME/mcp-config.json` when set). Follow the [Copilot MCP configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration#editor-forwarding-to-copilot) for entry fields such as `type: "stdio"` and selected tool names. Keep the harness on the Mocu host. The older Local harness is [scheduled for removal in February 2027](https://code.visualstudio.com/docs/agent-customization/migrate-customizations). Live Copilot acceptance has not been verified.

The desktop build bundles the MCP bridge; a source checkout can also build it with `npm run desktop-mcp:build`. The bridge uses the same command catalog and approvals as the CLI. A connected client can access the local Mocu profile and receive its tool results, so configure it only in apps you trust. No MCP listener or tunnel is needed for local clients. Programs without MCP support can call the CLI directly; see the [ChatGPT plugin guide](mocu-chatgpt.md) for ChatGPT's own setup.

If Settings says **The MCP bridge is unavailable in this build.**, use a build containing the bridge or rebuild from the source checkout. If the client connects but Mocu reports that it is still starting or awaiting initial setup, finish setup in Mocu and retry the read-only discovery or `system.list` command. The MCP client connecting is not, by itself, proof that desktop commands are ready.

## Available desktop operations

| Area | Operations |
| --- | --- |
| App and chat | Navigate by sidebar ID; list, read, open, rename and delete chats; send text with attachments, stop, edit a draft or regenerate a reply |
| Projects | Register, create, open, edit and remove projects; read files and checkpoints, restore revisions |
| Build | List, get, create, update, delete, validate, discover resources, run locally or remotely, export architecture, preview and install Build ZIPs |
| Runs | Read progress, cancel a CLI run, list recent history, read a recorded trace |
| Knowledge documents | List, search, get, create Markdown, update, delete |
| Notes | List, get, create, update, delete |
| Schedules | List, get, create, replace and delete local schedules; run, rerun, read and clear logs; transfer to a paired server |
| Triggers | List, get, create, replace, delete, simulate, emit a custom event, read history, transfer a workflow trigger |
| Agents and skills | List, read, create, edit, delete, install packages; run agents and export agent ZIPs |
| Extensions | List, read, scaffold, install, edit source, uninstall, run, stop and configure |
| MCP | Import and delete server configurations, connect and disconnect, discover and call tools, read resources, list prompts, assign tools to agents |
| Settings and account | Read or edit app settings, initiate ChatGPT sign-in, sign out, select a model |
| Window, voice and updates | Show or hide Mocu, toggle the avatar, open an extension app, transcribe an audio file or synthesize speech, check or install an app update |
| Paired server | Pair, disconnect, inspect workers and runs, submit and cancel runs, resolve approvals, sync inbox and outbox, toggle server voice |
| Managed VPS | Inspect the profile, verify the SSH fingerprint, install, repair pairing and update services |
| Shares and mirrors | Create, edit, detach, reconnect and sync shares; resolve conflicts; configure or disable project mirrors |

A new system can start with `{"name":"My workflow"}`. Read its graph with `system.get` and get saved agent, skill, extension and MCP references with `system.resources`. In `system.update`, supplied node and edge arrays replace the respective arrays; other fields are kept. Optionally pass `expected` as the compact JSON string of the graph returned by `system.get` to reject a stale update. Deletes require `"confirm":true`.

To replace saved Input node values for one `system.run`, pass `{"id":"<system ID>","input":{"mode":"preview"},"overrideInput":true}`. This requires an explicit input and at least one Input node. Each active Input node receives the supplied value directly, bypassing its saved template and field mappings. Downstream steps still apply their own templates. The saved workflow stays intact. With the flag omitted or false, saved templates still take precedence, so a saved update can run even when the request says preview.

The CLI returns a run ID immediately. Pass that ID to `run.get` to check status and read the result, or to `run.cancel` to request cancellation. Take the `historyId` from the completed job to read `run.trace`. Run status and cancellation handles are kept for recent runs during this desktop session. Recorded traces use the ordinary Build history. Cancellation cannot reverse actions already started. If a call times out, check the current state before retrying it.

Commands that can take longer return an operation ID. Read them with `job.get` using that ID; for local Build runs use `run.get`. The current desktop command layer permits up to four active CLI Build runs and, separately, up to four active general CLI operations; each retains up to 32 recent job records in this desktop session. Completed records can be evicted as new jobs arrive. Open the target with `chat.open` or `chat.new` before `chat.send`. Include the target `chatId`, or `null` for an empty composer. Read the messages with `chat.get` after the send finishes.

Use `agent.logs` to find recent local saved-agent runs. It accepts `agentId`, `extensionId`, ISO timestamps `since` and `until`, or `buildRunId` from `run.history`. The updated Node and Python SDKs forward an active Build command token on agent requests. Rebuild extensions shipping older SDKs or copy `context.mocuParent` into the params of `mocu.agents.run`. For unlinked requests filter by extension and time. Pass the returned diagnostic ID to `agent.log`:

```powershell
'{"extensionId":"com.example.extension","since":"2026-12-27T09:27:00+03:30"}' | mocu-cli agent.logs --stdin
'{"id":"<diagnostic ID>"}' | mocu-cli agent.log --stdin
```

The timeline shows model and tool starts and outcomes, and whether Mocu could write the result or error back to the calling extension. A written reply does not prove that the extension accepted it before its deadline. Logs are kept locally, are limited to recent runs and events, and contain diagnostic categories rather than prompts, tool arguments, results, or raw error messages. The CLI cannot recover unrecorded events from past runs or inspect remote worker internals through these commands.

Credentials can be supplied to the relevant settings and pairing commands, but API keys and pairing tokens are omitted from their read-back results. Prefer stdin when passing credentials. MCP stdio connections use their existing launch approval. Build ZIP installation, managed VPS changes and app updates require confirmation in the desktop app.

The command list is the authoritative coverage. Live microphone interaction, custom controls within extension apps, and optional provider and extension preloads during VPS provisioning still use the GUI. An in-app extension can expose its own automation as extension commands.

## Extension files, deadlines and usage

PowerShell examples use paths relative to the installed manifest directory. Follow nextOffset using offset for long files. Replace edits with content for a complete rewrite.

~~~powershell
'{"id":"demo","action":"list"}' | mocu-cli extension.file --stdin
'{"id":"demo","action":"read","path":"research.cjs"}' | mocu-cli extension.file --stdin
'{"id":"demo","action":"edit","path":"run.cjs","edits":[{"find":"limit = 5","replace":"limit = 8"}],"confirm":true}' | mocu-cli extension.file --stdin
mocu-cli timeout.get
'{"agentSeconds":1200,"toolSeconds":300,"confirm":true}' | mocu-cli timeout.set --stdin
'{"id":"demo","action":"run","seconds":900,"confirm":true}' | mocu-cli timeout.set --stdin
'{"buildRunId":"<history ID>"}' | mocu-cli model.calls --stdin
~~~

Desktop saved agents default to unlimited time. Tools using the duration monitor default to 600 seconds and may stop earlier after review. Zero disables the saved-agent or extension command deadline. Extension settings update the installed manifest. SDK and provider deadlines apply independently.

model.calls reads retained saved-agent model events, optionally filtered by agentId, extensionId or buildRunId. durationMs measures elapsed time. Missing token counts and provider-reported USD costs appear as null.
