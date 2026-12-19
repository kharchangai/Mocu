---
id: mocu-reader-markdown-math
title: Read equations in Markdown
description: Open Markdown with inline or displayed equations in the bundled PDF and Markdown Reader.
keywords:
  - PDF and Markdown Reader
  - equations
  - inline math
  - TeX
---
# Read equations in Markdown

Open **Apps** and choose **PDF & Markdown Reader**, then open a Markdown file that contains equations. The reader formats supported TeX notation in the Markdown text. It can show subscripts, superscripts, fractions, roots, and Greek letters. Equations read left to right, even inside right-to-left prose.

- For an equation inside a sentence, use `\(t_q > t_N\)` or `$x^2$`.
- For a displayed equation, use `\[\frac{x^2}{\sqrt{y}}\]` or `$$ … $$`.
- If a dollar sign in Markdown is meant as currency and is being interpreted as math, escape it as `\$`.

This is a renderer for supported notation in Markdown, not a full LaTeX engine or a way to extract equations from scanned PDF pages. It requires a version of the Reader with math support. See [PDF & Markdown Reader](mocu-bundled-com-mocu-markdown-reader.md) for setup.
