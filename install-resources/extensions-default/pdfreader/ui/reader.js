(() => {
  "use strict";
  const $ = (selector) => document.querySelector(selector);
  const shell = $("#shell");
  const landing = $("#landing");
  const dropzone = $("#dropzone");
  const input = $("#file-input");
  const folderInput = $("#folder-input");
  const chooseButton = $("#choose-file");
  const chooseFolderButton = $("#choose-folder");
  const openFolderButton = $("#open-folder");
  const markdownPreviousButton = $("#markdown-previous");
  const markdownNextButton = $("#markdown-next");
  const markdownPosition = $("#markdown-position");
  const readingTheme = $("#reading-theme");
  const readingFont = $("#reading-font");
  const fontSmallerButton = $("#font-smaller");
  const fontLargerButton = $("#font-larger");
  const status = $("#status");
  const progress = $("#progress");
  const progressFill = $("#progress > span");
  const reader = $("#reader");
  const readerBody = $("#reader-body");
  const readerStatus = $("#reader-status");
  const readerProgress = $("#reader-progress");
  const readerProgressFill = $("#reader-progress > span");
  const activeFileNameLabel = $("#page-label");
  const canvas = $("#pdf-canvas");
  const pageContainer = $("#pdf-page");
  const pageStage = $("#page-stage");
  const markdownArticle = $("#markdown-content");
  const textLayerContainer = $("#text-layer");
  const highlightLayer = $("#highlight-layer");
  const pageInput = $("#page-number");
  const selectionAction = $("#selection-action");
  const highlightSelectionButton = $("#highlight-selection");
  const translateSelectionButton = $("#translate-selection");
  const explainSelectionButton = $("#explain-selection");
  const translationPanel = $("#translation-panel");
  const translationTitle = $("#translation-title");
  const translationContent = $("#translation-content");
  const settingsDialog = $("#settings-dialog");
  const settingsForm = $("#settings-form");
  const targetLanguageInput = $("#target-language");
  const controlsHideDelayMs = 5 * 1000;
  const maxTranslationChars = 12000;
  const settingsStorageKey = "mocu.pdfreader.translationSettings.v1";
  const readingStoragePrefix = "mocu.pdfreader.reading.v1:";
  const markdownReaderSettingsKey = "mocu.markdownreader.readingSettings.v1";
  const pageCount = $("#page-count");
  const previousButton = $("#previous");
  const nextButton = $("#next");
  const zoomOutButton = $("#zoom-out");
  const zoomInButton = $("#zoom-in");
  const fitPageButton = $("#fit-page");
  const maxFileBytes = 100 * 1024 * 1024;
  const maxCanvasPixels = 20_000_000;
  const maxDeviceScale = 2;
  const zoomSteps = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 2.5, 3];

  let pdfjsLib = null;
  let pdfDocument = null;
  let isMarkdownDocument = false;
  let activeMarkdownText = "";
  let markdownHighlights = [];
  let markdownFolderFiles = [];
  let markdownFolderIndex = -1;
  let markdownFontSize = 18;
  let loadingTask = null;
  let activeFile = null;
  let activeDocumentKey = "";
  let documentState = null;
  let activePdfId = "";
  let activePageTexts = [];
  let markdownCachePromise = null;
  let currentPage = 1;
  let zoomFactor = 1;
  let fitWholePage = false;
  let renderTask = null;
  let textLayer = null;
  let renderSequence = 0;
  let loadSequence = 0;
  let isLoading = false;
  let resizeTimer = 0;
  let controlsHideTimer = 0;
  let controlsHidden = false;
  let selectedTextForTranslation = "";
  let selectedTextDirection = "ltr";
  let translationSequence = 0;
  let targetLanguage = "";
  function showStatus(message, isError = false, inReader = false) {
    const target = inReader ? readerStatus : status;
    target.textContent = message;
    target.classList.toggle("error", isError);
    target.hidden = false;
  }


  function showReaderStatus(message, isError = false) {
    showStatus(message, isError, true);
    window.clearTimeout(showReaderStatus.timer);
    if (!isError) showReaderStatus.timer = window.setTimeout(() => { readerStatus.hidden = true; }, 3600);
  }

  function scheduleControlsHide() {
    window.clearTimeout(controlsHideTimer);
    if (!pdfDocument || reader.hidden) return;
    controlsHideTimer = window.setTimeout(() => setControlsHidden(true), controlsHideDelayMs);
  }

  function setControlsHidden(hidden) {
    controlsHidden = hidden;
    shell.classList.toggle("controls-hidden", hidden);
  }

  function revealControls() {
    if (!pdfDocument || reader.hidden) return;
    if (controlsHidden) setControlsHidden(false);
    scheduleControlsHide();
  }

  function loadTargetLanguage() {
    try {
      const settings = JSON.parse(window.localStorage.getItem(settingsStorageKey) || "{}");
      targetLanguage = typeof settings.targetLanguage === "string" ? settings.targetLanguage.trim() : "";
    } catch (_) { targetLanguage = ""; }
    targetLanguageInput.value = targetLanguage;
  }
  loadTargetLanguage();

  function openSettings() {
    targetLanguageInput.value = targetLanguage;
    if (typeof settingsDialog.showModal === "function") settingsDialog.showModal();
    else settingsDialog.setAttribute("open", "");
    targetLanguageInput.focus();
    revealControls();
  }

  function closeSettings() {
    if (typeof settingsDialog.close === "function" && settingsDialog.open) settingsDialog.close();
    else settingsDialog.removeAttribute("open");
  }

  function getTextDirection(text) {
    let rtlLetters = 0, otherLetters = 0;
    for (const character of text) {
      if (!/\p{Letter}/u.test(character)) continue;
      if (/\p{Script=Arabic}|\p{Script=Hebrew}|\p{Script=Syriac}|\p{Script=Thaana}|\p{Script=Nko}|\p{Script=Adlam}/u.test(character)) rtlLetters += 1;
      else otherLetters += 1;
    }
    return rtlLetters > otherLetters ? "rtl" : "ltr";
  }

  function renderMath(tex, display = false) {
    const namespace = "http://www.w3.org/1998/Math/MathML";
    const make = (name, text = "") => {
      const node = document.createElementNS(namespace, name);
      if (text) node.textContent = text;
      return node;
    };
    const greek = {
      alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", theta: "θ", lambda: "λ", mu: "μ", pi: "π", sigma: "σ", phi: "φ", omega: "ω",
      Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Omega: "Ω",
    };
    const symbols = {
      le: "≤", leq: "≤", ge: "≥", geq: "≥", neq: "≠", ne: "≠", times: "×", cdot: "·", pm: "±", in: "∈", notin: "∉",
      to: "→", rightarrow: "→", leftarrow: "←", implies: "⟹", iff: "⟺", approx: "≈", equiv: "≡", infinity: "∞", partial: "∂", sum: "∑", prod: "∏",
      ldots: "…", cdots: "⋯", langle: "⟨", rangle: "⟩", lbrace: "{", rbrace: "}", percent: "%",
    };
    let cursor = 0;
    const parseSequence = (inGroup = false, single = false) => {
      const children = [];
      while (cursor < tex.length) {
        if (inGroup && tex[cursor] === "}") break;
        if (/\s/.test(tex[cursor])) {
          cursor += 1;
          if (single) break;
          if (children.length && cursor < tex.length && tex[cursor] !== "}") {
            const space = make("mspace");
            space.setAttribute("width", "0.18em");
            children.push(space);
          }
          continue;
        }

        let base;
        const character = tex[cursor++];
        if (character === "{") {
          base = parseSequence(true);
          if (tex[cursor] === "}") cursor += 1;
        } else if (character === "\\") {
          const commandMatch = tex.slice(cursor).match(/^[A-Za-z]+/);
          const command = commandMatch ? commandMatch[0] : tex[cursor++];
          if (commandMatch) cursor += command.length;
          if (command === "left" || command === "right") continue;
          if ([",", ";", ":", "!"].includes(command)) {
            base = make("mspace");
            base.setAttribute("width", command === "!" ? "0.08em" : "0.22em");
          } else if (command === "quad" || command === "qquad") {
            base = make("mspace");
            base.setAttribute("width", command === "quad" ? "1em" : "2em");
          } else if (command === "frac") {
            base = make("mfrac");
            base.append(parseArgument(), parseArgument());
          } else if (command === "sqrt") {
            base = make("msqrt");
            base.append(parseArgument());
          } else if (command === "text") {
            base = make("mtext", parseRawGroup());
          } else if (["mathrm", "mathbf", "mathit", "mathbb"].includes(command)) {
            base = make("mstyle");
            base.setAttribute("mathvariant", ({mathrm: "normal", mathit: "italic", mathbb: "double-struck", mathbf: "bold"})[command]);
            base.append(parseArgument());
          } else if (Object.hasOwn(greek, command)) {
            base = make("mi", greek[command]);
          } else if (Object.hasOwn(symbols, command)) {
            base = make("mo", symbols[command]);
          } else {
            base = make("mi", command || "\\");
          }
        } else if (/[0-9]/.test(character)) {
          let value = character;
          while (cursor < tex.length && /[0-9.,]/.test(tex[cursor])) value += tex[cursor++];
          base = make("mn", value);
        } else if (/\p{Letter}/u.test(character)) {
          let value = character;
          while (cursor < tex.length && /\p{Letter}/u.test(tex[cursor])) value += tex[cursor++];
          base = make("mi", value);
        } else {
          base = make("mo", character);
        }

        let subscript = null;
        let superscript = null;
        while (tex[cursor] === "_" || tex[cursor] === "^") {
          const marker = tex[cursor++];
          const argument = parseArgument();
          if (marker === "_") subscript = argument;
          else superscript = argument;
        }
        if (subscript && superscript) {
          const scripted = make("msubsup");
          scripted.append(base, subscript, superscript);
          base = scripted;
        } else if (subscript || superscript) {
          const scripted = make(subscript ? "msub" : "msup");
          scripted.append(base, subscript || superscript);
          base = scripted;
        }
        children.push(base);
        if (single) break;
      }
      const row = make("mrow");
      row.append(...children);
      return row;
    };
    const parseArgument = () => {
      if (tex[cursor] === "{") {
        cursor += 1;
        const group = parseSequence(true);
        if (tex[cursor] === "}") cursor += 1;
        return group;
      }
      return cursor < tex.length ? parseSequence(false, true) : make("mrow");
    };
    const parseRawGroup = () => {
      if (tex[cursor] !== "{") return "";
      cursor += 1;
      const start = cursor;
      let depth = 1;
      while (cursor < tex.length && depth) {
        if (tex[cursor] === "{") depth += 1;
        else if (tex[cursor] === "}") depth -= 1;
        cursor += 1;
      }
      return tex.slice(start, depth ? cursor : cursor - 1);
    };

    const math = make("math");
    math.setAttribute("display", display ? "block" : "inline");
    math.setAttribute("dir", "ltr");
    math.setAttribute("aria-label", tex.trim());
    math.append(parseSequence());
    return math;
  }
  function isMathToken(token) {
    return token.startsWith("\\(") || token.startsWith("\\[") || token.startsWith("$$") || token.startsWith("$");
  }

  function mathTokenContent(token) {
    return token.startsWith("\\(") || token.startsWith("\\[") || token.startsWith("$$") ? token.slice(2, -2) : token.slice(1, -1);
  }

  function appendMarkdownInline(parent, text) {
    const tokenPattern = /(\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|\\\$|(?<![\\$])\$(?![\s$])(?!(?:\d[\d,.]*[a-zA-Z]*)(?:\s+(?![+*/=<>^-])|[,;:!?)]))[^$\n\x60]+?(?<![\s\\])\$(?![\d$])|`[^`\n]*`|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*[\s\S]+?\*\*|__[\s\S]+?__|~~[\s\S]+?~~|\*[^*\n]+\*|_[^_\n]+_)/g;
    let lastIndex = 0;
    for (const match of text.matchAll(tokenPattern)) {
      const token = match[0];
      if (match.index > lastIndex) parent.append(document.createTextNode(text.slice(lastIndex, match.index)));
      if (token === "\\$") {
        parent.append(document.createTextNode("$"));
      } else if (token.startsWith("`")) {
        const code = document.createElement("code");
        code.textContent = token.slice(1, -1);
        code.dir = "ltr";
        code.style.unicodeBidi = "isolate";
        parent.append(code);
      } else if (isMathToken(token)) {
        parent.append(renderMath(mathTokenContent(token), token.startsWith("\\[") || token.startsWith("$$")));
      } else {
        const link = token.match(/^\[([\s\S]+)\]\((https?:\/\/[^\s)]+)\)$/);
        const strong = token.startsWith("**") || token.startsWith("__");
        const del = token.startsWith("~~");
        const element = link ? document.createElement("a") : document.createElement(strong ? "strong" : del ? "del" : token.startsWith("*") || token.startsWith("_") ? "em" : "span");
        const content = link ? link[1] : token.slice(strong || del ? 2 : 1, strong || del ? -2 : -1);
        if (link) {
          element.href = link[2];
          element.target = "_blank";
          element.rel = "noopener noreferrer";
        }
        appendMarkdownInline(element, content);
        parent.append(element);
      }
      lastIndex = match.index + token.length;
    }
    if (lastIndex < text.length) parent.append(document.createTextNode(text.slice(lastIndex)));
  }

  function renderMarkdown(markdown) {
    const fragment = document.createDocumentFragment();
    const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
    const isBlockStart = (line) => /^\s*(?:#{1,6}\s|```|>|[-+*]\s|\d+[.)]\s|(?:\*\s*){3,}$|(?:-\s*){3,}$|(?:_\s*){3,}$)/.test(line);
    const addInline = (parent, value) => appendMarkdownInline(parent, value.trim());
    const splitTableRow = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());

    for (let index = 0; index < lines.length;) {
      const line = lines[index];
      if (!line.trim()) { index += 1; continue; }

      const fence = line.match(/^\s*```\s*([\w+-]*)\s*$/);
      if (fence) {
        const codeLines = [];
        index += 1;
        while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) codeLines.push(lines[index++]);
        if (index < lines.length) index += 1;
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        if (fence[1]) code.className = `language-${fence[1]}`;
        code.textContent = codeLines.join("\n");
        pre.append(code);
        fragment.append(pre);
        continue;
      }

      const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (heading) {
        const node = document.createElement(`h${heading[1].length}`);
        addInline(node, heading[2]);
        fragment.append(node);
        index += 1;
        continue;
      }

      if (/^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line)) {
        fragment.append(document.createElement("hr"));
        index += 1;
        continue;
      }

      if (/^\s*\|?.+\|.+\|?\s*$/.test(line) && index + 1 < lines.length && /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[index + 1])) {
        const headers = splitTableRow(line);
        const table = document.createElement("table");
        const thead = document.createElement("thead");
        const headerRow = document.createElement("tr");
        for (const value of headers) { const cell = document.createElement("th"); addInline(cell, value); headerRow.append(cell); }
        thead.append(headerRow);
        table.append(thead);
        index += 2;
        const tbody = document.createElement("tbody");
        while (index < lines.length && lines[index].includes("|")) {
          const values = splitTableRow(lines[index++]);
          const row = document.createElement("tr");
          for (let column = 0; column < headers.length; column += 1) { const cell = document.createElement("td"); addInline(cell, values[column] || ""); row.append(cell); }
          tbody.append(row);
        }
        table.append(tbody);
        fragment.append(table);
        continue;
      }

      const listMatch = line.match(/^\s*([-+*])\s+|^\s*(\d+)[.)]\s+/);
      if (listMatch) {
        const ordered = Boolean(listMatch[2]);
        const list = document.createElement(ordered ? "ol" : "ul");
        if (ordered) list.start = Number(listMatch[2]);
        while (index < lines.length) {
          const item = lines[index].match(/^\s*(?:[-+*])\s+(.*)$|^\s*\d+[.)]\s+(.*)$/);
          if (!item || Boolean(lines[index].match(/^\s*\d+[.)]\s+/)) !== ordered) break;
          const node = document.createElement("li");
          addInline(node, item[1] ?? item[2]);
          list.append(node);
          index += 1;
        }
        fragment.append(list);
        continue;
      }

      if (/^\s{0,3}>/.test(line)) {
        const quote = document.createElement("blockquote");
        while (index < lines.length && /^\s{0,3}>/.test(lines[index])) {
          const paragraph = document.createElement("p");
          addInline(paragraph, lines[index++].replace(/^\s{0,3}>\s?/, ""));
          quote.append(paragraph);
        }
        fragment.append(quote);
        continue;
      }

      const paragraphLines = [line.trim()];
      index += 1;
      while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) paragraphLines.push(lines[index++].trim());
      const paragraph = document.createElement("p");
      addInline(paragraph, paragraphLines.join(" "));
      fragment.append(paragraph);
    }
    return fragment;
  }

  function isolateLatinRuns(block) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) {
      if (!walker.currentNode.parentElement?.closest("code,pre,math,bdi")) textNodes.push(walker.currentNode);
    }
    const latinRun = /(?:[%\u066a][ \t]*)?[+\-\u2212]?\p{Number}+(?:[.,\u066b\u066c]\p{Number}+)*(?:[ \t]*[%\u066a])?|[\p{Script=Latin}\p{Number}][\p{Script=Latin}\p{Number}\p{Mark}]*(?:(?:[ \t]+|[ \t]*[\/&+\u2013\u2014-][ \t]*)[\p{Script=Latin}\p{Number}][\p{Script=Latin}\p{Number}\p{Mark}]*)*/gu;
    for (const textNode of textNodes) {
      const text = textNode.nodeValue || "";
      latinRun.lastIndex = 0;
      const matches = [...text.matchAll(latinRun)];
      if (!matches.length) continue;
      const fragment = document.createDocumentFragment();
      let offset = 0;
      for (const match of matches) {
        if (match.index > offset) fragment.append(document.createTextNode(text.slice(offset, match.index)));
        const isolated = document.createElement("bdi");
        isolated.dir = "ltr";
        isolated.textContent = match[0];
        fragment.append(isolated);
        offset = match.index + match[0].length;
      }
      if (offset < text.length) fragment.append(document.createTextNode(text.slice(offset)));
      textNode.replaceWith(fragment);
    }
  }

  function applyMarkdownDirectionality() {
    markdownArticle.dir = getTextDirection(markdownArticle.textContent || "");
    for (const node of markdownArticle.querySelectorAll("h1,h2,h3,h4,h5,h6,p,li,blockquote,td,th")) {
      node.dir = getTextDirection(node.textContent || "");
      if (node.dir === "rtl") isolateLatinRuns(node);
    }
    for (const node of markdownArticle.querySelectorAll("code,pre,math")) {
      node.dir = "ltr";
      node.style.unicodeBidi = "isolate";
    }
  }

  function unwrapMarkdownHighlights() {
    for (const mark of markdownArticle.querySelectorAll("mark.markdown-highlight")) {
      mark.replaceWith(...mark.childNodes);
      mark.parentNode?.normalize();
    }
  }

  function markdownTextMap() {
    const walker = document.createTreeWalker(markdownArticle, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        return node.parentElement?.closest("script,style") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    const entries = [];
    let text = "";
    while (walker.nextNode()) {
      const node = walker.currentNode;
      entries.push({ node, start: text.length, end: text.length + node.nodeValue.length });
      text += node.nodeValue;
    }
    return { text, entries };
  }

  function decorateMarkdownHighlights() {
    unwrapMarkdownHighlights();
    for (const highlight of markdownHighlights) {
      const quote = highlight.text;
      if (!quote) continue;
      const map = markdownTextMap();
      let start = -1;
      const before = highlight.before || "";
      const after = highlight.after || "";
      let searchFrom = 0;
      while (searchFrom <= map.text.length) {
        const found = map.text.indexOf(quote, searchFrom);
        if (found < 0) break;
        const prefixOk = !before || map.text.slice(Math.max(0, found - before.length), found).endsWith(before);
        const suffixOk = !after || map.text.slice(found + quote.length, found + quote.length + after.length).startsWith(after);
        if (prefixOk && suffixOk) { start = found; break; }
        searchFrom = found + 1;
      }
      if (start < 0) continue;
      const end = start + quote.length;
      const spans = map.entries.filter((entry) => entry.end > start && entry.start < end).map((entry) => ({
        node: entry.node,
        from: Math.max(start, entry.start) - entry.start,
        to: Math.min(end, entry.end) - entry.start,
      })).reverse();
      for (const span of spans) {
        if (!span.node.isConnected || span.to <= span.from) continue;
        const range = document.createRange();
        range.setStart(span.node, span.from);
        range.setEnd(span.node, span.to);
        const mark = document.createElement("mark");
        mark.className = "markdown-highlight";
        try { mark.append(range.extractContents()); range.insertNode(mark); }
        catch (_) { /* A changed or split text node should not break the document reader. */ }
      }
    }
  }

  function persistMarkdownHighlights() {
    if (!activeDocumentKey) return;
    try { window.localStorage.setItem(activeDocumentKey, JSON.stringify(markdownHighlights)); }
    catch (_) { showReaderStatus("Could not save Markdown highlights. Check this app's storage permissions.", true); }
  }

  function applyMarkdownSelectionHighlight() {
    const selection = window.getSelection?.();
    if (!selection || selection.isCollapsed || !selection.toString().trim() || !markdownArticle.contains(selection.anchorNode) || !markdownArticle.contains(selection.focusNode)) return false;
    const text = selection.toString().trim().replace(/\s+/gu, " ").slice(0, 2000);
    const map = markdownTextMap();
    const range = selection.getRangeAt(0);
    const beforeRange = document.createRange();
    beforeRange.selectNodeContents(markdownArticle);
    beforeRange.setEnd(range.startContainer, range.startOffset);
    const before = beforeRange.toString().slice(-40).replace(/\s+/gu, " ");
    const afterRange = document.createRange();
    afterRange.selectNodeContents(markdownArticle);
    afterRange.setStart(range.endContainer, range.endOffset);
    const after = afterRange.toString().slice(0, 40).replace(/\s+/gu, " ");
    const existing = markdownHighlights.findIndex((item) => item.text === text && item.before === before && item.after === after);
    if (existing >= 0) markdownHighlights.splice(existing, 1);
    else markdownHighlights.push({ id: window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`, text, before, after });
    persistMarkdownHighlights();
    decorateMarkdownHighlights();
    selectionAction.hidden = true;
    selection.removeAllRanges();
    showReaderStatus(existing >= 0 ? "Highlight removed." : "Highlight saved.");
    return true;
  }

  function getMarkdownContext(selectionText) {
    const text = markdownArticle.textContent || activeMarkdownText;
    const normalizedText = text.replace(/\s+/gu, " ");
    const normalizedSelection = selectionText.trim().replace(/\s+/gu, " ");
    const index = normalizedText.indexOf(normalizedSelection);
    if (index < 0) return normalizedText.slice(0, 24000);
    const start = Math.max(0, index - 8000);
    const end = Math.min(normalizedText.length, index + normalizedSelection.length + 8000);
    return normalizedText.slice(start, end);
  }

  function showTranslationMessage(message, isError = false) {
    translationContent.classList.remove("markdown-content");
    translationContent.dir = selectedTextDirection;
    translationContent.replaceChildren();
    const node = document.createElement("p");
    node.className = "translation-message";
    node.textContent = message;
    if (isError) node.classList.add("error");
    translationContent.append(node);
    translationPanel.hidden = false;
  }

  function closeTranslation() {
    translationSequence += 1;
    translationPanel.hidden = true;
  }

  async function ensureMarkdownCache(pdfId, pageCount, pageTexts, sequence) {
    if (typeof window.mocu?.extension?.execute !== "function") throw new Error("Markdown caching is only available inside the Mocu app.");
    const initial = await window.mocu.extension.execute("cacheMarkdown", { pdfId, pageCount });
    if (sequence !== loadSequence) return initial;
    const missingPages = Array.isArray(initial?.missingPages) ? initial.missingPages : [];
    let offset = 0;

    while (offset < missingPages.length) {
      if (sequence !== loadSequence) return initial;
      const batch = [];
      let batchChars = 0;
      while (offset < missingPages.length && batch.length < 40) {
        const pageNumber = missingPages[offset];
        const text = pageTexts[pageNumber - 1];
        if (typeof text !== "string") throw new Error(`Could not extract the text for PDF page ${pageNumber}.`);
        const markdown = `# Page ${pageNumber}\n\n${text.trim() || "_No selectable text could be extracted from this page._"}\n`;
        if (batch.length && batchChars + markdown.length > 100_000) break;
        batch.push({ pageNumber, markdown });
        batchChars += markdown.length;
        offset += 1;
      }

      await window.mocu.extension.execute("cacheMarkdown", { pdfId, pageCount, pages: batch });
      if (sequence !== loadSequence) return initial;
      const percent = missingPages.length ? Math.min(99, Math.round(offset * 100 / missingPages.length)) : 100;
      showReaderStatus(`Saving PDF Markdown pages locally · ${percent}%`);
    }

    const completed = await window.mocu.extension.execute("cacheMarkdown", { pdfId, pageCount });
    if (!completed?.complete) {
      const count = Array.isArray(completed?.missingPages) ? completed.missingPages.length : "some";
      throw new Error(`The PDF Markdown cache is incomplete (${count} page file(s) missing or unreadable).`);
    }
    if (sequence === loadSequence) {
      activePageTexts = [];
      showReaderStatus(`PDF Markdown cached locally · ${pageCount} page(s).`);
    }
    return completed;
  }

  async function runSelectionCommand(commandId, title, button, progressMessage) {
    const text = selectedTextForTranslation;
    translationContent.dir = selectedTextDirection;
    if (!text) {
      selectionAction.hidden = true;
      showTranslationMessage(isMarkdownDocument ? "Select some text in the Markdown file first." : "Select some text in the PDF first.", true);
      return;
    }
    if (!targetLanguage) {
      showTranslationMessage("Choose and save a target language in Settings before continuing.", true);
      openSettings();
      return;
    }
    if (text.length > maxTranslationChars) {
      showTranslationMessage("This selection is too long. Select up to 12,000 characters and try again.", true);
      return;
    }
    if (typeof window.mocu?.extension?.execute !== "function") {
      showTranslationMessage("This feature is only available inside the Mocu app.", true);
      return;
    }

    const sequence = ++translationSequence;
    button.disabled = true;
    translationTitle.textContent = `${title} · ${targetLanguage}`;
    showTranslationMessage(progressMessage);
    try {
      let commandInput = { text, targetLanguage };
      if (commandId === "explain" && !isMarkdownDocument) {
        if (!activePdfId || !pdfDocument) throw new Error("The current PDF identity is missing. Reopen the PDF and try again.");
        if (markdownCachePromise) await markdownCachePromise;
        if (sequence !== translationSequence) return;
        commandInput = { ...commandInput, pdfId: activePdfId, pageCount: pdfDocument.numPages };
      } else if (commandId === "explain" && isMarkdownDocument) {
        commandInput = { ...commandInput, markdownContext: getMarkdownContext(text) };
      }
      const result = await window.mocu.extension.execute(commandId, commandInput);
      if (sequence !== translationSequence) return;
      const output = typeof result === "string" ? result.trim() : result && typeof result.text === "string" ? result.text.trim() : "";
      if (!output) throw new Error(`The ${title.toLowerCase()} agent returned an empty result.`);
      translationContent.dir = getTextDirection(output);
      if (commandId === "explain") {
        translationContent.classList.add("markdown-content");
        translationContent.replaceChildren(renderMarkdown(output));
      } else {
        translationContent.classList.remove("markdown-content");
        translationContent.textContent = output;
      }
      translationPanel.hidden = false;
    } catch (error) {
      if (sequence !== translationSequence) return;
      showTranslationMessage(error instanceof Error ? `${title} failed: ${error.message}` : `${title} failed. Please try again.`, true);
    } finally {
      button.disabled = false;
    }
  }

  function positionSelectionAction() {
    const selection = window.getSelection?.();
    const selectionRoot = isMarkdownDocument ? markdownArticle : textLayerContainer;
    if (!selection || selection.isCollapsed || !selection.toString().trim() || !selectionRoot.contains(selection.anchorNode) || !selectionRoot.contains(selection.focusNode)) {
      selectionAction.hidden = true;
      selectedTextForTranslation = "";
      return;
    }
    selectedTextForTranslation = selection.toString().slice(0, maxTranslationChars + 1);
    selectedTextDirection = getTextDirection(selectedTextForTranslation);
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    selectionAction.hidden = false;
    const actionRect = selectionAction.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - actionRect.width - 8, rect.left + rect.width / 2 - actionRect.width / 2));
    const top = rect.top > 60 ? rect.top - actionRect.height - 8 : Math.min(window.innerHeight - actionRect.height - 8, rect.bottom + 8);
    selectionAction.style.left = `${left}px`;
    selectionAction.style.top = `${Math.max(8, top)}px`;
  }

  function extractPdfPageText(content) {
    const lines = [];
    let line = "";
    for (const item of content.items || []) {
      const fragment = typeof item?.str === "string" ? item.str : "";
      if (fragment) {
        if (line && !/\s$/u.test(line) && !/^[,.;:!?%)}\]’”]/u.test(fragment)) line += " ";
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

  async function hashText(text) {
    if (window.crypto?.subtle) {
      try {
        const digest = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
        return `sha256-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
      } catch (_) { /* Fall back if Web Crypto is unavailable in this local app context. */ }
    }
    let first = 2166136261;
    let second = 2246822519;
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      first = Math.imul(first ^ code, 16777619);
      second = Math.imul(second ^ (code + index), 3266489917);
    }
    return `fallback-${(first >>> 0).toString(16)}-${(second >>> 0).toString(16)}`;
  }

  async function identifyPdf(documentToIdentify, file, sequence) {
    let title = file.name;
    try {
      const metadata = await documentToIdentify.getMetadata();
      if (typeof metadata?.info?.Title === "string" && metadata.info.Title.trim()) title = metadata.info.Title.trim();
    } catch (_) { /* Some PDFs have no readable metadata. */ }

    const textParts = [];
    const pageTexts = [];
    for (let pageNumber = 1; pageNumber <= documentToIdentify.numPages; pageNumber += 1) {
      if (sequence !== loadSequence) return null;
      const page = await documentToIdentify.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        textParts.push(content.items.map((item) => typeof item.str === "string" ? item.str : "").join(" "));
        pageTexts.push(extractPdfPageText(content));
      } finally {
        page.cleanup();
      }
      const percent = Math.max(1, Math.min(99, Math.round(pageNumber * 100 / documentToIdentify.numPages)));
      progressFill.style.width = `${percent}%`;
      showStatus(`Identifying PDF text locally · ${percent}%`);
    }

    const normalizedTitle = title.normalize("NFC").trim();
    const textHash = await hashText(textParts.join("\n"));
    const pdfId = await hashText(`${normalizedTitle}\n${textHash}`);
    const key = `${readingStoragePrefix}${pdfId}`;
    let saved = null;
    try { saved = JSON.parse(window.localStorage.getItem(key) || "null"); } catch (_) { saved = null; }
    const highlights = Array.isArray(saved?.highlights) ? saved.highlights.flatMap((highlight) => {
      const page = Number(highlight?.page);
      if (!Number.isInteger(page) || page < 1 || page > documentToIdentify.numPages || !Array.isArray(highlight.rects)) return [];
      const rects = highlight.rects.filter((rect) => rect && [rect.x, rect.y, rect.width, rect.height].every((value) => typeof value === "number" && Number.isFinite(value))
        && rect.x >= 0 && rect.y >= 0 && rect.x < 1 && rect.y < 1 && rect.width > 0 && rect.height > 0)
        .map((rect) => ({ x: rect.x, y: rect.y, width: Math.min(1 - rect.x, rect.width), height: Math.min(1 - rect.y, rect.height) }));
      return rects.length ? [{ id: String(highlight.id || ""), page, rects, text: typeof highlight.text === "string" ? highlight.text.slice(0, 2000) : "" }] : [];
    }) : [];
    const savedPage = Number(saved?.page);
    return {
      key,
      pageTexts,
      state: {
        pdfId,
        title: normalizedTitle,
        textHash,
        page: Number.isInteger(savedPage) && savedPage >= 1 && savedPage <= documentToIdentify.numPages ? savedPage : 1,
        highlights,
      },
    };
  }

  function saveDocumentState() {
    if (!activeDocumentKey || !documentState) return;
    documentState.page = currentPage;
    try {
      window.localStorage.setItem(activeDocumentKey, JSON.stringify(documentState));
    } catch (_) {
      showReaderStatus("Could not save reading progress or highlights. Check this app's storage permissions.", true);
    }
  }

  function renderSavedHighlights(pageNumber) {
    highlightLayer.replaceChildren();
    for (const highlight of documentState?.highlights || []) {
      if (highlight.page !== pageNumber) continue;
      for (const rect of highlight.rects) {
        const mark = document.createElement("div");
        mark.className = "pdf-highlight";
        mark.style.left = `${rect.x * 100}%`;
        mark.style.top = `${rect.y * 100}%`;
        mark.style.width = `${rect.width * 100}%`;
        mark.style.height = `${rect.height * 100}%`;
        highlightLayer.append(mark);
      }
    }
  }

  function addSelectionHighlight() {
    if (isMarkdownDocument && applyMarkdownSelectionHighlight()) return;
    const selection = window.getSelection?.();
    if (!selection || selection.isCollapsed || !selection.toString().trim() || !textLayerContainer.contains(selection.anchorNode) || !textLayerContainer.contains(selection.focusNode) || !documentState) return;
    const pageRect = pageContainer.getBoundingClientRect();
    if (!pageRect.width || !pageRect.height) return;
    const range = selection.getRangeAt(0);
    const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0).map((rect) => {
      const x = Math.max(0, (rect.left - pageRect.left) / pageRect.width);
      const y = Math.max(0, (rect.top - pageRect.top) / pageRect.height);
      const right = Math.min(1, (rect.right - pageRect.left) / pageRect.width);
      const bottom = Math.min(1, (rect.bottom - pageRect.top) / pageRect.height);
      return { x, y, width: Math.min(1 - x, Math.max(0, right - x)), height: Math.min(1 - y, Math.max(0, bottom - y)) };
    }).filter((rect) => rect.width > 0 && rect.height > 0);
    if (!rects.length) return;

    const selectedText = selection.toString().trim();
    const normalizedText = selectedText.slice(0, 2000).replace(/\s+/gu, " ");
    const tolerance = 0.005;
    const existingIndex = documentState.highlights.findIndex((highlight) => {
      if (highlight.page !== currentPage || highlight.text.replace(/\s+/gu, " ") !== normalizedText || highlight.rects.length !== rects.length) return false;
      return rects.every((rect, index) => ["x", "y", "width", "height"].every((key) => Math.abs(rect[key] - highlight.rects[index][key]) <= tolerance));
    });

    if (existingIndex >= 0) {
      documentState.highlights.splice(existingIndex, 1);
    } else {
      documentState.highlights.push({
        id: window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        page: currentPage,
        rects,
        text: selectedText.slice(0, 2000),
      });
    }
    saveDocumentState();
    renderSavedHighlights(currentPage);
    selectionAction.hidden = true;
    selection.removeAllRanges();
    showReaderStatus(existingIndex >= 0 ? "Highlight removed." : "Highlight saved.");
  }

  function setNavigationState() {
    const ready = Boolean(pdfDocument) && !isLoading;
    previousButton.disabled = !ready || currentPage <= 1;
    nextButton.disabled = !ready || currentPage >= (pdfDocument?.numPages ?? 0);
    pageInput.disabled = !ready;
    pageInput.max = String(pdfDocument?.numPages ?? 1);
    pageInput.value = String(currentPage);
    pageCount.textContent = String(pdfDocument?.numPages ?? 1);
  }
  function setLoading(value, message = "") {
    isLoading = value;
    chooseButton.disabled = value;
    $("#open-another").disabled = value;
    input.disabled = value;
    if (message) showStatus(message);
    progress.hidden = !value;
    progress.classList.toggle("indeterminate", value);
    if (!value) progressFill.style.width = "0%";
    setNavigationState();
    updateMarkdownFolderNavigation();
  }

  function setZoomLabel() {
    const percentage = Math.round(zoomFactor * 100);
    $("#zoom-label").textContent = fitWholePage ? "Fit page" : `${percentage}%`;
    $("#zoom-short").textContent = fitWholePage ? "Fit page" : `${percentage}%`;
  }

  function setRenderProgress(visible) {
    readerProgress.hidden = !visible;
    readerProgress.classList.toggle("indeterminate", visible);
    if (!visible) readerProgressFill.style.width = "0%";
  }

  async function cancelCurrentRender() {
    const previous = renderTask;
    if (!previous) return;
    try { previous.cancel(); } catch (_) { /* The render may have already finished. */ }
    try { await previous.promise; } catch (_) { /* Cancellation releases the canvas. */ }
    if (renderTask === previous) renderTask = null;
  }

  async function disposeDocument() {
    renderSequence += 1;
    const oldTask = loadingTask;
    const oldDocument = pdfDocument;
    saveDocumentState();
    loadingTask = null;
    pdfDocument = null;
    activeFile = null;
    isMarkdownDocument = false;
    activeMarkdownText = "";
    markdownHighlights = [];
    activePdfId = "";
    activePageTexts = [];
    markdownCachePromise = null;
    activeDocumentKey = "";
    documentState = null;
    highlightLayer.replaceChildren();
    await cancelCurrentRender();
    try { textLayer?.cancel(); } catch (_) { /* Best-effort cleanup when replacing a text layer. */ }
    selectionAction.hidden = true;
    selectedTextForTranslation = "";
    translationSequence += 1;
    translationPanel.hidden = true;
    textLayer = null;
    textLayerContainer.replaceChildren();
    markdownArticle.replaceChildren();
    markdownArticle.hidden = true;
    pageStage.hidden = false;
    document.querySelectorAll(".pdf-only").forEach((node) => { node.hidden = false; });
    shell.classList.remove("markdown-reading");
    try {
      if (oldDocument) await oldDocument.destroy();
      else if (oldTask) await oldTask.destroy();
    } catch (_) { /* Best-effort cleanup when replacing a document. */ }
    canvas.width = 0;
    canvas.height = 0;
    pageContainer.style.width = "0px";
    pageContainer.style.height = "0px";
  }

  function pageScaleFor(page) {
    const baseViewport = page.getViewport({ scale: 1 });
    const availableWidth = Math.max(120, readerBody.clientWidth - 4);
    const availableHeight = Math.max(180, readerBody.clientHeight - 4);
    const fitWidth = availableWidth / baseViewport.width;
    const scale = fitWholePage
      ? Math.min(fitWidth, availableHeight / baseViewport.height)
      : fitWidth * zoomFactor;
    return { baseViewport, scale: Math.max(0.05, scale) };
  }

  async function renderPage(pageNumber, { scrollTop = true } = {}) {
    const documentAtStart = pdfDocument;
    if (!documentAtStart || pageNumber < 1 || pageNumber > documentAtStart.numPages) return;
    const sequence = ++renderSequence;
    await cancelCurrentRender();
    if (sequence !== renderSequence || documentAtStart !== pdfDocument) return;

    currentPage = pageNumber;
    saveDocumentState();
    setNavigationState();
    setZoomLabel();
    activeFileNameLabel.textContent = activeFile?.name || "Original PDF";
    setRenderProgress(true);
    showReaderStatus(`Rendering page ${pageNumber} of ${documentAtStart.numPages}…`);
    if (scrollTop) readerBody.scrollTop = 0;

    try {
      const page = await documentAtStart.getPage(pageNumber);
      if (sequence !== renderSequence || documentAtStart !== pdfDocument) return;
      const { baseViewport, scale } = pageScaleFor(page);
      const viewport = page.getViewport({ scale });
      textLayer?.cancel();
      textLayer = null;
      textLayerContainer.replaceChildren();
      const requestedScale = Math.min(window.devicePixelRatio || 1, maxDeviceScale);
      const areaScale = Math.sqrt(maxCanvasPixels / Math.max(1, viewport.width * viewport.height));
      const outputScale = Math.min(requestedScale, areaScale);
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("This app could not create a canvas to display the PDF page.");

      canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
      canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
      canvas.style.width = `${Math.ceil(viewport.width)}px`;
      canvas.style.height = `${Math.ceil(viewport.height)}px`;
      pageContainer.style.width = `${Math.ceil(viewport.width)}px`;
      pageContainer.style.height = `${Math.ceil(viewport.height)}px`;
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);

      const task = page.render({
        canvasContext: context,
        viewport,
        transform: outputScale === 1 ? null : [outputScale, 0, 0, outputScale, 0, 0],
        background: "#ffffff",
      });
      renderTask = task;
      try {
        await task.promise;
      } catch (error) {
        if (error?.name === "RenderingCancelledException") return;
        throw error;
      } finally {
        if (renderTask === task) renderTask = null;
      }

      if (sequence !== renderSequence || documentAtStart !== pdfDocument) return;
      textLayerContainer.style.setProperty("--total-scale-factor", String(scale));
      const textContent = await page.getTextContent();
      if (sequence !== renderSequence || documentAtStart !== pdfDocument) return;
      textLayer = new pdfjsLib.TextLayer({
        textContentSource: textContent,
        container: textLayerContainer,
        viewport,
      });
      await textLayer.render();
      if (sequence !== renderSequence || documentAtStart !== pdfDocument) return;
      renderSavedHighlights(pageNumber);
      page.cleanup();
      const viewScale = (readerBody.clientWidth - 4) / Math.max(1, baseViewport.width);
      const percent = Math.round((scale / viewScale) * 100);
      setNavigationState();
      showReaderStatus(`Original page ${pageNumber} of ${documentAtStart.numPages} · ${percent}% zoom · select or copy text directly from the page.`);
    } catch (error) {
      if (sequence !== renderSequence || documentAtStart !== pdfDocument) return;
      showReaderStatus(error instanceof Error ? `Could not render this PDF page: ${error.message}` : "Could not render this PDF page.", true);
    } finally {
      if (sequence === renderSequence) setRenderProgress(false);
    }
  }

  async function openMarkdownFile(file, folderFiles = null, folderIndex = 0) {
    if (isLoading || !file) return;
    if (file.size > maxFileBytes) { showStatus("Markdown files must be no larger than 100 MB.", true, Boolean(pdfDocument) || isMarkdownDocument); return; }
    const sequence = ++loadSequence;
    setLoading(true, "Opening Markdown…");
    try {
      await disposeDocument();
      if (sequence !== loadSequence) return;
      const source = await file.text();
      if (sequence !== loadSequence) return;
      const keyHash = await hashText(`${file.name.normalize("NFC")}\n${source}`);
      if (sequence !== loadSequence) return;
      activeFile = file;
      if (folderFiles) { markdownFolderFiles = folderFiles; markdownFolderIndex = folderIndex; }
      else { markdownFolderFiles = []; markdownFolderIndex = -1; }
      updateMarkdownFolderNavigation();
      activeMarkdownText = source;
      activeDocumentKey = `mocu.markdownreader.highlights.v1:${keyHash}`;
      try {
        const saved = JSON.parse(window.localStorage.getItem(activeDocumentKey) || "[]");
        markdownHighlights = Array.isArray(saved) ? saved.filter((item) => item && typeof item.text === "string" && item.text.length <= 2000 && typeof item.before === "string" && typeof item.after === "string").slice(0, 500) : [];
      } catch (_) { markdownHighlights = []; }
      isMarkdownDocument = true;
      markdownArticle.style.setProperty("--reading-size", markdownFontSize + "px");
      markdownArticle.replaceChildren(renderMarkdown(source));
      applyMarkdownDirectionality();
      decorateMarkdownHighlights();
      $("#doc-name").textContent = file.name;
      $("#doc-meta").textContent = `${(file.size / (1024 * 1024)).toFixed(file.size < 1024 * 1024 ? 3 : 1)} MB · Markdown · local file`;
      activeFileNameLabel.textContent = file.name;
      shell.dataset.readingTheme = readingTheme.value || "light";
      shell.dataset.readingFont = readingFont.value || "vazirmatn";
      shell.classList.add("markdown-reading");
      shell.classList.remove("reading");
      landing.hidden = true;
      reader.hidden = false;
      pageStage.hidden = true;
      markdownArticle.hidden = false;
      readerBody.scrollTop = 0;
      readerBody.scrollLeft = 0;
      refreshOutline();
      $("#doc-name").title = file.name;
      document.querySelectorAll(".pdf-only").forEach((node) => { node.hidden = true; });
      setLoading(false);
      showReaderStatus("Markdown opened. Select text to highlight, translate, or explain.");
    } catch (error) {
      if (sequence !== loadSequence) return;
      await disposeDocument();
      shell.classList.remove("reading", "markdown-reading");
      reader.hidden = true;
      landing.hidden = false;
      showStatus(`Could not open this Markdown file: ${error instanceof Error ? error.message : String(error)}`, true);
    } finally {
      if (sequence === loadSequence) { setLoading(false); input.value = ""; }
    }
  }

  const outline = $("#reading-outline");
  const readingProgress = $("#reading-progress");
  function refreshOutline() {
    const headings = [...markdownArticle.querySelectorAll("h1,h2,h3,h4,h5,h6")];
    outline.replaceChildren(new Option("Contents", ""));
    for (const [index, heading] of headings.entries()) {
      const prefix = "  ".repeat(Number(heading.tagName[1]) - 1);
      outline.add(new Option(prefix + heading.textContent.trim().slice(0,120), String(index)));
    }
    outline.hidden = headings.length === 0;
    outline.onchange = () => {
      if (outline.value !== "") headings[Number(outline.value)].scrollIntoView({block:"start"});
      outline.value = "";
    };
    updateProgress();
  }

  function updateProgress() {
    if (!isMarkdownDocument) return;
    const distance = readerBody.scrollHeight - readerBody.clientHeight;
    readingProgress.value = distance > 0 ? readerBody.scrollTop / distance : 1;
  }
  readerBody.addEventListener("scroll",updateProgress,{passive:true});
  new ResizeObserver(updateProgress).observe(markdownArticle);

  function updateMarkdownFolderNavigation() {
    const count = markdownFolderFiles.length, hasFolder = isMarkdownDocument && count > 1 && markdownFolderIndex >= 0;
    markdownPreviousButton.disabled = !hasFolder || markdownFolderIndex <= 0 || isLoading;
    markdownNextButton.disabled = !hasFolder || markdownFolderIndex >= count - 1 || isLoading;
    shell.classList.toggle("has-folder", hasFolder);
    markdownPosition.textContent = hasFolder ? String(markdownFolderIndex + 1) + " of " + count : "Single file";
    if (hasFolder) markdownPosition.title = markdownFolderFiles[markdownFolderIndex]?.webkitRelativePath || markdownFolderFiles[markdownFolderIndex]?.name || "";
  }
  function sortMarkdownFiles(files) {
    return Array.from(files || []).filter((file) => ["md","markdown","mdown","mkdn"].includes(file.name.toLowerCase().split(".").pop()))
      .sort((a,b) => (a.webkitRelativePath || a.name).normalize("NFC").localeCompare((b.webkitRelativePath || b.name).normalize("NFC"), undefined, {numeric:true,sensitivity:"base"}));
  }
  async function openMarkdownFolder(files) {
    const sorted = sortMarkdownFiles(files);
    if (!sorted.length) { showStatus("No Markdown files were found in that folder.", true, !reader.hidden); return; }
    markdownFolderFiles = sorted; markdownFolderIndex = 0; await openMarkdownFile(sorted[0], sorted, 0);
  }
  async function openFolderMarkdownAt(index) {
    if (isLoading || index < 0 || index >= markdownFolderFiles.length) return;
    await openMarkdownFile(markdownFolderFiles[index], markdownFolderFiles, index);
  }
  function loadMarkdownReaderSettings() {
    try {
      const saved = JSON.parse(window.localStorage.getItem(markdownReaderSettingsKey) || "{}");
      markdownFontSize = Number.isFinite(saved.fontSize) ? Math.max(15, Math.min(24, saved.fontSize)) : 18;
      readingTheme.value = ["light","warm","dark"].includes(saved.theme) ? saved.theme : "light";
      readingFont.value = ["vazirmatn","amiri"].includes(saved.font) ? saved.font : "vazirmatn";
      shell.dataset.readingFont = readingFont.value;
    } catch (_) { markdownFontSize = 18; readingTheme.value = "light"; readingFont.value = "vazirmatn"; shell.dataset.readingFont = readingFont.value; }
  }
  function saveMarkdownReaderSettings() {
    try { window.localStorage.setItem(markdownReaderSettingsKey, JSON.stringify({fontSize:markdownFontSize,theme:readingTheme.value,font:readingFont.value})); }
    catch (_) { showReaderStatus("Could not save reading preferences.", true); }
  }
  function setMarkdownFontSize(delta) {
    markdownFontSize = Math.max(15, Math.min(24, markdownFontSize + delta));
    markdownArticle.style.setProperty("--reading-size", markdownFontSize + "px"); saveMarkdownReaderSettings();
  }
  loadMarkdownReaderSettings();

  async function openFile(file) {
    if (isLoading || !file) return;
    const extension = file.name.toLowerCase().split(".").pop();
    if (["md", "markdown", "mdown", "mkdn"].includes(extension)) { void openMarkdownFile(file); return; }
    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf" && file.type !== "application/x-pdf") {
      showStatus("Please choose a PDF or Markdown (.md) file.", true, Boolean(pdfDocument) || isMarkdownDocument);
      return;
    }
    if (!file.size || file.size > maxFileBytes) {
      showStatus("PDF files must be larger than 0 bytes and no larger than 100 MB.", true, Boolean(pdfDocument));
      return;
    }
    if (!pdfjsLib) {
      showStatus("The PDF viewer could not load. Close and reopen the app, then try again.", true, Boolean(pdfDocument));
      return;
    }

    markdownFolderFiles = []; markdownFolderIndex = -1; updateMarkdownFolderNavigation();
    const sequence = ++loadSequence;
    setLoading(true, "Opening your PDF on this device…");
    try {
      await disposeDocument();
      if (sequence !== loadSequence) return;
      activeFile = file;
      const data = new Uint8Array(await file.arrayBuffer());
      if (sequence !== loadSequence) return;

      loadingTask = pdfjsLib.getDocument({
        data,
        cMapUrl: new URL("./vendor/pdfjs/cmaps/", document.baseURI).href,
        cMapPacked: true,
        standardFontDataUrl: new URL("./vendor/pdfjs/standard_fonts/", document.baseURI).href,
        useWorkerFetch: false,
        isEvalSupported: false,
      });
      loadingTask.onProgress = ({ loaded, total }) => {
        if (sequence !== loadSequence || !total) return;
        const percent = Math.max(1, Math.min(100, Math.round(loaded * 100 / total)));
        progressFill.style.width = `${percent}%`;
        showStatus(`Reading PDF locally · ${percent}%`);
      };

      const loadedDocument = await loadingTask.promise;
      if (sequence !== loadSequence) {
        await loadedDocument.destroy();
        return;
      }
      if (!loadedDocument.numPages) throw new Error("This PDF does not contain any pages.");
      const identity = await identifyPdf(loadedDocument, file, sequence);
      if (sequence !== loadSequence) {
        await loadedDocument.destroy();
        return;
      }
      if (!identity) throw new Error("Could not identify this PDF.");
      pdfDocument = loadedDocument;
      activeDocumentKey = identity.key;
      documentState = identity.state;
      activePdfId = identity.state.pdfId;
      activePageTexts = identity.pageTexts;
      markdownCachePromise = null;
      currentPage = documentState.page;
      zoomFactor = 1;
      fitWholePage = true;
      $("#doc-name").textContent = file.name;
      $("#doc-meta").textContent = `${(file.size / (1024 * 1024)).toFixed(file.size < 1024 * 1024 ? 3 : 1)} MB · rendered from the original PDF`;
      reader.hidden = false;
      landing.hidden = true;
      shell.classList.remove("markdown-reading");
      pageStage.hidden = false;
      markdownArticle.hidden = true;
      document.querySelectorAll(".pdf-only").forEach((node) => { node.hidden = false; });
      shell.classList.add("reading");
      setControlsHidden(false);
      scheduleControlsHide();
      setLoading(false);
      await renderPage(currentPage, { scrollTop: false });
      if (sequence === loadSequence) {
        const cacheAttempt = ensureMarkdownCache(activePdfId, loadedDocument.numPages, activePageTexts, sequence);
        markdownCachePromise = cacheAttempt.catch((error) => {
          if (sequence === loadSequence) markdownCachePromise = null;
          const message = error instanceof Error ? error.message : String(error);
          showReaderStatus(`Could not save PDF Markdown: ${message}`, true);
          throw error;
        });
        void markdownCachePromise.catch(() => {}); // Keep the original PDF readable if Markdown caching fails.
      }
    } catch (error) {
      if (sequence !== loadSequence) return;
      await disposeDocument();
      shell.classList.remove("reading");
      window.clearTimeout(controlsHideTimer);
      reader.hidden = true;
      landing.hidden = false;
      const message = error instanceof Error ? error.message : String(error);
      const userMessage = /password/i.test(message)
        ? "This PDF is password-protected. Unlock it and try again."
        : `Could not open this PDF: ${message}`;
      showStatus(userMessage, true);
    } finally {
      if (sequence === loadSequence) {
        setLoading(false);
        input.value = "";
      }
    }
  }

  function choosePdf() {
    if (!isLoading) input.click();
  }
  chooseButton.addEventListener("click", choosePdf);
  chooseFolderButton.addEventListener("click", () => { if (!isLoading) folderInput.click(); });
  openFolderButton.addEventListener("click", () => { if (!isLoading) folderInput.click(); });
  folderInput.addEventListener("change", () => { const files=folderInput.files; if(files?.length) void openMarkdownFolder(files); folderInput.value=""; });
  markdownPreviousButton.addEventListener("click", () => void openFolderMarkdownAt(markdownFolderIndex - 1));
  markdownNextButton.addEventListener("click", () => void openFolderMarkdownAt(markdownFolderIndex + 1));
  fontSmallerButton.addEventListener("click", () => setMarkdownFontSize(-1));
  fontLargerButton.addEventListener("click", () => setMarkdownFontSize(1));
  readingTheme.addEventListener("change", () => { shell.dataset.readingTheme=readingTheme.value; saveMarkdownReaderSettings(); });
  readingFont.addEventListener("change", () => { shell.dataset.readingFont=readingFont.value; saveMarkdownReaderSettings(); });
  $("#open-another").addEventListener("click", choosePdf);
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) void openFile(file);
  });

  dropzone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choosePdf();
    }
  });

  for (const eventName of ["dragenter", "dragover"]) {
    shell.addEventListener(eventName, (event) => {
      event.preventDefault();
      if (!isLoading) shell.classList.add("dragging");
    });
  }
  for (const eventName of ["dragleave", "drop"]) {
    shell.addEventListener(eventName, (event) => {
      event.preventDefault();
      if (eventName === "dragleave" && event.relatedTarget && shell.contains(event.relatedTarget)) return;
      shell.classList.remove("dragging");
    });
  }
  shell.addEventListener("drop", (event) => {
    const files=Array.from(event.dataTransfer?.files || []);
    if(files.length>1){void openMarkdownFolder(files);return;}
    if(files[0]) void openFile(files[0]);
  });

  previousButton.addEventListener("click", () => {
    if (!isLoading && currentPage > 1) void renderPage(currentPage - 1);
  });
  nextButton.addEventListener("click", () => {
    if (!isLoading && pdfDocument && currentPage < pdfDocument.numPages) void renderPage(currentPage + 1);
  });
  pageInput.addEventListener("change", () => {
    if (!pdfDocument) return;
    const requestedPage = Number.parseInt(pageInput.value, 10);
    if (!Number.isFinite(requestedPage)) {
      pageInput.value = String(currentPage);
      return;
    }
    void renderPage(Math.max(1, Math.min(pdfDocument.numPages, requestedPage)));
  });
  pageInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      pageInput.blur();
    }
  });

  $("#open-settings").addEventListener("click", openSettings);
  $("#close-settings").addEventListener("click", closeSettings);
  $("#cancel-settings").addEventListener("click", closeSettings);
  settingsDialog.addEventListener("click", (event) => { if (event.target === settingsDialog) closeSettings(); });
  settingsForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = targetLanguageInput.value.trim();
    if (!value) { targetLanguageInput.focus(); return; }
    targetLanguage = value.slice(0, 80);
    try {
      window.localStorage.setItem(settingsStorageKey, JSON.stringify({ targetLanguage }));
      closeSettings();
      if (reader.hidden) showStatus(`Target language saved: ${targetLanguage}.`);
      else showReaderStatus(`Target language saved: ${targetLanguage}.`);
    } catch (_) {
      targetLanguage = "";
      showStatus("Could not save settings in this browser. Check its storage permissions.", true, !reader.hidden);
    }
  });
  $("#close-translation").addEventListener("click", closeTranslation);
  translateSelectionButton.addEventListener("click", () => void runSelectionCommand("translate", "Translation", translateSelectionButton, "Translating selected text…"));
  explainSelectionButton.addEventListener("click", () => void runSelectionCommand("explain", "Simple explanation", explainSelectionButton, "Explaining selected text…"));
  highlightSelectionButton.addEventListener("click", addSelectionHighlight);
  const refreshSelectionAction = () => window.requestAnimationFrame(positionSelectionAction);
  window.addEventListener("selectionchange", refreshSelectionAction);
  textLayerContainer.addEventListener("pointerup", refreshSelectionAction);
  markdownArticle.addEventListener("pointerup", refreshSelectionAction);
  textLayerContainer.addEventListener("mouseup", refreshSelectionAction);
  markdownArticle.addEventListener("mouseup", refreshSelectionAction);
  textLayerContainer.addEventListener("touchend", refreshSelectionAction, { passive: true });
  markdownArticle.addEventListener("touchend", refreshSelectionAction, { passive: true });
  readerBody.addEventListener("scroll", () => { if (!selectionAction.hidden) positionSelectionAction(); }, { passive: true });
  window.addEventListener("resize", () => { if (!selectionAction.hidden) positionSelectionAction(); });
  for (const button of [highlightSelectionButton, translateSelectionButton, explainSelectionButton]) button.addEventListener("mousedown", (event) => event.preventDefault());
  shell.addEventListener("pointermove", revealControls, { passive: true });
  shell.addEventListener("pointerdown", revealControls, { passive: true });
  shell.addEventListener("focusin", revealControls);
  shell.addEventListener("keydown", revealControls);
  zoomOutButton.addEventListener("click", () => {
    if (!pdfDocument || isLoading) return;
    fitWholePage = false;
    const currentIndex = zoomSteps.findIndex((step) => step >= zoomFactor - 0.001);
    zoomFactor = zoomSteps[Math.max(0, (currentIndex < 0 ? zoomSteps.length - 1 : currentIndex) - 1)];
    setZoomLabel();
    void renderPage(currentPage, { scrollTop: false });
  });
  zoomInButton.addEventListener("click", () => {
    if (!pdfDocument || isLoading) return;
    fitWholePage = false;
    const currentIndex = zoomSteps.findIndex((step) => step > zoomFactor + 0.001);
    if (currentIndex >= 0) zoomFactor = zoomSteps[currentIndex];
    setZoomLabel();
    void renderPage(currentPage, { scrollTop: false });
  });
  fitPageButton.addEventListener("click", () => {
    if (!pdfDocument || isLoading) return;
    fitWholePage = false;
    zoomFactor = 1;
    setZoomLabel();
    void renderPage(currentPage, { scrollTop: false });
  });

  window.addEventListener("keydown", (event) => {
    if(isMarkdownDocument && markdownFolderFiles.length>1 && !isLoading && !(event.target instanceof HTMLInputElement) && !event.altKey && !event.ctrlKey && !event.metaKey){
      if(event.key==="PageUp"){event.preventDefault();void openFolderMarkdownAt(markdownFolderIndex-1);return;}
      if(event.key==="PageDown"){event.preventDefault();void openFolderMarkdownAt(markdownFolderIndex+1);return;}
    }
    if (!pdfDocument || isLoading || event.altKey || event.metaKey) return;
    if (event.ctrlKey && (event.key === "+" || event.key === "=" || event.key === "-")) {
      event.preventDefault();
      (event.key === "-" ? zoomOutButton : zoomInButton).click();
      return;
    }
    if (event.target instanceof HTMLInputElement) return;
    if (event.key === "ArrowLeft" || event.key === "PageUp") {
      event.preventDefault();
      if (currentPage > 1) void renderPage(currentPage - 1);
    } else if (event.key === "ArrowRight" || event.key === "PageDown") {
      event.preventDefault();
      if (currentPage < pdfDocument.numPages) void renderPage(currentPage + 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      void renderPage(1);
    } else if (event.key === "End") {
      event.preventDefault();
      void renderPage(pdfDocument.numPages);
    }
  });

  window.addEventListener("resize", () => {
    if (!pdfDocument || reader.hidden) return;
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => void renderPage(currentPage, { scrollTop: false }), 180);
  });

  window.addEventListener("beforeunload", saveDocumentState);
  setNavigationState();
  updateMarkdownFolderNavigation();
  import(new URL("./vendor/pdfjs/pdf.min.mjs", document.baseURI).href)
    .then((library) => {
      pdfjsLib = library;
      pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs/pdf.worker.min.mjs", document.baseURI).href;
      showStatus("Your PDF stays on this device.");
    })
    .catch((error) => {
      showStatus(`Could not start the local PDF viewer: ${error instanceof Error ? error.message : String(error)}`, true);
    });
})();