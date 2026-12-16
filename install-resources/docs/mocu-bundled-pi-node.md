---
id: mocu-bundled-pi-node
title: "Mocu extension — Pi Agent"
description: "Use for Pi Agent setup, command inputs and troubleshooting. Embeds a persistent pi coding-agent session with live Mocu chat controls for steering, pausing and resuming tasks."
keywords:
  - "Pi Agent"
  - "pi-node"
  - "ask"
  - "reset"
  - "status"
---
# Pi Agent

Embeds a persistent pi coding-agent session with live Mocu chat controls for steering, pausing and resuming tasks.

## Setup and use

Version 0.1 · Runtime node >=20 · Extension ID `pi-node`

Install from Extensions in Integrations. For chat, select it with /extension or assign it to the saved agent.

Check status first. Send one scoped task with the intended working directory. Review the result and changed files before continuing. Reset only when the user wants to clear the session.

Permissions declared: `filesystem`, `shell`.

## Command reference

These are command IDs. For agent calls, use only a tool actually exposed in the current request. Pass its command payload under `input` and follow the live schema. App calls may supply their own context.

### `ask` — Ask pi

Run pi with live progress; steer it, stop and resume the same task, or cancel from Mocu chat.

### `reset` — Reset pi session

Dispose the current pi session so the next 'ask' starts fresh.

### `status` — Pi session status

Shows whether a pi session is active, its cwd, model and thinking level.
