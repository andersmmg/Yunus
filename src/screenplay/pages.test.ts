import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";

import { documentExtensions } from "../editor/schema";
import {
  SCREENPLAY_LINES_PER_PAGE,
  estimateScreenplayContentPages,
  estimateScreenplayPages,
  paginateScreenplayElements,
  type ScreenplayElement,
} from "./pages";

const schema = getSchema(documentExtensions());

function line(kind: string, text?: string, attrs: Record<string, unknown> = {}) {
  return {
    type: "screenplayLine",
    attrs: { kind, ...attrs },
    ...(text ? { content: [{ type: "text", text }] } : {}),
  };
}

function doc(content: ReturnType<typeof line>[]) {
  return schema.nodeFromJSON({ type: "doc", content });
}

function action(text: string) {
  return line("action", text);
}

const element = (
  kind: ScreenplayElement["kind"],
  text: string,
  spaced = true,
): ScreenplayElement => ({
  kind,
  text,
  ...(spaced ? {} : { spaced: false }),
});

describe("estimateScreenplayPages", () => {
  it("gives an empty scene one page and no breaks", () => {
    expect(estimateScreenplayPages(doc([]))).toEqual({ pages: 1, breaks: [] });
    expect(estimateScreenplayPages(doc([line("action")]))).toEqual({ pages: 1, breaks: [] });
  });

  it("starts a new page before the line that passes 57 slots", () => {
    const blocks = Array.from({ length: 29 }, (_, index) => action(`Action ${index + 1}.`));
    expect(estimateScreenplayPages(doc(blocks)).pages).toBe(1);
    blocks.push(action("Action 30."));
    const estimate = estimateScreenplayPages(doc(blocks));
    expect(SCREENPLAY_LINES_PER_PAGE).toBe(57);
    expect(estimate.pages).toBe(2);
    expect(estimate.breaks).toHaveLength(1);
    expect(estimate.breaks[0]!.page).toBe(2);
    const offsets: number[] = [];
    const parsed = doc(blocks);
    parsed.forEach((_node, offset) => offsets.push(offset));
    expect(estimate.breaks[0]!.from).toBe(offsets[29]);
  });

  it("counts stored chapter-view documents with the same pagination", () => {
    const blocks = Array.from({ length: 30 }, (_, index) => action(`Action ${index + 1}.`));
    const stored = { type: "doc", content: blocks } as never;
    expect(estimateScreenplayContentPages(stored)).toBe(estimateScreenplayPages(doc(blocks)).pages);
    expect(estimateScreenplayContentPages(stored)).toBe(2);
  });

  it("counts wrapped action lines as extra slots", () => {
    const blocks = Array.from({ length: 27 }, (_, index) => action(`Action ${index + 1}.`));
    // 27 short actions take 54 slots. 116 characters wrap to two lines plus a blank, for 57.
    expect(estimateScreenplayPages(doc([...blocks, action("x".repeat(116))])).pages).toBe(1);
    const over = action("x".repeat(175));
    const estimate = estimateScreenplayPages(doc([...blocks, over]));
    expect(estimate.pages).toBe(2);
    expect(estimate.breaks).toHaveLength(1);
    expect(doc([...blocks, over]).nodeAt(estimate.breaks[0]!.from)?.textContent).toBe(
      "x".repeat(175),
    );
  });

  it("counts single-spaced action lines without a blank line after each one", () => {
    const tight = (text: string) => ({ ...action(text), attrs: { kind: "action", spaced: false } });
    const blocks = Array.from({ length: 57 }, (_, index) => tight(`Action ${index + 1}.`));
    expect(estimateScreenplayPages(doc(blocks)).pages).toBe(1);
    const over = [...blocks, tight("Action 58.")];
    const estimate = estimateScreenplayPages(doc(over));
    expect(estimate.pages).toBe(2);
    expect(doc(over).nodeAt(estimate.breaks[0]!.from)?.textContent).toBe("Action 58.");
  });
});

