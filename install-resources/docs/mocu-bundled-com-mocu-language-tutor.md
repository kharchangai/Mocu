---
id: mocu-bundled-com-mocu-language-tutor
title: "Mocu extension — Language Tutor"
description: "Use for Language Tutor setup, command inputs and troubleshooting. English conversation and focused skill practice with a dedicated learning coach, saved challenges, and guided reviews."
keywords:
  - "Language Tutor"
  - "com.mocu.language-tutor"
  - "transcribe"
  - "newConversation"
  - "listConversations"
  - "getConversation"
  - "setConversationTopic"
  - "deleteConversation"
  - "getLearningProgress"
  - "tutor"
  - "ask-ai"
  - "speak"
---
# Language Tutor

English conversation and focused skill practice with a dedicated learning coach, saved challenges, and guided reviews.

## Setup and use

Version 0.1 · Runtime node · Extension ID `com.mocu.language-tutor`

Install from Extensions in Integrations. Open Language Tutor from Apps. This extension is hidden from the chat slash menu.

Set up speech only for voice practice. Use the existing conversation ID to continue a lesson. Use Ask AI for a question about the current screen. Do not delete a lesson to begin a new one.

Permissions declared: `agents.invoke`.

## Command reference

These are command IDs. For agent calls, use only a tool actually exposed in the current request. Pass its command payload under `input` and follow the live schema. App calls may supply their own context.

### `transcribe` — Speech to Text

Converts recorded audio (base64) to text using the Mocu STT model.

### `newConversation` — New Conversation

Creates a fresh conversation or a focused-practice session for a selected difficulty.

### `listConversations` — List Conversations

Lists saved conversations (summaries, newest first).

### `getConversation` — Get Conversation

Returns a saved conversation with all its messages.

### `setConversationTopic` — Save Conversation Topic

Saves a topic or description on one specific conversation.

### `deleteConversation` — Delete Conversation

Deletes a saved conversation file.

### `getLearningProgress` — Get Learning Progress

Returns saved grammar issues, practice streaks, and mastered items.

### `tutor` — Ask English Tutor

Routes messages to the general conversation or focused-practice coach based on the selected mode, then saves conversation turns and validated learning progress.

### `ask-ai` — Ask AI

Answer a quick English question using the active Language Tutor screen and optional pronunciation help.

### `speak` — Text to Speech

Converts input text to audio using the Mocu TTS model and returns it as base64.
