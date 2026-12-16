---
id: mocu-bundled-telegram
title: "Mocu extension — Telegram Bridge"
description: "Use for Telegram Bridge setup, command inputs and troubleshooting. Connect a private Telegram bot to saved Mocu agents. Send and receive files as well as messages; Telegram attachments are downloaded locally and can be routed to the selected agent."
keywords:
  - "Telegram Bridge"
  - "telegram"
  - "start_bot"
  - "stop_bot"
  - "bot_status"
  - "list_agents"
  - "send_message"
  - "send_file"
---
# Telegram Bridge

Connect a private Telegram bot to saved Mocu agents. Send and receive files as well as messages; Telegram attachments are downloaded locally and can be routed to the selected agent.

## Setup and use

Version 0.1 · Runtime node >=20 · Extension ID `telegram`

Install from Extensions in Integrations. For chat, select it with /extension or assign it to the saved agent.

Configure the bot in extension settings. Verify the intended chat and check bot_status before starting a second listener. Confirm recipients and attachments before sending. Never include a bot token in a prompt, output or diagnostic.

Permissions declared: `agents.invoke`, `filesystem`.

## Settings

- `botToken` (required) — Create a bot with @BotFather and paste its token here. Keep this token secret.
- `allowedChatId` (required) — The numeric ID of your private Telegram chat (for example, ask @userinfobot). Only messages from this exact private chat are processed; group chats and all other users are ignored.
- `downloadDirectory` — Absolute local folder where incoming Telegram files are saved. Defaults to the current user's .mocu/telegram-downloads folder.

## Command reference

These are command IDs. For agent calls, use only a tool actually exposed in the current request. Pass its command payload under `input` and follow the live schema. App calls may supply their own context.

### `start_bot` — Start Telegram bot listener

Start the Telegram long-poll listener so the configured, authorized private-chat user can message saved Mocu agents. The listener continues in the background while Mocu is open. Run this after installing/configuring the extension or after restarting Mocu.

### `stop_bot` — Stop Telegram bot listener

Stop the Telegram long-poll listener without uninstalling the extension.

### `bot_status` — Telegram bot status

Check whether the Telegram listener is running and see its configured chat ID without revealing the bot token.

### `list_agents` — List saved Mocu agents

List the user's saved Mocu agents so you can choose an agent to address from Telegram.

### `send_message` — Send an agent message to Telegram

Send a message from a saved Mocu agent to the configured Telegram private chat. Include the exact saved agent name or agent ID and the message; the extension labels the Telegram message with that agent's name so the user can reply to it with /reply.

### `send_file` — Send a file to Telegram

Send a local file to the configured Telegram private chat. Input must include filePath (an absolute local file path) and the exact saved agent name or ID in agentName; optional caption adds context. Files up to 50 MB are supported.
