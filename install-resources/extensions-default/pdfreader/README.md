# PDF & Markdown Reader

A polished, local PDF and Markdown reader app for Mocu. It displays the **actual PDF pages** using the bundled Mozilla PDF.js renderer, preserving original text, typography, page layout, images, diagrams, tables, and equations instead of attempting to convert them into Markdown.

## Use in Mocu

Install this folder from **Extensions → Install from Folder**, then open **App → PDF Reader**. Choose a PDF or drag and drop it into the app. The document is read locally in the app, one original page at a time.

PDF reader controls and file information fade after five seconds so the page is unobstructed; move the pointer or focus the reader to reveal them again. Select text in a PDF or Markdown document and choose **Translate** to invoke the saved **Text Translation Agent**. Markdown supports structured headings, paragraphs, emphasis, lists, block quotes, tables, inline/code blocks, links, and the reader's supported LaTeX math notation. Prose direction is set automatically per block for mixed left-to-right and right-to-left scripts; code and formulae remain isolated left-to-right. Set and save the target language from **Settings**; this preference is stored in this browser on this device. Translation requires the saved agent in Mocu.

Use **Previous / Next**, enter a page number, or use the left/right arrow keys to move through the document. **Fit width**, **Fit page**, and the zoom buttons adapt the page to the available space. Text-based PDFs support text selection and copying from the page; scanned image-only PDFs still need OCR for text recognition. `Home` and `End` move to the first and last page. Use **Open file** to switch documents. For Markdown, use **Open folder** to load a folder, then navigate files with Previous/Next or PageUp/PageDown. Folder entries are sorted by relative path using natural numeric ordering. Markdown reading includes adjustable type size and soft-light, warm, and dark palettes; these preferences are saved locally. PDF processing does not upload documents or depend on internet access.

## Markdown folder reading

Choose **Open Markdown folder** on the start screen or **Folder** while reading Markdown. The app filters for `.md`, `.markdown`, `.mdown`, and `.mkdn` files, orders them by relative path, and lets you move between documents without reopening the app. Use the bottom Previous/Next controls or PageUp/PageDown. Markdown and PDF remain separate reading modes; existing highlighting, translation, and explanation work on each Markdown document.

Markdown reading offers three low-contrast color themes and adjustable 14?22 px text size. Text blocks choose their own writing direction based on the dominant script, while code and formulas stay left-to-right.

## PDF Markdown cache and explanations

When opened in Mocu, the reader extracts selectable text locally with its bundled PDF.js parser and stores one Markdown file per page in `<installed-extension-folder>/markdown-cache/<pdf-id>/1.md`, `2.md`, and so on (page numbering starts at 1). The PDF ID is derived from the normalized document title and extracted text. Existing usable page files are reused; missing, empty, invalid-UTF-8, or unreadable pages are regenerated. The original PDF remains the displayed document.

For PDFs, the `explain` action passes selected text, PDF ID, page count, and cache folder to the saved **PDF Markdown Simplification Agent**, which searches cached pages. For Markdown files, it passes the selected text and nearby excerpt from the open local document as context; explanation output is rendered as Markdown in either case. PDF and Markdown highlights are saved locally and can be toggled off by selecting the same passage again. Create that agent in Mocu's Agents page if it is not already present. MarkItDown itself is a Python library/CLI; this Node extension instead turns PDF.js's locally extracted text into Markdown, without converting visual layout, images, or scanned-page OCR. The cache is local to this extension installation and is removed if the extension installation is removed.

## Agent PDF-to-Markdown tool

The separate `convertPdfToMarkdown` extension command is an agent-facing tool, not a reader button or part of the existing automatic cache. When asked by the user, an agent can pass an absolute local `pdfPath` and an absolute `outputDirectory`. The extension reads the PDF locally with its bundled PDF.js parser and writes one numbered Markdown file per page into `<outputDirectory>/<sha256-pdf-id>/` (for example, `1.md`, `2.md`). It returns the PDF ID, output folder, page count, and saved/reused page numbers. Repeated conversions of the same PDF into the same destination reuse intact page files; the current reader cache and its behavior are unchanged. Scanned pages without selectable text receive a notice rather than OCR. PDFs are limited to 100 MB.

## Requirements and limits

The interface uses the bundled Mozilla PDF.js 6.4.299 module, worker, CMaps, and standard fonts under `ui/vendor/pdfjs/`. Each original PDF page is drawn at its native scale and overlaid with PDF.js's selectable text layer, so text can be selected and copied while images, diagrams, tables, and equations remain in their original positions. It does not need Python packages, a runtime command, network-loaded libraries, or OCR software. PDFs are limited to 100 MB. Password-protected PDFs must be unlocked before opening; scanned image-only PDFs display as original pages but require OCR for selectable text.

## Tests

With Node.js available, run:

```powershell
node tests/ui-smoke.mjs
node tests/pdfjs-smoke.mjs
```

The UI test checks the app script's JavaScript syntax, required interface and controls, selector references, bundled PDF.js resources, the native PDF file picker, and selectable text-layer hooks. The PDF.js test loads the bundled parser and worker against the included fixture PDF.

## Bundled dependency

The Mozilla PDF.js 6.4.299 distribution is provided under Apache License 2.0. Its CMaps and standard-font assets are bundled alongside the local worker.
