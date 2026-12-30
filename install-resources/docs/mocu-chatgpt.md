---
id: mocu-chatgpt
title: Mocu plugin for ChatGPT
description: Connect ChatGPT Desktop directly to Mocu, or use a private MCP tunnel for cloud chats.
keywords: [ChatGPT, plugin, MCP, tunnel, desktop CLI]
---
# Mocu plugin for ChatGPT

The plugin can invoke every command advertised by your running [Mocu Desktop CLI](mocu-desktop-cli.md). It reads the catalog at runtime, so the bridge does not need a new build for commands added to Mocu. The same argument requirements and desktop approval prompts apply.

For other apps, use the [local MCP configuration](mocu-desktop-cli.md#connect-another-app-with-mcp).

## Install from ChatGPT Desktop

1. Keep Mocu running. With Node.js 22+ on your PATH and the repository dependencies installed, run `npm run chatgpt:build` from the Mocu checkout. This bundles the bridge and its JavaScript dependencies into the local plugin.
2. Open the Mocu checkout as a project in the official ChatGPT desktop app, then restart ChatGPT so it reloads the repository's plugin source.
3. In **Plugins**, select the **Mocu Local** source and choose **Mocu → Install**. In a thread that runs locally, select or mention Mocu and ask it to list the available commands.

The local MCP bridge uses stdio and opens no network listener of its own. It connects to Mocu's existing authenticated loopback session under the same operating system account and needs no tunnel or OpenAI API key for the bridge itself. If you want to use Mocu in a cloud chat, use the private tunnel instead. Mocu Local is a repository source; it is not a published entry in the public Plugins Directory.

## Connect a private tunnel

1. On the machine running Mocu, leave Mocu open and finish its first-run setup. From a source checkout with Node.js 22+ and dependencies installed, run `npm run chatgpt:build`.
2. Follow the [OpenAI Secure MCP Tunnel guide](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) to obtain `tunnel-client`, a tunnel ID and a runtime API key. Associate the tunnel with the ChatGPT workspace that will use it. Run the client under the same operating system account as Mocu, with Node on its PATH. Keep the checkout and its dependencies available while the tunnel runs.
3. Configure the tunnel's stdio profile. For example, from the repository root in PowerShell, replacing the tunnel ID:

   ```powershell
   $bridgePath = (Resolve-Path plugins/mocu/dist/bridge.cjs).Path.Replace('\', '/')
   $upstream = 'node "' + $bridgePath + '"'
   tunnel-client init --sample sample_mcp_stdio_local --profile mocu --tunnel-id tunnel_REPLACE_ME --mcp-command $upstream
   tunnel-client doctor --profile mocu --explain
   tunnel-client run --profile mocu
   ```

   Configure the client with its runtime API key as described in the OpenAI guide. If the path contains spaces, verify that the generated stdio profile passes the full path as a single argument. Keep the key out of the upstream command.
4. In ChatGPT, open **Plugins → + → Add custom MCP server**. Under **Connection**, select **Tunnel**, choose the tunnel, name the plugin **Mocu**, and create it. This bridge does not implement application OAuth; for an exclusive private tunnel, select **No authentication** at the MCP server layer. Tunnel associations and ChatGPT workspace permissions still apply. Keep the plugin private to the account authorized to access this Mocu profile.
5. Select the plugin in a chat and ask “Ask Mocu to list my saved Build workflows.” Keep Mocu and the tunnel client running while you use it.

## Use Mocu commands

- `mocu_commands` lists names and descriptions. Pass an exact name such as `system.run` to receive that command's JSON input schema.
- `mocu_run` takes a command name and optional `args` object, such as `{"command":"system.list"}`. For a returned local Build run ID, use `{"command":"run.get","args":{"id":"<run ID>"}}`; for a general desktop operation use `job.get` with its ID.

ChatGPT treats the general runner as a write tool and may ask for confirmation even if the chosen command only reads data. A command schema that requires `confirm: true` is not a grant of permission; approve the specific action first. Existing interactive desktop confirmations still apply. All plugin users share the local Mocu profile: a caller can read and change anything its Desktop CLI permits. Tool results go back to ChatGPT. If a write times out, check the current state before retrying.
