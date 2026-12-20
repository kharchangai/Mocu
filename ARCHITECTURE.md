# Mocu architecture

Mocu is a Tauri 2 desktop application. React, TypeScript and Vite provide the interface under `src/`. The Rust host under `src-tauri/` provides desktop commands, resource installation, extension process hosting and MCP stdio hosting.

## Startup

- [main.rs](src-tauri/src/main.rs) calls `mocu_lib::run()`. [lib.rs](src-tauri/src/lib.rs) registers Tauri plugins and the commands available to the frontend, then initializes bundled resources during setup.
- [main.tsx](src/main.tsx) mounts [App.tsx](src/App.tsx). The URL hash selects the voice window (`#mocu`), notification window (`#notification`) or default chat window. The chat window starts the extension host, scheduler and trigger engine.

## Execution paths

| Area | Where to start | Responsibility |
| --- | --- | --- |
| Text chat | [ChatBox.tsx](src/chat/components/ChatBox.tsx), `src/services/ai/` | Routes ordinary turns to `chat-agent.ts` and project turns to `project-agent.ts`. Both use `llm.ts` for model access and `agent/tool-executor.ts` for tool execution. |
| Voice and saved agents | `src/services/ai/index.ts`, [agent-runner.ts](src/chat/agent/agent-runner.ts) | Voice transcripts enter `chatWithMocu` and the LangGraph workflow in `graph.ts`. Saved agents have a separate entry point, `runAgentByName`, used by Schedule and Triggers. |
| Background project tasks | `src/services/ai/project-tasks.ts`, `src/chat/hooks/useChatHistory.ts` | Independent jobs are tracked separately from the active turn. Follow-up reports return to the originating conversation when it can accept them. Previously running jobs are treated as interrupted after a restart. |
| Build workflows | `src/build/system.ts` | Executes a saved graph of connected nodes. Nodes pass outputs to downstream steps. Conditions and decisions select routes. |
| Schedule and Triggers | [scheduler.ts](src/schedule/scheduler.ts), [engine.ts](src/triggers/engine.ts) | Schedule handles time-based runs. Triggers evaluates events, including file and webhook inputs from Rust. Both can call Build's `executeSystem`. |
| Extensions and MCP | `src/extensions/`, [runtime-tauri.ts](src/mcp/runtime-tauri.ts) | Rust hosts extension processes in `src-tauri/src/extension_host/` and local MCP servers in `src-tauri/src/mcp_stdio.rs`. Remote MCP requests use the Tauri HTTP plugin. |

## Storage and resource boundaries

- **Settings** — `src/store.ts` loads `settings.json` through the Tauri store plugin.
- **Conversations and checkpoints** — [Ordinary chats](src/chat/storage/chat-storage.ts) use `chats/chats.json` in app data. [Project chats](src/chat/services/projectChatHistory.ts) use `.mocu/memory/chat.json` in the project folder. [File checkpoints](src/services/ai/project-history.ts) use the separate `.mocu/history/` tree.
- **Automation** — Build definitions and background task records use separate `localStorage` keys. [Schedules and logs](src/schedule/storage.ts) use JSON files in app data. [Trigger rules, events and runs](src/triggers/store.ts) use SQLite (`mocu-triggers.db`).
- **Bundled knowledge** — [build.rs](src-tauri/build.rs) stages selected `install-resources/` folders for the [Tauri bundle](src-tauri/tauri.conf.json). [Startup sync](src-tauri/src/install_resources.rs) skips an already installed app version. Editing a guide in the checkout alone will not refresh that installation. At runtime, Markdown in app data under `docs/` is the source for the [rebuildable SQLite index](src/chat/docs/doc-index.ts).

Project content is local by default, but hosted models and connected tools can receive data required by a request. See [Privacy](PRIVACY.md), [Projects](install-resources/docs/mocu-projects.md), [Build](install-resources/docs/mocu-build.md) and [Triggers](install-resources/docs/mocu-triggers.md) for details.
