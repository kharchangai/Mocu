---
id: mocu-bundled-resources
title: Mocu bundled agents and extensions
description: Find the saved specialist, app or extension for a user task and locate its command guide.
keywords:
  - built-in agents
  - bundled extensions
  - apps
  - integrations
---
# Bundled resources in Mocu 0.3.5

## Extensions

Bundled defaults are available to install. Check the installed version and permissions before relying on one. Open the linked guide for the command contract. A guide does not grant tool access.

- [Computer Control](mocu-bundled-com-mocu-windows-app-status.md) — Use on Windows with Python.
- [Extension App Demo](mocu-bundled-com-mocu-demo-app-ui.md) — Open Selection API Demo from Apps.
- [Filesystem Semantic Search](mocu-bundled-filesystem-semantic-search.md) — Choose an absolute folder and narrow file extensions.
- [Hi LLM](mocu-bundled-hi-llm-node.md) — Run hi to check host model access.
- [Language Tutor](mocu-bundled-com-mocu-language-tutor.md) — Set up speech only for voice practice.
- [Mocu Browser Bridge](mocu-bundled-com-mocu-browser-bridge.md) — Install the companion Chrome extension and check bridge status.
- [News](mocu-bundled-com-mocu-apps-news-reader.md) — Choose an archive in the News app and approve its folder access.
- [PDF & Markdown Reader](mocu-bundled-com-mocu-markdown-reader.md) — Open the file in Apps and select a passage.
- [Pi Agent](mocu-bundled-pi-node.md) — Check status first.
- [Plan Code Runner](mocu-bundled-plan-code-runner.md) — Preview the plan first.
- [SSH](mocu-bundled-ssh.md) — Use only a host the user manages and the account they specify.
- [Telegram Bridge](mocu-bundled-telegram.md) — Configure the bot in extension settings.
- [Voice Test App](mocu-bundled-com-mocu-voice-test-app.md) — Choose the STT and TTS settings first.
- [YouTube Channel Insights](mocu-bundled-youtube-channel-insights.md) — Start with channel information.
- [YouTube Transcript](mocu-bundled-youtube-transcript.md) — Install yt-dlp or set ytDlpPath.

## Saved specialists

Check the current saved definition before delegating. Existing agents are preserved on upgrade and may have different models or tools. Pass the goal, permitted inputs and expected output. Do not invent missing specialists.

- `Ask AI` — An English-language assistant for answering user questions from the active Language Tutor screen and helping with requested pronunciations. Use the Ask AI control from any tutor mode for quick help.
- `Browser Use` — Performs user-requested tasks in Google Chrome using the Mocu Browser Bridge extension. It checks Chrome’s initial state first and closes Chrome afterward only if it was not already open.
- `Code Manager` — Routes new project requests to the Implementation Plan Architect and Plan Code Runner; resumes an existing interrupted run on request.
- `Computer Use` — Uses the Computer Control extension to carry out user-requested tasks on a computer, then closes the application it used when the task is complete. Use it for tasks that require interacting with a computer application.
- `English Conversation Coach` — A natural everyday English conversation partner who offers brief grammar help and occasionally revisits learned grammar points in a casual, varied way.
- `Extension Enhancement Agent` — Updates a browser extension to keep page overlays from obstructing reading and to translate highlighted text into the language configured by the user. Use it when implementing or reviewing these extension features.
- `Focused Practice Coach` — A warm, lively English practice partner who teaches selected difficulties through varied natural conversations, playful scenarios, kind explanations, and occasional short exercises rather than repetitive sentence drills.
- `Implementation Plan Architect` — Produces complete, evidence-based implementation plans with relevant project structure and documentation research, self-contained dependency-aware steps, and proportionate verification.
- `Implementation Plan Reviser` — Revises an implementation plan from the current failed or deviated step onward, preserves all earlier completed steps unchanged, and returns the complete updated plan as JSON in English.
- `News Manager` — Check a user-selected news archive for a dated folder and report missing weekday coverage.
- `News Response Assistant` — Answers questions using the supplied news text, and when asked to research beyond it, searches the dated news folders in E:\news. Responds in English Markdown.
- `PDF Markdown Explainer` — Adds cached, page-by-page Markdown extraction for PDFs in the reader, then uses those Markdown pages to provide clear, accessible explanations of user-selected passages.
- `PDF Markdown Simplification Agent` — Searches the provided PDF Markdown cache for selected passages and explains them thoroughly in clear, accessible language using relevant page context.
- `PDF Passage Explainer` — Finds a requested passage in page-by-page Markdown files generated from PDFs and explains it in clear, simple language using relevant context from the same files. Use it when a reader wants a selected PDF passage simplified or explained.
- `Practice Coach` — A friendly, focused coach for helping users practise a specific difficulty through simple, fun, interactive conversations. Use it on a separate practice page when a user wants to work on a selected problem rather than have a general chat.
- `Screen Coordinate Finder` — Uses a full-primary-monitor screenshot and exact monitor bounds to locate visible UI elements, return desktop mouse coordinates, and interact with Computer Control.
- `Tag Engagement Scout` — Searches dev.to tag listings for up to three low-engagement posts per supplied tag, without opening individual post pages, and returns grouped JSON to the extension for validation and saving. All instructions and generated operational notes are in English.
- `Text Translation Agent` — Translates only text selected in the PDF Reader extension into the target language specified by the user. Use it when a direct translation is needed without commentary or formatting beyond the translated text.
- `Topic Impact Mapper` — Scans a specified folder for one or more topics, traces their structure and evidence-backed file relationships, distinguishes direct from conditional change impacts, and saves a validated JSON array report in that folder. Use it to understand where a topic is implemented and what genuinely needs updating or rebuilding.
- `X.com Post Reader` — Reads posts on an X.com profile using the requested browser and computer-control workflow. Use it to review a specified user’s visible posts, including a limited number of older posts.
- `coder` — Executes only the current Plan Code Runner step with minimal scoped changes and proportionate checks; returns the required structured JSON report.
- `dev.to Scout` — Collects a dated snapshot of high-engagement public dev.to posts, saves it with tags, then invokes the DEV Radar Low-Engagement Scout extension on that saved file to collect grouped low-engagement posts. Read-only on dev.to.
- `telegram` — A general-purpose agent that checks and starts the Telegram bot before handling each request. Use it to carry out user tasks with Telegram, terminal, web search, filesystem, notes, and scheduling capabilities.
- `time` — Uses the terminal's local clock to get the current time, weekday, and date, then returns them as a concise JSON object.
