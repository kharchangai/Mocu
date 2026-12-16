---
id: mocu-bundled-com-mocu-apps-news-reader
title: "Mocu extension — News"
description: "Use for News setup, command inputs and troubleshooting. Read stories from the latest date-named folder in a user-approved news archive."
keywords:
  - "News"
  - "com.mocu.apps.news-reader"
  - "translate"
  - "entities"
  - "ask-news-agent"
  - "summarize"
  - "match-topics"
---
# News

Read stories from the latest date-named folder in a user-approved news archive.

## Setup and use

Version 0.1 · Runtime node · Extension ID `com.mocu.apps.news-reader`

Install from Extensions in Integrations. Open News from Apps. This extension is hidden from the chat slash menu.

Choose an archive in the News app and approve its folder access. Open a story before asking a question. Supply the story text, title and question to ask-news-agent. Use the saved News Response Assistant. Separate article claims from external verification.

Permissions declared: `filesystem.read`, `filesystem.write`, `agents.invoke`.

## Command reference

These are command IDs. For agent calls, use only a tool actually exposed in the current request. Pass its command payload under `input` and follow the live schema. App calls may supply their own context.

### `translate` — Translate selected news text

Translate selected text into Persian using Mocu's configured language model.

### `entities` — Companies, precious metals, countries & currencies

Find companies, precious metals, countries, and currencies mentioned in the open news story.

### `ask-news-agent` — Ask the News Response Assistant

Answer a question about the open story using the saved News Response Assistant agent.

### `summarize` — Summarize news story in English

Summarize the key points and important financial information from the open news story using Mocu's configured Summarize model.

### `match-topics` — Match saved news topics

Find saved watchlist topics discussed in a news story and its paragraphs.