describe("paginateScreenplayElements", () => {
  it("splits dialogue with MORE and a CONT'D cue on the next page", () => {
    const elements: ScreenplayElement[] = [
      ...Array.from({ length: 26 }, (_, index) => element("action", `Action ${index + 1}.`)),
      element("character", "MAYA", false),
      element("dialogue", "word ".repeat(30).trim()),
    ];
    const paged = paginateScreenplayElements(elements);
    expect(paged.pages).toBe(2);
    expect(
      paged.pagesOfLines[0]!.lines.at(-1)!
        .chars.map((c) => c.ch)
        .join(""),
    ).toBe("(MORE)");
    expect(paged.pagesOfLines[1]!.lines[0]!.kind).toBe("character");
    expect(paged.pagesOfLines[1]!.lines[0]!.chars.map((c) => c.ch).join("")).toBe("MAYA (CONT'D)");
    expect(paged.pagesOfLines[1]!.lines[1]!.kind).toBe("dialogue");
  });

  it("keeps one dialogue line before MORE when more pages of speech follow", () => {
    const elements: ScreenplayElement[] = [
      ...Array.from({ length: 27 }, (_, index) => element("action", `Action ${index + 1}.`)),
      element("character", "MAYA", false),
      element("dialogue", "word ".repeat(60).trim()),
    ];
    const paged = paginateScreenplayElements(elements);
    expect(paged.pages).toBe(2);
    expect(
      paged.pagesOfLines[0]!.lines.at(-1)!
        .chars.map((c) => c.ch)
        .join(""),
    ).toBe("(MORE)");
    expect(
      paged.pagesOfLines[0]!.lines.at(-2)!
        .chars.map((c) => c.ch)
        .join(""),
    ).toBe("word word word word word word word");
    expect(paged.pagesOfLines[1]!.lines[0]!.chars.map((c) => c.ch).join("")).toBe("MAYA (CONT'D)");
  });

  it("wraps trailing action spaces onto a blank line when they pass the line width", () => {
    const long = element("action", `${"x".repeat(58)}  `);
    const short = element("action", "Short line.  ");
    const paged = paginateScreenplayElements([long, short]);
    const lines = paged.pagesOfLines[0]!.lines;
    expect(lines.map((line_) => line_.chars.map((c) => c.ch).join(""))).toEqual([
      "x".repeat(58),
      "",
      "Short line.",
    ]);
    expect(lines[1]!.gapAfter).toBe(true);
  });

  it("moves a cue to the next page instead of leaving it alone at the bottom", () => {
    const elements: ScreenplayElement[] = [
      ...Array.from({ length: 28 }, (_, index) => element("action", `Action ${index + 1}.`)),
      element("character", "MAYA", false),
      element("dialogue", "Hello."),
    ];
    const paged = paginateScreenplayElements(elements);
    expect(paged.pages).toBe(2);
    expect(paged.pagesOfLines[0]!.lines.at(-1)!.kind).toBe("action");
    expect(paged.pagesOfLines[1]!.lines[0]!.kind).toBe("character");
    expect(paged.pagesOfLines[1]!.lines[1]!.kind).toBe("dialogue");
  });

  it("keeps every page within the 57-slot grid on a long scene", () => {
    const elements: ScreenplayElement[] = [];
    for (let index = 0; index < 80; index += 1) {
      elements.push(
        element("action", `Action ${index + 1} crosses the cold valley toward the gate.`),
      );
      if (index % 3 === 0) {
        elements.push(element("sceneHeading", `INT. ROOM ${index + 1} - DAY`));
        elements.push(element("character", "MAYA", false));
        elements.push(
          element("dialogue", "We should keep moving before the snow closes the road."),
        );
      }
    }
    const paged = paginateScreenplayElements(elements);
    expect(paged.pages).toBeGreaterThan(1);
    for (const page of paged.pagesOfLines) {
      const slots = page.lines.length + page.lines.filter((line_) => line_.gapAfter).length;
      expect(slots).toBeLessThanOrEqual(SCREENPLAY_LINES_PER_PAGE);
      expect(page.lines.length).toBeGreaterThan(0);
    }
  });
});
