---
id: mocu-bundled-com-mocu-voice-test-app
title: "Mocu extension — Voice Test App"
description: "Use for Voice Test App setup, command inputs and troubleshooting. Speech testing app: record audio, convert speech to text and text to speech using the STT/TTS models configured in Mocu."
keywords:
  - "Voice Test App"
  - "com.mocu.voice-test-app"
  - "transcribe"
  - "speak"
---
# Voice Test App

Speech testing app: record audio, convert speech to text and text to speech using the STT/TTS models configured in Mocu.

## Setup and use

Version 0.1 · Runtime node · Extension ID `com.mocu.voice-test-app`

Install from Extensions in Integrations. Open Voice Test App from Apps. This extension is hidden from the chat slash menu.

Choose the STT and TTS settings first. Test a short recording with microphone permission, inspect the transcript, then test playback separately. Do not send a recording without the user’s permission.

Permissions declared: none.

## Command reference

These are command IDs. For agent calls, use only a tool actually exposed in the current request. Pass its command payload under `input` and follow the live schema. App calls may supply their own context.

### `transcribe` — Speech to Text

Converts recorded audio (base64) to text using the Mocu STT model.

### `speak` — Text to Speech

Converts input text to audio using the Mocu TTS model and returns it as base64.
