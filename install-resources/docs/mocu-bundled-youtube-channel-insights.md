---
id: mocu-bundled-youtube-channel-insights
title: "Mocu extension — YouTube Channel Insights"
description: "Use for YouTube Channel Insights setup, command inputs and troubleshooting. Reads your own YouTube channel through the YouTube Data API v3: channel stats, video lists, single-video details, and aggregate channel analysis."
keywords:
  - "YouTube Channel Insights"
  - "youtube-channel-insights"
  - "get_channel_info"
  - "list_channel_videos"
  - "get_video_details"
  - "analyze_channel"
---
# YouTube Channel Insights

Reads your own YouTube channel through the YouTube Data API v3: channel stats, video lists, single-video details, and aggregate channel analysis.

## Setup and use

Version 0.1 · Runtime node >=20 · Extension ID `youtube-channel-insights`

Install from Extensions in Integrations. For chat, select it with /extension or assign it to the saved agent.

Start with channel information. List a bounded sample of videos, inspect the relevant details and state the sample size and date range before comparing engagement. Use YouTube Transcript for spoken content.

Permissions declared: `network`.

## Settings

- `apiKey` (required) — Your Google API key with YouTube Data API v3 enabled. Stored by Mocu and sent only to the YouTube API.
- `channelId` (required) — Your channel ID (starts with UC) or handle (for example @yourname).

## Command reference

These are command IDs. For agent calls, use only a tool actually exposed in the current request. Pass its command payload under `input` and follow the live schema. App calls may supply their own context.

### `get_channel_info` — Get channel info

Returns the channel's title, description, URL, subscriber count (null if hidden), total video count, and total view count.

### `list_channel_videos` — List channel videos

Returns recent videos with title, publish date, URL, duration, views, likes, comments, and engagement rate. Input: { maxResults?: 1-200, default 20; sortBy?: "date" | "views", default "date" }. With sortBy "views", only the most recent maxResults videos are ranked.

### `get_video_details` — Get video details

Returns full details for one video: stats, description, tags, category, and definition. Input: a YouTube video URL or 11-character video ID.

### `analyze_channel` — Analyze channel

Returns channel info plus aggregate statistics over the most recent videos: average and median views, average engagement rate, average duration, Shorts count, upload frequency, and top videos by views. Input: { sampleSize?: 1-200, default 50 }.
