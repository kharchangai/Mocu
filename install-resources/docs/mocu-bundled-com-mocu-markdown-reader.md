---
id: mocu-bundled-com-mocu-markdown-reader
title: "Mocu extension — PDF & Markdown Reader"
description: "Use for PDF & Markdown Reader setup, command inputs and troubleshooting. A local PDF and Markdown reader with readable right-to-left formatting, persistent highlights, and agent-powered translation and explanations."
keywords:
  - "PDF & Markdown Reader"
  - "com.mocu.markdown-reader"
  - "translate"
  - "explain"
  - "cacheMarkdown"
  - "convertPdfToMarkdown"
---
# PDF & Markdown Reader

A local PDF and Markdown reader with readable right-to-left formatting, persistent highlights, and agent-powered translation and explanations.

## Setup and use

Version 0.1 · Runtime node · Extension ID `com.mocu.markdown-reader`

Install from Extensions in Integrations. Open PDF & Markdown Reader from Apps. For chat, select it with /extension or assign it to the saved agent.

Open the file in Apps and select a passage. Use translation for a target language and explanation for meaning. For a large PDF, prepare Markdown first and cite page numbers. If conversion fails, distinguish missing text from an empty document.

Permissions declared: `agents.invoke`.

## Command reference

These are command IDs. For agent calls, use only a tool actually exposed in the current request. Pass its command payload under `input` and follow the live schema. App calls may supply their own context.

### `translate` — Translate selected PDF or Markdown text

Translate only the selected passage from a PDF or Markdown document into the requested target language using the saved Text Translation Agent.

### `explain` — Explain selected document text simply

Explain selected PDF text using cached page context, or selected Markdown text using its nearby excerpt, with the saved PDF Markdown Simplification Agent.

### `cacheMarkdown` — Cache PDF Markdown pages

Save or verify locally extracted Markdown pages in the PDF Reader's per-document cache.

### `convertPdfToMarkdown` — Convert a PDF to Markdown files

Agent tool only: when the user asks, read a local PDF at pdfPath and convert selectable text into one numbered Markdown file per page under outputDirectory/<pdf-id>/. Returns the absolute output folder and page-file details. Does not use or change the PDF Reader app cache.
