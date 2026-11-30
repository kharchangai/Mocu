import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const MAX_PDF_BYTES = 100 * 1024 * 1024;
const MAX_PAGES = 100_000;

function requireAbsolutePath(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label} is required.`);
  const suppliedPath = value.trim();
  if (!path.isAbsolute(suppliedPath)) throw new Error(`${label} must be an absolute local path.`);
  return path.resolve(suppliedPath);
}

async function isUsableMarkdown(filePath) {
  try {
    const details = await lstat(filePath);
    if (!details.isFile() || details.isSymbolicLink() || details.size === 0) return false;
    new TextDecoder("utf-8", { fatal: true }).decode(await readFile(filePath));
    return true;
  } catch (_) {
    return false;
  }
}

function extractPageText(content) {
  const lines = [];
  let line = "";
  for (const item of content.items || []) {
    const fragment = typeof item?.str === "string" ? item.str : "";
    if (fragment) {
      if (line && !/\s$/u.test(line) && !/^[,.;:!?%)}\]??]/u.test(fragment)) line += " ";
      line += fragment;
    }
    if (item?.hasEOL && line) {
      lines.push(line.trimEnd());
      line = "";
    }
  }
  if (line) lines.push(line.trimEnd());
  return lines.join("\n").replace(/[ \t]+\n/gu, "\n").trim();
}

async function loadPdfJs(extensionRoot) {
  const pdfjsLib = await import("./ui/vendor/pdfjs/pdf.min.mjs");
  const pdfJsRoot = path.join(extensionRoot, "ui", "vendor", "pdfjs");
  pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(pdfJsRoot, "pdf.worker.min.mjs")).href;
  return {
    pdfjsLib,
    cMapUrl: pathToFileURL(`${path.join(pdfJsRoot, "cmaps")}${path.sep}`).href,
    standardFontDataUrl: pathToFileURL(`${path.join(pdfJsRoot, "standard_fonts")}${path.sep}`).href,
  };
}

async function savePage(destination, markdown) {
  const temporary = path.join(path.dirname(destination), `.${path.basename(destination)}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, markdown, { encoding: "utf8", flag: "wx" });
    await rm(destination, { force: true });
    await rename(temporary, destination);
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}

/** Convert a local PDF to numbered Markdown pages in a PDF-ID folder under the requested destination. */
export async function convertPdfToMarkdown({ pdfPath, outputDirectory, extensionRoot }) {
  const sourcePath = requireAbsolutePath(pdfPath, "pdfPath");
  const outputRoot = requireAbsolutePath(outputDirectory, "outputDirectory");
  if (path.extname(sourcePath).toLowerCase() !== ".pdf") throw new Error("pdfPath must point to a .pdf file.");

  const details = await stat(sourcePath);
  if (!details.isFile()) throw new Error("pdfPath must point to a local PDF file.");
  if (details.size > MAX_PDF_BYTES) throw new Error("PDF files are limited to 100 MB.");
  const bytes = await readFile(sourcePath);
  if (!bytes.length) throw new Error("The PDF file is empty.");
  if (bytes.length > MAX_PDF_BYTES) throw new Error("PDF files are limited to 100 MB.");
  const pdfId = `sha256-${createHash("sha256").update(bytes).digest("hex")}`;

  const root = typeof extensionRoot === "string" && extensionRoot.trim()
    ? path.resolve(extensionRoot)
    : path.resolve(process.env.MOCU_EXTENSION_ROOT || process.cwd());
  const { pdfjsLib, cMapUrl, standardFontDataUrl } = await loadPdfJs(root);
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    cMapUrl,
    cMapPacked: true,
    standardFontDataUrl,
    useWorkerFetch: false,
    isEvalSupported: false,
  });

  try {
    const pdf = await loadingTask.promise;
    if (!Number.isInteger(pdf.numPages) || pdf.numPages < 1 || pdf.numPages > MAX_PAGES) {
      throw new Error(`PDF page count must be between 1 and ${MAX_PAGES}.`);
    }

    const folderPath = path.join(outputRoot, pdfId);
    await mkdir(folderPath, { recursive: true });
    const savedPages = [];
    const reusedPages = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const destination = path.join(folderPath, `${pageNumber}.md`);
      if (await isUsableMarkdown(destination)) {
        reusedPages.push(pageNumber);
        continue;
      }

      const page = await pdf.getPage(pageNumber);
      let pageText;
      try {
        pageText = extractPageText(await page.getTextContent());
      } finally {
        page.cleanup();
      }
      const markdown = `# Page ${pageNumber}\n\n${pageText || "_No selectable text could be extracted from this page._"}\n`;
      await savePage(destination, markdown);
      savedPages.push(pageNumber);
    }

    return {
      pdfId,
      folderPath,
      pageCount: pdf.numPages,
      files: Array.from({ length: pdf.numPages }, (_, index) => path.join(folderPath, `${index + 1}.md`)),
      savedPages,
      reusedPages,
      complete: true,
    };
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}
