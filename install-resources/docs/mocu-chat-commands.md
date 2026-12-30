---
id: mocu-chat-commands
title: Mocu Chat Commands
description: Covers slash commands, chat resources and built-in tools.
keywords:
  - Mocu chat commands
  - slash commands
  - command menu
  - normal chat
  - project chat
  - /system
  - /skill
  - /extension
  - /agent
  - /mcp
  - project memory
---
# Mocu Chat Commands

For task examples and tool selection see [Task recipes](mocu-task-recipes.md). Find extension commands, apps and saved specialists in [Bundled resources](mocu-bundled-resources.md). For ChatGPT plan and API routing see [Settings](mocu-settings.md).

## The chat input

The chat input is where you talk to Mocu. Besides plain text, it supports:

- **Slash commands:** Type `/` to reveal the commands available in the current chat.
- **Mentions and resource menus:** Attach files from the active project, or toggle skills, extensions, MCP servers, and agents for the current message from the input toolbar menus.
- **Model and effort selectors:** Choose which configured model tier answers and how much reasoning effort to use.

## Slash commands and chat context

The command menu is context-specific. The menu revealed by typing `/` is the authoritative source for what is available in the current chat.

| Chat type | Available commands |
|-----------|--------------------|
| Normal chat | `/skill`, `/extension`, `/agent`, `/system`, `/mcp` |
| Project chat | `/skill`, `/extension`, `/agent`, `/system`, `/mcp` |

The resource commands work as follows:

| Command | What it does |
|---------|--------------|
| `/skill` | Opens your saved skills. Selecting one attaches it to the message so Mocu follows its instructions. |
| `/extension` | Opens your installed extensions. Selecting one exposes that extension’s tools for the request. |
| `/system` | Choose a saved Build system for this message. Ask Mocu to run it and supply any input. |
| `/agent` | References a saved specialist agent. Mocu decides whether to use it based on your request. |
| `/mcp` | Opens your connected MCP servers. Selecting one exposes that server’s tools for the request. |

Use **Tools** to search and pin resources for this chat. The number beside **Tools** shows how many are active. Open **Tools → Active** to review or turn them off, including resources that are no longer installed. Selecting a system does not run it automatically.

Use **+** to open Commands, reference project files, or attach images when available. You can also type `/` or `@` directly in the message box.

In a project, type `@` to browse files or type part of a filename to search subfolders. Use the arrow keys to navigate, Enter to insert a reference and Escape to dismiss the list.

Use separate `/agent` mentions to select one or more saved agents for the current message, even if they aren't pinned. In project chat, **Tools → Agents** also lets you keep specialists available across messages. The project assistant loads these selections and decides from your request whether to delegate, inspect, or discuss an agent. Agents can work in the background while Mocu continues independent steps. Mocu waits for results before dependent work or the final answer.

Main tool calls appear in the conversation. Expand a row to inspect the input and output. The Agents panel shows delegated work. Select an agent to inspect its assignment, updates, tool calls and result. On smaller screens, open a run from its agent chip in the conversation.

## Built-in tools need no command

Mocu agents can use built-in tools without a slash command. These include file tools (`read_file`, `write_file`, `edit_file`, `find_file`), `terminal_executor`, `perplexity_search` for web search, `desktop_vision_action` to look at your screen, `text_to_speech` and `speech_control`, `load_skill`, `schedule_action`, `create_agent`, `list_agents`, `read_agent`, `update_agent`, and knowledge-document and note tools.

Ask for these capabilities in plain language—for example, “read this file,” “run this command,” “search the web,” or “remind me tomorrow at 9.” The agent can select the appropriate built-in tool. Slash commands are for selecting skills, extensions, systems, MCP servers or saved agents. Built-in capabilities work without slash commands.

See [Mocu Built-in Tools Reference](mocu-tools-reference.md) for the full tool list and parameters.

## Related documents

- [Mocu User Guide](mocu-user-guide.md) — overview of the app and its pages
- [Mocu Projects](mocu-projects.md) — project chat, project memory
- [Mocu Skills](mocu-skills.md) — `/skill` and the Skills page
- [Mocu Extensions](mocu-extensions.md) — `/extension` and the Extensions page
- [Mocu MCP Servers](mocu-mcp.md) — `/mcp` and the Plugins tab
- [Mocu Agents](mocu-agents.md) — `/agent` and the Agents page
- [Mocu Built-in Tools Reference](mocu-tools-reference.md) — agent tools and parameters

## When to use this document

Use this guide for questions about the chat menu, selecting resources and using tools.
