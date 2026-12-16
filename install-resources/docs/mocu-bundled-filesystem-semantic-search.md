---
id: mocu-bundled-filesystem-semantic-search
title: "Mocu extension — Filesystem Semantic Search"
description: "Use for Filesystem Semantic Search setup, command inputs and troubleshooting. Searches files with regex and then filters matching text semantically with Jev."
keywords:
  - "Filesystem Semantic Search"
  - "filesystem-semantic-search"
  - "search_files"
---
# Filesystem Semantic Search

Searches files with regex and then filters matching text semantically with Jev.

## Setup and use

Version 0.1 · Runtime node >=20 · Extension ID `filesystem-semantic-search`

Install from Extensions in Integrations. For chat, select it with /extension or assign it to the saved agent.

Choose an absolute folder and narrow file extensions. Use short regex fragments to gather candidates and a natural-language query for Jev. If results are empty, check the patterns and Jev configuration before lowering the threshold.

Permissions declared: `filesystem`.

## Command reference

These are command IDs. For agent calls, use only a tool actually exposed in the current request. Pass its command payload under `input` and follow the live schema. App calls may supply their own context.

### `search_files` — Search files semantically

Use this command when the user asks to find relevant content inside files. Input must be an object with: folder (absolute folder path), query (natural-language description of what the agent is looking for), patterns (a non-empty array of JavaScript regular-expression strings used only to generate search candidates), extensions (a non-empty array of file extensions such as ['.txt', '.md']), optional threshold (a number from 0 to 1, default 0.6), and optional batch_size (an integer from 1 to 32, default 32). Example: {"folder":"E:\\news","query":"Find English text about stocks","patterns":[".*[sS][tT][oO][cC][kK].*"],"extensions":[".txt"],"threshold":0.6}. Use broad regex patterns for candidate generation and use query for semantic relevance. Do not put the entire natural-language request directly into patterns. The command returns only passages judged relevant by Jev, including file path, file name, text, line range, and relevance score.
