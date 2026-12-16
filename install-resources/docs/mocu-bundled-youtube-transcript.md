---
id: mocu-bundled-youtube-transcript
title: "Mocu extension — YouTube Transcript"
description: "Use for YouTube Transcript setup, command inputs and troubleshooting. Fetches manually-created or automatic YouTube subtitles with yt-dlp (without downloading the video), saves a timestamped transcript to a text file, and returns only its path to the calling agent."
keywords:
  - "YouTube Transcript"
  - "youtube-transcript"
  - "get_transcript"
---
# YouTube Transcript

Fetches manually-created or automatic YouTube subtitles with yt-dlp (without downloading the video), saves a timestamped transcript to a text file, and returns only its path to the calling agent.

## Setup and use

Version 0.1 · Runtime node >=20 · Extension ID `youtube-transcript`

Install from Extensions in Integrations. For chat, select it with /extension or assign it to the saved agent.

Install yt-dlp or set ytDlpPath. Provide a video URL and preferred languages. Read the returned text path in sections and cite timestamps. If captions are unavailable, report that limitation instead of reconstructing speech from the title.

Permissions declared: `filesystem`, `shell`.

## Settings

- `transcriptDirectory` — Optional. Directory where full transcript files are saved. Defaults to ~/.mocu/youtube-transcripts.
- `ytDlpPath` — Optional. Leave blank to use yt-dlp from PATH; on Windows you can enter the full path to yt-dlp.exe.

## Command reference

These are command IDs. For agent calls, use only a tool actually exposed in the current request. Pass its command payload under `input` and follow the live schema. App calls may supply their own context.

### `get_transcript` — Get YouTube transcript

Retrieve timestamped subtitles from a YouTube URL/video ID (or a prompt containing one). Optional language/languages input such as 'fa,en'; prefers a matching manually-created subtitle before automatic captions. Saves the full transcript as a text file and returns only its path so the agent can read relevant sections as needed.
