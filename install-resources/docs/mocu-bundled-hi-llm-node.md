---
id: mocu-bundled-hi-llm-node
title: "Mocu extension — Hi LLM"
description: "Use for Hi LLM setup, command inputs and troubleshooting. A minimal test extension that calls the Mocu LLM and asks it to say hi."
keywords:
  - "Hi LLM"
  - "hi-llm-node"
  - "hi"
  - "agent-pipeline"
---
# Hi LLM

A minimal test extension that calls the Mocu LLM and asks it to say hi.

## Setup and use

Version 0.1 · Runtime node · Extension ID `hi-llm-node`

Install from Extensions in Integrations. For chat, select it with /extension or assign it to the saved agent.

Run hi to check host model access. The optional agent-pipeline demo needs two saved agents named Structure and Planning. Supply a short project request. The second agent receives the analysis from the first.

Permissions declared: `agents.invoke`.

## Command reference

These are command IDs. For agent calls, use only a tool actually exposed in the current request. Pass its command payload under `input` and follow the live schema. App calls may supply their own context.

### `hi` — Say hi via LLM

Asks the Mocu LLM to respond to 'hi' and returns its reply.

### `agent-pipeline` — Run Structure then Planning agents

Runs two saved user agents in sequence and passes the first result to the second.
