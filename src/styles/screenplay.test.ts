import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const css = readFileSync(resolve("src/styles/screenplay.scss"), "utf8");
const flat = css.replace(/\s+/g, " ");

describe("screenplay layout", () => {
  it("scales the Letter page, margins and Courier Prime 12pt text with the writing text size", () => {
    const page = css.slice(
      css.indexOf(".write-page.is-screenplay {"),
      css.indexOf(".write-page.is-screenplay .prose {"),
    );
    expect(page).toContain("width: calc(8.5in * var(--content-scale))");
    expect(page).toContain("min-width: calc(8.5in * var(--content-scale))");
    expect(page).toContain("max-width: none");
    expect(page).toContain("min-height: calc(11in * var(--content-scale))");
    expect(page).toContain("padding: calc(1in * var(--content-scale))");
    expect(page).toContain('font-family: "Courier Prime"');
    expect(page).toContain("font-size: calc(16px * var(--content-scale))");
    expect(css).toContain("padding-top: calc(1in * var(--content-scale))");
    expect(css).toContain("padding-bottom: calc(1in * var(--content-scale))");
  });

  it("uses the same scaled page in the chapter view read page", () => {
    expect(css).toContain(".write-page.is-screenplay {");
    expect(css).not.toMatch(/\.read-page\.is-screenplay \{[^}]*width:/);
  });

  it("sets the script indents in ch", () => {
    expect(css).toContain('[data-screenplay-kind="character"]');
    expect(css).toContain("margin-left: 27ch");
    expect(css).toContain('[data-screenplay-kind="parenthetical"]');
    expect(css).toContain("margin-left: 21ch");
    expect(css).toContain("width: 25ch");
    expect(css).toContain("max-width: calc(100% - 21ch)");
    expect(css).toContain('[data-screenplay-kind="dialogue"]');
    expect(css).toContain("margin-left: 15ch");
    expect(css).toContain("width: 35ch");
    expect(css).toContain('[data-screenplay-kind="transition"]');
    expect(css).toContain("text-align: right");
    expect(css).toContain("text-indent: 0");
  });

  it("keeps the caret inside the line box so erased lines leave no marks", () => {
    const rule = css.slice(css.indexOf(".write-page.is-screenplay .prose-screenplay > p {"));
    const lineHeight = Number(rule.match(/line-height:\s*([\d.]+)/)?.[1]);
    expect(lineHeight).toBeGreaterThanOrEqual(1.25);
    expect(rule).toContain("margin: 0 0 0.75em");
    expect(css).toContain('[data-screenplay-spaced="false"]');
    expect(css).toContain("margin-bottom: 0");
  });

  it("scrolls the editor sideways instead of shrinking the page", () => {
    expect(css).toContain(".scene-layout.is-screenplay .write-scroll");
    expect(css).toContain(".write-scroll.is-screenplay");
    expect(css).toContain("overflow-x: auto");
  });

  it("applies the screenplay page to the chapter view and keeps cue lines in capitals", () => {
    for (const kind of ["sceneHeading", "character", "transition"]) {
      expect(flat).toContain(
        `.read-page.is-screenplay .prose-screenplay > .screenplay-line[data-screenplay-kind="${kind}"]`,
      );
    }
    expect(css).toContain("text-transform: uppercase");
  });

  it("scopes line rules to the page so page paragraph rules cannot win", () => {
    for (const kind of [
      "sceneHeading",
      "action",
      "character",
      "parenthetical",
      "dialogue",
      "transition",
    ]) {
      expect(flat).toContain(
        `.write-page.is-screenplay .prose-screenplay > .screenplay-line[data-screenplay-kind="${kind}"]`,
      );
    }
    expect(css).toContain(".write-scroll.is-typewriter .write-page.is-screenplay");
  });

  it("styles the line type select to sit in the toolbar", () => {
    expect(css).toContain(".write-page.is-screenplay .toolbar .screenplay-kind-select");
    expect(css).toContain("height: 1.75rem");
  });

  it("draws light page break guides with theme tokens", () => {
    expect(css).toContain(".write-page.is-screenplay .prose-screenplay {\n  position: relative;");
    expect(css).toContain(".screenplay-line.screenplay-page-break::before");
    expect(css).toContain(".screenplay-line.screenplay-page-break::after");
    expect(css).toContain("border-top: 1px dashed var(--border-strong)");
    expect(css).toContain("color: var(--text-muted)");
    expect(css).toContain("content: attr(data-screenplay-page)");
  });

  it("uses the writing font on the font class without changing the page or grid", () => {
    expect(flat).toContain(
      ".write-page.is-screenplay.is-writing-font, .write-page.is-screenplay.is-writing-font .prose",
    );
    expect(css).toContain("font-family: var(--writing-font, var(--font-prose))");
    const fontRule = css.slice(
      css.indexOf(".write-page.is-screenplay.is-writing-font,"),
      css.indexOf("}", css.indexOf(".write-page.is-screenplay.is-writing-font,")),
    );
    expect(fontRule).not.toContain("width");
    expect(fontRule).not.toContain("padding");
    expect(fontRule).not.toContain("line-height");
    expect(css).toContain("margin-left: 16.2em");
    expect(css).toContain("margin-left: 12.6em");
    expect(css).toContain("width: 15em");
    expect(css).toContain("max-width: calc(100% - 12.6em)");
    expect(css).toContain("margin-left: 9em");
    expect(css).toContain("width: 21em");
    expect(css).toContain("max-width: calc(100% - 9em)");
  });

  it("uses theme tokens and does not take the general page or line style", () => {
    expect(css).not.toContain("--writing-page-width");
    expect(css).not.toContain("--writing-line-height");
    expect(css).not.toContain("data-paragraphs");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).toContain("var(--text)");
    expect(css).toContain("var(--bg)");
    expect(css).toContain("var(--border)");
  });
});
