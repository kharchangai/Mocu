import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MarkdownRenderer } from "./MarkdownRenderer";
import { registerJavaScriptDemo } from "../../services/javascriptDemoRegistry";

const renderMarkdown = (content: string): string =>
  renderToStaticMarkup(createElement(MarkdownRenderer, { content }));

describe("MarkdownRenderer math", () => {
  it("renders inline dollar-delimited formulas as KaTeX", () => {
    const html = renderMarkdown("Energy: $E = mc^2$");

    expect(html).toContain('class="katex"');
    expect(html).toContain("mc");
    expect(html).not.toContain("$E = mc^2$");
  });

  it("renders display formulas as KaTeX", () => {
    const html = renderMarkdown("$$\n\\frac{a}{b}\n$$");

    expect(html).toContain('class="katex-display"');
    expect(html).toContain('class="katex"');
    expect(html).toContain("<mfrac>");
  });

  it("keeps math-like text inside code blocks as code", () => {
    const html = renderMarkdown("```text\n$E = mc^2$\n```");

    expect(html).toContain("$E = mc^2$");
    expect(html).not.toContain('class="katex"');
  });
});


describe("MarkdownRenderer interactive JavaScript demos", () => {
  it("requires explicit activation of a saved legacy preview", () => {
    const id = registerJavaScriptDemo({
      title: "Slope calculator",
      javascript: "root.textContent = 'slope';",
      css: "",
      height: 360,
    });
    for (const content of [`![Interactive JavaScript demo](mocu-interactive-js:${id})`, `\`\`\`mocu-js\nmocu-interactive-js:${id}\n\`\`\``]) {
      const html = renderMarkdown(content);
      expect(html).toContain("Open saved preview");
      expect(html).toContain("Slope calculator");
      expect(html).not.toContain("root.textContent");
      expect(html).not.toContain("<iframe");
    }
  });

  it("does not execute ordinary JavaScript code fences", () => {
    const html = renderMarkdown("```javascript\nroot.textContent = 'not executed';\n```");

    expect(html).toContain("not executed");
    expect(html).not.toContain("<iframe");
  });
});

describe("MarkdownRenderer inline visual placement", () => {
  it("replaces only the matching root paragraph and keeps stale data readable", async () => {
    const { processInlineAnswer } = await import("../../../services/ai/inlineVisualAnswer");
    const spec = { version:1,kind:"chart",title:"Trend",summary:"A clear trend.",source:{kind:"hypothetical"},type:"line",xLabel:"Time",x:[0,1],series:[{name:"Orders",unit:"orders",values:[0,2]}] };
    const result = processInlineAnswer("Intro\n\n\`\`\`mocu-visual\n"+JSON.stringify(spec)+"\n\`\`\`\n\nAfter",true);
    const html = renderToStaticMarkup(createElement(MarkdownRenderer,{content:result.content,visuals:result.visuals}));
    expect(html).toContain("inline-visual-chart");
    expect(html).toContain("Intro");
    expect(html).toContain("After");
    const stale = renderToStaticMarkup(createElement(MarkdownRenderer,{content:"NEW "+result.content,visuals:result.visuals}));
    expect(stale).not.toContain("inline-visual-chart");
    expect(stale).toContain("A clear trend.");
  });
});
