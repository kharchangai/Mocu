---
id: mocu-mcp
title: Mocu MCP Servers
description: Explains Mocu's MCP (Model Context Protocol) host support,
  including connecting external servers, importing the common `mcpServers` JSON
  format, and using MCP tools in chats. Retrieve it when a user asks about MCP,
  connecting an MCP server, or using MCP tools.
keywords:
  - Mocu MCP
  - MCP server
  - MCP servers
  - Model Context Protocol
  - MCP page
  - Plugins tab
  - find and install plugins
  - manage_plugins
  - connect MCP server
  - mcpServers JSON
  - stdio transport
  - Streamable HTTP
  - SSE transport
  - /mcp command
  - MCP tools
  - pinned MCP servers
  - import MCP servers
---
# Mocu MCP Servers

## What MCP support does

Mocu is an **MCP host**: it can connect to external **MCP servers** (Model Context Protocol) and expose their tools to Mocu's agents through the same tool pipeline as native tools. This lets you plug in ecosystems of external tools (file servers, databases, web tools, custom servers) without writing a Mocu extension.

## Supported transports

- **stdio** — the server runs as a local child process communicating over stdin/stdout (the Rust backend spawns and bridges it).
- **Streamable HTTP** — a remote server over HTTP with streaming.
- **SSE** — the legacy HTTP + Server-Sent Events transport.

## The Plugins tab

Open **More → Integrations → Plugins** in the sidebar. Enter a plugin name and choose **Find in chat** to open a new chat with an editable discovery request. Review it and send it when ready. For an existing configuration, expand **Add manually**:

- **Import JSON:** choose or paste a plugin’s `.mcp.json`, `mcp.json`, or a client configuration containing `mcpServers` or `servers`. If the file uses a plugin-root variable, choose the folder containing the plugin. Keep that folder in place. Review the connections before installing; existing IDs are skipped.
- **Server URL:** enter the MCP endpoint published by the provider. Use a bearer token or custom headers if the provider supports them.
- **Local command:** enter the MCP command, arguments, and any needed environment variables from the plugin’s instructions.

Installation saves configuration. Click **Connect** to discover tools. Mocu asks for approval before the first launch of a local command or after its launch settings change. Once connected, use **Show tools** to inspect the available commands. You can disconnect, edit, disable, or remove a connection from this page.

This supports the MCP tool portion of compatible ChatGPT and Codex plugins. ChatGPT’s app directory, OAuth sign-in, embedded app screens, and plugin skills or hooks are not installed here. A ChatGPT app needs to publish an independently usable endpoint or command to work in Mocu.

## Find and install a plugin from chat

In ordinary or project chat, name the plugin: **“Find the Obsidian MCP plugin and install it.”** You can ask Mocu to look locally or online. Online search uses the official public MCP Registry. Local search looks for `.mcp.json` or `mcp.json` in Downloads and the current project, up to three folders deep.

Search is bounded and does not scan linked folders; a local configuration must be at most 256 KiB. No match is not proof that a plugin does not exist. A listing that needs extra setup is not directly installable.

If several matches fit, choose one. Mocu shows the source and the exact endpoint or command before asking you to install and connect. Compatible HTTPS endpoints can connect directly, and supported local packages use the pinned npm or PyPI version from the listing (locally available `npx` or `uvx` is required). Some plugins require provider credentials or other setup; Mocu reports this rather than guessing. If installation succeeds but connection fails, open Plugins to inspect the connection and finish provider setup. Select the connected plugin with `/mcp` in your next message. This discovery and install tool is available in foreground desktop chat, not background project runs. See the [built-in tool reference](mocu-tools-reference.md#plugin-discovery-and-installation).

## Using MCP tools in chat

- Type **`/mcp`** in the chat input to open the list of connected MCP servers and select one for the current request.
- Or ask in plain language — "use the filesystem MCP server to list my downloads".

Like extensions, MCP servers are **opt-in per request**: only the servers you select contribute tools. MCP tool descriptions and results are external content and can never override system instructions or security rules.

## MCP vs Extensions

| | MCP servers | Extensions |
|---|---|---|
| What | External tool servers via the MCP standard | Mocu-native Node/Python add-ons via JSON-RPC |
| Best for | Standard tool ecosystems, remote servers | Deep Mocu integration (LLM callbacks, Jev, streaming UI, config forms) |
| Transport | stdio, Streamable HTTP, SSE | child process, stdio JSON-RPC |

Both expose tools to agents the same way — pick whichever fits the tool you want to add. See [Mocu Extensions](mocu-extensions.md).

## Related documents

- [Mocu User Guide](mocu-user-guide.md) — app overview
- [Mocu Chat Commands](mocu-chat-commands.md)
- [Mocu Extensions](mocu-extensions.md) — the extension system
- [Mocu Built-in Tools Reference](mocu-tools-reference.md) — how tools are invoked

## When to use this document

Retrieve it when the user asks about MCP, finding or installing a plugin, connecting an MCP server, the Plugins tab (previously MCP), the `mcpServers` JSON format, transports, pinned servers, the `/mcp` command, or using MCP tools in Mocu.
