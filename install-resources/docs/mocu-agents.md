---
id: mocu-agents
title: Mocu Agents
description: Explains Mocu’s saved specialist agents, how to create and manage
  them, how chat and extensions invoke them, and how they relate to skills,
  extensions, MCP, and scheduled runs. Retrieve it for questions about saved
  agents, delegation, agent tools, extension SDK access, or scheduling.
keywords:
  - Mocu agents
  - saved agent
  - specialist agent
  - create an agent
  - create_agent
  - /agent command
  - agent tools
  - agent skills
  - sub-agents
  - delegate to agent
  - update_agent
  - list_agents
  - extension agents API
  - agents.invoke
  - schedule agent run
---
# Mocu Agents

For task examples and tool selection see [Task recipes](mocu-task-recipes.md). Find extension commands, apps and saved specialists in [Bundled resources](mocu-bundled-resources.md). For ChatGPT plan and API routing see [Settings](mocu-settings.md).

## What an agent is

A **saved specialist agent** is a reusable AI persona defined once and invoked from chat or, with permission, from an extension. Each agent has a definition with these fields:

- **agentName** — the agent’s exact name, used to select it.
- **description** — a short summary of what it does.
- **mainInstruction** — the system instruction that defines its behavior.
- **tools** — the exact built-in, extension, or MCP tool names it may use.
- **skills** — skills bound to the agent.
- **agents** — other saved agents it can delegate to; these are its sub-agents.
- **extensions** — extensions enabled for it.
- **llm** — an optional specific model. An empty value means the default model.
- **buildSystemIds** — optional exact saved Build workflow IDs this agent may call. An explicit empty list grants no workflow access.

Agents are stored under Mocu’s app-data `agents` folder and listed on the **Agents** page in the sidebar. Users can create, edit, and delete agents there.

## Using and delegating to agents in chat

- Type **`/agent`** in the chat input to reference a saved agent. Mocu uses the full request to decide whether to discuss, inspect, update, or delegate work to that agent.
- You can also ask in natural language, for example, “Ask my Code Reviewer agent to look at this.”
- Agents do **not** run autonomously in chat. They are offered to the model as callable tools, and the model invokes an agent when the request matches.

Chat’s `/agent` tool is separate from the extension SDK APIs for discovering and invoking saved agents.

In the current development checkout, a local saved agent can list or run its authorized workflows through `use_build_system`. When the caller supplies a workflow selection, the permitted IDs are its intersection with the saved list (or the caller's selection if the saved list is absent). If both are absent, the runner exposes no callable workflows. `inspect_build_run` can inspect the enclosing workflow's history during a step, or permitted workflow history for a standalone agent. To attach a workflow on the canvas or grant package references, see [Build](mocu-build.md#reuse-a-saved-workflow).

## Creating and managing agents from chat

When asked, the assistant can use agent-management tools:

- **“Create an agent that …”** — the assistant first composes a complete, self-contained specification of the requested agent (role, scope, workflow, constraints, capabilities, and outputs), then passes that specification—not the raw user message—to `create_agent`. The tool selects exact supported tool names for the specified capabilities, builds the structured definition, and saves it.
- **“Show my agents”** — `list_agents` lists saved agents and summaries.
- **“Read the agent ‘Writer’”** — `read_agent` returns the agent’s full definition.
- **“Update the agent ‘Writer’ to …”** — `update_agent` changes only the requested fields; omitted fields are preserved.

Do not modify a saved agent unless the user explicitly asks. Saved agents are created and managed on the **Agents** page or through chat agent-creation tools; extension agent APIs do not create or manage saved agents.

## Invoking saved agents from extensions

Extensions can discover and invoke a user’s saved agents through the extension SDK, separately from chat’s `/agent` tool. The extension must declare the **`agents.invoke`** manifest permission.

The host provides these extension commands:

- **`mocu.agents.list`** returns only public descriptors in the form `{id, name, description}`.
- **`mocu.agents.run`** accepts `{agentId, input}` and, after the run completes, returns `{agentId, name, text}`.

An invocation fails if the agent ID or input is empty. An extension cannot choose an arbitrary project path for an agent run.

In extension command handlers, use the SDK methods below:

- **Node:** `extension.agents.list()` and `extension.agents.run({agentId, input})`
- **Python:** `extension.agents.list()` and `extension.agents.run(agent_id, input)`

For an extension App UI, invoke a manifest-declared command through `window.mocu.extension.execute(...)`; that backend command can then call the agent API. The browser UI SDK does not expose `agents` directly.

See [Mocu Extension App UI and Development](mocu-extension-app-ui.md) for manifest, iframe sandbox, SDK, and sample details.

## Agents and scheduling

A scheduled item of kind `agent` runs one saved agent automatically at a set time with a given input. For example: “Every morning at 8, run my News Analyzer agent with ‘summarize today’s tech news’.”

See [Mocu Schedule](mocu-schedule.md) for scheduled agent runs.

## Agents vs. skills, extensions, and MCP

| Resource | Role |
|---|---|
| **Agent** | A persona with its own instructions, tools, skills, sub-agents, and model. Users delegate requests to it. |
| **Skill** | Reusable instructions loaded on demand to guide a task. |
| **Extension** | Adds new tools (a program) the agent can call. An extension with `agents.invoke` permission can also discover and invoke saved agents through the extension SDK. |
| **MCP server** | Provides external tools via the MCP standard. |

An agent can combine these resources: it has its own tools, bound skills, enabled extensions, and can use selected MCP servers.

## Related documents

- [Mocu User Guide](mocu-user-guide.md) — app overview
- [Mocu Chat Commands](mocu-chat-commands.md)
- [Mocu Skills](mocu-skills.md) — skills bound to agents
- [Mocu Extensions](mocu-extensions.md) — extensions enabled for agents
- [Mocu Extension App UI and Development](mocu-extension-app-ui.md) — extension manifests, iframe sandbox, SDK, and examples
- [Mocu MCP Servers](mocu-mcp.md) — MCP tools for agents
- [Mocu Schedule](mocu-schedule.md) — scheduled agent runs
- [Mocu Built-in Tools Reference](mocu-tools-reference.md) — agent-management tools

## When to use this document

Retrieve this document when a user asks what Mocu agents are, how to create, edit, delete, or delegate to a saved agent, how chat or extension agent invocation works, how extension permissions and SDK methods work, how agents relate to skills, extensions, or MCP, or how to schedule an agent run.
