import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../ui/index.html", import.meta.url), "utf8");
const scriptMatch = html.match(/<script\s+src="\.\/reader\.js"><\/script>/);
assert.ok(scriptMatch, "the app loads its self-hosted local reader script");
const script = await readFile(new URL("../ui/reader.js", import.meta.url), "utf8");
new vm.Script(script, { filename: "reader.js" });
assert.match(script, /^\s*loadTargetLanguage\(\);\s*$/m, "saved translation settings are loaded when the reader starts");
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, "HTML element IDs are unique");
const actualIds = new Set(ids);
for (const match of script.matchAll(/\$\("#([^"\s>]+)/g)) {
  assert.ok(actualIds.has(match[1]), `UI code selector #${match[1]} refers to an existing element`);
}
for (const id of [
  "pdf-canvas", "pdf-page", "text-layer", "highlight-layer", "highlight-selection", "selection-action", "page-number", "page-count", "previous", "next", "zoom-in",
  "zoom-out", "fit-page", "open-another",
]) {
  assert.ok(actualIds.has(id), `reader includes ${id}`);
}
assert.match(html, /type="file" accept="application\/pdf,\.pdf,text\/markdown,\.md,\.markdown,text\/plain"/, "the app opens PDFs and Markdown using its native file picker");
assert.ok(actualIds.has("markdown-content"), "reader includes its rendered Markdown document surface");
assert.ok(actualIds.has("page-stage"), "reader keeps a separate PDF page surface");
assert.match(html, /\.markdown-document \{[^}]*font-size:[^}]*line-height:[^}]*text-align:\s*start/, "Markdown has a readable document style");
assert.match(html, /\.shell\.markdown-reading \.reader \{[^}]*height:\s*auto;\s*flex:\s*1 1 auto;[^}]*overflow:\s*hidden;/, "Markdown reading mode fills the app window without collapsing the reader");
assert.match(html, /\.markdown-document \{[^}]*text-align:\s*start/, "Markdown prose follows its detected text direction");
assert.match(html, /id="highlight-selection"/, "Markdown and PDF share the selection highlight action");
assert.match(script, /file\.arrayBuffer\(\)/, "PDF input is read as binary data locally");
assert.match(script, /pdf\.worker\.min\.mjs/, "the bundled PDF.js worker is configured");
assert.match(script, /new pdfjsLib\.TextLayer/, "PDF text is rendered in a selectable overlay over the page canvas");
assert.match(script, /page\.getTextContent\(\)/, "selectable text comes from the PDF page text content");
assert.match(script, /extractPdfPageText\(content\)/, "PDF.js extracted page text is converted into per-page Markdown content");
assert.match(script, /ensureMarkdownCache\(activePdfId, loadedDocument\.numPages/, "each opened PDF is cached by its stable ID");
assert.match(script, /pdfId: activePdfId, pageCount: pdfDocument\.numPages/, "the explain action identifies its PDF Markdown cache");
assert.match(html, /user-select:\s*text/, "text layer allows users to select and copy text");
assert.match(script, /cMapUrl/, "bundled PDF character maps are configured");
assert.match(html, /\.shell\.reading \.reader-body\s*\{[^}]*position:\s*absolute;\s*inset:\s*0;/, "the reader viewport expands to the full window after opening a PDF");
assert.match(html, /\.shell\.reading \.reader-actions\s*\{[^}]*pointer-events:\s*auto;/, "reader tools float above the page without reserving document space");
assert.match(html, /\.shell\.reading \.page-controls\s*\{[^}]*pointer-events:\s*auto;/, "page navigation controls float over the page");
assert.match(script, /shell\.classList\.add\("reading"\)/, "full-screen reading mode activates after a document opens");
assert.match(script, /fitWholePage = true;/, "new PDFs open initially fitted to the complete page");
const documentAssignment = script.indexOf("pdfDocument = loadedDocument;");
const documentIdentity = script.indexOf("const identity = await identifyPdf(loadedDocument, file, sequence);");
const firstResumeRender = script.indexOf("await renderPage(currentPage, { scrollTop: false });");
assert.ok(documentIdentity >= 0 && documentAssignment > documentIdentity && firstResumeRender > documentAssignment, "the reader identifies PDFs before restoring their saved page");
assert.match(script, /hashText\(textParts\.join\("\\n"\)\)/, "PDF text is hashed for document identity");
assert.match(script, /readingStoragePrefix/, "reading position and highlights use document-specific storage");
assert.match(script, /renderSavedHighlights\(pageNumber\)/, "saved highlights render on their original PDF page");
assert.match(script, /highlightSelectionButton\.addEventListener\("click", addSelectionHighlight\)/, "selected text can be toggled as a persistent highlight");
assert.match(script, /function openMarkdownFile\(file, folderFiles = null, folderIndex = 0\)/, "the reader opens Markdown files directly and retains folder navigation context");
assert.match(script, /renderMarkdown\(source\)/, "Markdown documents use the structured Markdown renderer");
assert.match(script, /function decorateMarkdownHighlights\(\)/, "Markdown highlights are restored from local storage");
assert.match(script, /function openMarkdownFolder\(files\)/, "the reader opens a selected folder as a Markdown book");
assert.match(script, /PageDown/, "PageDown navigates to the next Markdown file");
assert.match(script, /webkitRelativePath \|\| a.name/, "folder files retain their relative paths for ordering");
assert.match(script, /numeric:true,sensitivity:"base"/, "folder navigation naturally sorts numbered Markdown filenames");
assert.match(html, /webkitdirectory directory multiple/, "the reader provides folder selection for Markdown files");
assert.match(html, /id="font-larger"/, "Markdown font size is adjustable");
assert.match(html, /id="reading-theme"/, "Markdown reading theme can be changed");
assert.match(html, /id="reading-font"/, "Markdown reading font can be changed");
assert.match(html, /font-family:\s*"Vazirmatn"[^}]*font-weight:\s*100 900/, "Vazirmatn is bundled for Arabic-script reading");
assert.match(html, /font-family:\s*"Literata"[^}]*font-weight:\s*400 900/, "Literata is bundled for Latin-script reading");
assert.match(script, /font:readingFont\.value/, "selected reading font is persisted");
assert.match(script, /markdownPosition.textContent = hasFolder/, "folder navigation displays the current Markdown file position");
assert.match(script, /markdownContext: getMarkdownContext\(text\)/, "Markdown explanations receive local surrounding context");
assert.match(script, /node\.dir = getTextDirection\(node\.textContent \|\| ""\)/, "each Markdown block resolves direction from its own text");
assert.match(script, /return rtlLetters > otherLetters \? "rtl" : "ltr"/, "paragraph direction follows its dominant script when English terms are mixed into RTL text");
assert.match(script, /function isolateLatinRuns\(block\)/, "Latin words and phrases are isolated inside RTL Markdown text");
assert.match(script, /isolated\.dir = "ltr"/, "isolated mixed-script runs retain their correct left-to-right order");
const bidiRegexStart = script.indexOf("const latinRun = /");
const bidiRegexEnd = script.indexOf("/gu;", bidiRegexStart);
assert.ok(bidiRegexStart >= 0 && bidiRegexEnd > bidiRegexStart, "mixed-script isolation includes a token matcher");
const bidiTokenMatcher = new RegExp(script.slice(bidiRegexStart + "const latinRun = /".length, bidiRegexEnd), "gu");
for (const sample of ["53.37", "%5.7", "5.7%", "\u066a\u0665\u066b\u0667"]) {
  bidiTokenMatcher.lastIndex = 0;
  assert.deepEqual([...sample.matchAll(bidiTokenMatcher)].map((match) => match[0]), [sample], "numeric token stays a single LTR-isolated run: " + sample);
}
assert.match(html, /\.shell\.markdown-reading \.reader-actions \{[^}]*border:1px solid var\(--md-line\)/, "Markdown controls use a compact floating island like PDF controls");
assert.match(html, /id="highlight-selection"[^>]*>\s*<svg/, "highlight action displays an icon instead of a text label");
assert.match(script, /documentState\.highlights\.findIndex\(/, "clicking the same selected text finds its existing highlight");
assert.match(script, /documentState\.highlights\.splice\(existingIndex, 1\)/, "clicking highlight again removes the existing highlight");
assert.match(script, /showReaderStatus\(existingIndex >= 0 \? "Highlight removed\." : "Highlight saved\."\)/, "the reader reports whether the highlight was saved or removed");

console.log("PDF Reader UI smoke test passed:", {
  uniqueElements: ids.length,
  selectorsChecked: [...script.matchAll(/\$\("#([^"\s>]+)/g)].length,
  bundledPdfJs: "6.4.299",
  moduleScript: "valid JavaScript",
});
