// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { getSchema } from "@tiptap/core";

import { documentExtensions } from "../editor/schema";
import { docFromElements, type FountainElement } from "../screenplay/fountain";
import { estimateScreenplayPages } from "../screenplay/pages";
import { buildScreenplayPrintDocument } from "./print/document";
import { formatById } from "./registry";
import { fixtureInput, fixtureSnapshot } from "./testFixture";
import type { ExportOptions, ExportSnapshot } from "./types";
import type { Node } from "../lib/types";

const schema = getSchema(documentExtensions());

const action = (text: string): FountainElement => ({ kind: "action", text });
const heading = (text: string): FountainElement => ({ kind: "sceneHeading", text });
const character = (text: string): FountainElement => ({ kind: "character", text });
const dialogue = (text: string): FountainElement => ({ kind: "dialogue", text });
const parenthetical = (text: string): FountainElement => ({ kind: "parenthetical", text });
const transition = (text: string): FountainElement => ({ kind: "transition", text });
const centered = (text: string): FountainElement => ({ kind: "centered", text });
const pageBreak = (): FountainElement => ({ kind: "pageBreak", text: "" });

function sceneNode(
  base: Node,
  id: string,
  title: string,
  position: number,
  parentId: string | null,
  elements: FountainElement[],
): Node {
  return {
    ...base,
    id,
    title,
    position,
    parentId,
    kind: "scene",
    content: docFromElements(elements),
  };
}

function screenplaySnapshot(
  scenes: {
    id: string;
    title: string;
    position: number;
    elements: FountainElement[];
    parentId?: string | null;
  }[],
): ExportSnapshot {
  const snapshot = fixtureSnapshot();
  const chapter = snapshot.nodes.find((node) => node.id === "ch-1")!;
  const sceneBase = snapshot.nodes.find((node) => node.id === "scene-gate")!;
  snapshot.books = snapshot.books.slice(0, 1);
  snapshot.books[0] = {
    ...snapshot.books[0]!,
    title: "The Silver Road",
    author: "Élodie Writer",
  };
  snapshot.nodes = [
    { ...chapter, title: "Arrival", parentId: null, position: 0, content: docFromElements([]) },
    ...scenes.map((scene) =>
      sceneNode(
        sceneBase,
        scene.id,
        scene.title,
        scene.position,
        scene.parentId ?? "ch-1",
        scene.elements,
      ),
    ),
  ];
  return snapshot;
}

const bookOptions: Partial<ExportOptions> = { scope: "book", bookId: "book-1" };
const sceneOptions = (sceneId = "scene-1"): Partial<ExportOptions> => ({
  scope: "scene",
  bookId: "book-1",
  sceneId,
});

function parse(html: string): Document {
  return new DOMParser().parseFromString(
    `<!doctype html><html><body>${html}</body></html>`,
    "text/html",
  );
}

const pagesOf = (root: ParentNode) => [...root.querySelectorAll(".screenplay-page")];
const linesOf = (root: ParentNode) => [...root.querySelectorAll(".screenplay-line")];
const firstLineOfPage = (page: Element) => page.querySelector(".screenplay-line")!;

describe("screenplay PDF format", () => {
  it("is a print format beside Fountain, with scene and book scopes", () => {
    const format = formatById("screenplay-pdf");
    expect(format.group).toBe("novel");
    expect(format.engine).toBe("print");
    expect(format.extension({} as ExportOptions)).toBe("pdf");
    expect(format.scopes).toEqual(["scene", "book"]);
    expect(format.name).toBe("Screenplay PDF");
  });

  it("lays out A4 pages with the standard 12pt screenplay grid and line positions", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: [heading("INT. THE GATE - NIGHT"), action("A rider enters.")],
      },
    ]);
    const made = buildScreenplayPrintDocument(fixtureInput(sceneOptions(), snapshot));
    expect(made.css).toContain(
      "@page { size: 595.28pt 841.89pt; margin: 40pt 69.68pt 78.54pt 108pt; }",
    );
    expect(made.css).toContain(
      ".doc-screenplay { margin: 0; padding: 0; font-family: 'Courier Prime', 'Courier New', monospace; font-size: 12pt; line-height: 16px;",
    );
    expect(made.css).toContain(".screenplay-page { position: relative; height: 719.5pt; overflow: hidden;");
    expect(made.css).toContain(
      '.screenplay-line[data-screenplay-kind="character"] { margin-left: 144pt; text-transform: uppercase; }',
    );
    expect(made.css).toContain(
      '.screenplay-line[data-screenplay-kind="parenthetical"] { margin-left: 108pt; width: 187.2pt; }',
    );
    expect(made.css).toContain(
      '.screenplay-line[data-screenplay-kind="dialogue"] { margin-left: 72pt; width: 259.2pt; }',
    );
    expect(made.css).toContain(
      '.screenplay-line[data-screenplay-kind="transition"] { margin-left: 0; margin-right: 0; text-align: right; text-transform: uppercase; }',
    );
    expect(made.css).not.toContain("title-page");
    expect(made.title).toBe("The Gate");
    expect(made.author).toBe("Élodie Writer");

    const root = parse(made.html);
    expect(root.querySelector(".title-page")).toBeNull();
    expect(linesOf(root).map((line_) => line_.textContent)).toEqual([
      "INT. THE GATE - NIGHT",
      "A rider enters.",
    ]);
  });

  it("puts scene headings, cues and transitions in capitals, and keeps dialogue in its own case", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: [
          heading("int. the gate - night"),
          action("A rider enters."),
          character("maya"),
          parenthetical("(quietly)"),
          dialogue("We leave at dawn."),
          transition("cut to:"),
          transition("match cut to:"),
          transition("cut to black."),
          transition("fade out."),
        ],
      },
    ]);
    const root = parse(buildScreenplayPrintDocument(fixtureInput(sceneOptions(), snapshot)).html);
    const byKind = (kind: string) =>
      [...root.querySelectorAll(`[data-screenplay-kind="${kind}"]`)].map(
        (line_) => line_.textContent,
      );
    expect(byKind("sceneHeading")).toEqual(["INT. THE GATE - NIGHT"]);
    expect(byKind("character")).toEqual(["MAYA"]);
    expect(byKind("parenthetical")).toEqual(["(quietly)"]);
    expect(byKind("dialogue")).toEqual(["We leave at dawn."]);
    expect(byKind("transition")).toEqual([
      "CUT TO:",
      "MATCH CUT TO:",
      "CUT TO BLACK.",
      "FADE OUT.",
    ]);
  });

  it("centers centered lines and starts a new page at a forced page break", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: [
          heading("INT. THE GATE - NIGHT"),
          action("Opening image."),
          pageBreak(),
          centered("BIG FISH"),
          action("The end."),
        ],
      },
    ]);
    const made = buildScreenplayPrintDocument(fixtureInput(sceneOptions(), snapshot));
    expect(made.css).toContain(
      '.screenplay-line[data-screenplay-kind="centered"] { position: relative; left: -19.16pt; margin-left: 0; margin-right: 0; text-align: center; }',
    );
    const root = parse(made.html);
    const pages = pagesOf(root);
    expect(pages.map((page) => page.getAttribute("data-page"))).toEqual(["1", "2"]);
    expect(linesOf(pages[0]!).map((line_) => line_.textContent)).toEqual([
      "INT. THE GATE - NIGHT",
      "Opening image.",
    ]);
    expect(linesOf(pages[1]!).map((line_) => line_.textContent)).toEqual(["BIG FISH", "The end."]);
    expect(pages[1]!.querySelector('[data-screenplay-kind="centered"]')!.textContent).toBe(
      "BIG FISH",
    );
    expect(made.html).not.toContain("====");
    expect(made.html).not.toContain("pageBreak");
  });

  it("renders bold, italic and underline, and keeps them in capitals for cues", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: [
          {
            kind: "action",
            text: "A bold soft quiet line.",
            spans: [
              { text: "A " },
              { text: "bold", marks: ["bold"] },
              { text: " " },
              { text: "soft", marks: ["italic"] },
              { text: " " },
              { text: "quiet", marks: ["underline"] },
              { text: " line." },
            ],
          },
          {
            kind: "character",
            text: "maya",
            spans: [{ text: "maya", marks: ["bold", "underline"] }],
          },
          dialogue("Hello."),
        ],
      },
    ]);
    const made = buildScreenplayPrintDocument(fixtureInput(sceneOptions(), snapshot));
    expect(made.css).toContain(".doc-screenplay strong { font-weight: 700; }");
    expect(made.css).toContain(".doc-screenplay em { font-style: italic; }");
    expect(made.css).toContain(".doc-screenplay u { text-decoration: underline; }");
    const root = parse(made.html);
    expect(linesOf(root)[0]!.innerHTML).toBe(
      "A <strong>bold</strong> <em>soft</em> <u>quiet</u> line.",
    );
    expect(linesOf(root)[1]!.innerHTML).toBe("<strong><u>MAYA</u></strong>");

    const written = buildScreenplayPrintDocument(
      fixtureInput(
        { ...sceneOptions(), screenplayFont: "'OpenDyslexic', sans-serif" },
        snapshot,
      ),
    );
    expect(written.html).toBe(made.html);
    expect(written.css).toContain("font-family: 'OpenDyslexic', sans-serif;");
    expect(written.css).toContain(".doc-screenplay strong { font-weight: 700; }");
  });

  it("keeps emphasis marks when a formatted line wraps", () => {
    const longWord = "bold".repeat(16);
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: [
          {
            kind: "action",
            text: `Start ${longWord} end.`,
            spans: [
              { text: "Start " },
              { text: longWord, marks: ["bold"] },
              { text: " end." },
            ],
          },
        ],
      },
    ]);
    const root = parse(buildScreenplayPrintDocument(fixtureInput(sceneOptions(), snapshot)).html);
    const lines = linesOf(root).map((line_) => line_.innerHTML);
    expect(lines.join("").replace(/<[^>]+>/g, "")).toBe(`Start${longWord} end.`);
    expect(lines.every((line_) => !line_.includes("<strong>") || line_.includes("</strong>"))).toBe(true);
    expect(lines.some((line_) => line_.includes("<strong>"))).toBe(true);
  });

  it("prints single-spaced action and empty lines without adding blank lines", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: [
          { kind: "action", text: "First.", spaced: false },
          { kind: "action", text: "Second." },
          { kind: "action", text: "", spaced: false },
          action("After."),
        ],
      },
    ]);
    const made = buildScreenplayPrintDocument(fixtureInput(sceneOptions(), snapshot));
    expect(made.css).toContain("height: 16px; min-height: 16px; line-height: 16px;");
    expect(made.css).toContain('.screenplay-line[data-screenplay-spaced="false"] { margin-bottom: 0; }');
    const lines = linesOf(parse(made.html));
    expect(lines.map((line_) => line_.textContent)).toEqual(["First.", "Second.", "", "After."]);
    expect(lines[0]!.getAttribute("data-screenplay-spaced")).toBe("false");
    expect(lines[1]!.getAttribute("data-screenplay-spaced")).toBeNull();
    expect(lines[2]!.getAttribute("data-screenplay-spaced")).toBe("false");
  });

  it("prints an empty dialogue line inside the dialogue block without extra blanks", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: [
          { kind: "character", text: "MAYA", spaced: false },
          { kind: "dialogue", text: "Hello.", spaced: false },
          { kind: "dialogue", text: "", spaced: false },
          dialogue("World."),
        ],
      },
    ]);
    const lines = linesOf(
      parse(buildScreenplayPrintDocument(fixtureInput(sceneOptions(), snapshot)).html),
    );
    expect(lines.map((line_) => line_.textContent)).toEqual(["MAYA", "Hello.", "", "World."]);
    expect(lines.slice(0, 3).map((line_) => line_.getAttribute("data-screenplay-spaced"))).toEqual([
      "false",
      "false",
      "false",
    ]);
    expect(lines[2]!.getAttribute("data-screenplay-kind")).toBe("dialogue");
  });

  it("leaves the first script page unnumbered and puts 2. and 3. on later pages", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: Array.from({ length: 60 }, (_, index) => action(`Action ${index + 1}.`)),
      },
    ]);
    const made = buildScreenplayPrintDocument(fixtureInput(sceneOptions(), snapshot));
    const root = parse(made.html);
    const pages = pagesOf(root);
    expect(pages).toHaveLength(3);
    expect(pages.map((page) => page.querySelector(".screenplay-page-number")!.textContent)).toEqual([
      "",
      "2.",
      "3.",
    ]);
    expect(pages[0]!.classList.contains("new-page")).toBe(false);
    expect(pages[1]!.classList.contains("new-page")).toBe(true);
  });
});

describe("screenplay PDF title page", () => {
  it("starts a book export with a metadata title page and numbers script pages from 1", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: Array.from({ length: 30 }, (_, index) => action(`Action ${index + 1}.`)),
      },
    ]);
    snapshot.books[0]!.copyright = "© 2024 A. Writer";
    snapshot.books[0]!.publishing = {
      fountainTitlePage: [
        { key: "Source", value: "based on a true story" },
        { key: "Draft date", value: "March 2024" },
        { key: "Contact", value: "A. Writer\nwriter@example.com" },
        { key: "Copyright", value: "© 2024 A. Writer" },
        { key: "Notes", value: "a note" },
        { key: "Studio", value: "Example Pictures" },
      ],
    };
    const made = buildScreenplayPrintDocument(fixtureInput(bookOptions, snapshot));
    expect(made.css).toContain("@page title-page { margin: 34.54pt 93.6pt 84pt 93.6pt; }");
    expect(made.css).toContain(
      ".doc-screenplay .title-page { page: title-page; box-sizing: border-box; padding: 216.58pt 9.52pt 0 0;",
    );
    expect(made.css).toContain(
      ".doc-screenplay .title-page h1 { font-family: 'Courier Prime', 'Courier New', monospace; font-size: 12pt; font-weight: 400; line-height: 16px; margin: 0; text-align: center; text-transform: uppercase; }",
    );
    const root = parse(made.html);
    const titlePage = root.querySelector("main > .title-page");
    expect(titlePage).not.toBeNull();
    expect(titlePage!.querySelector(".screenplay-title")!.textContent).toBe("The Silver Road");
    expect(titlePage!.querySelector(".screenplay-title-credit")!.textContent).toBe("written by");
    expect(titlePage!.querySelector(".screenplay-title-author")!.textContent).toBe("Élodie Writer");
    expect(titlePage!.querySelector(".screenplay-title-source")!.textContent).toBe(
      "based on a true story",
    );
    const meta = [...titlePage!.querySelectorAll(".screenplay-title-field")].map(
      (field) => field.textContent,
    );
    expect(meta).toEqual([
      "March 2024",
      "A. Writerwriter@example.com",
      "a note",
      "Example Pictures",
      "© 2024 A. Writer",
    ]);
    expect(titlePage!.innerHTML).toContain("A. Writer<br>writer@example.com");
    const pages = pagesOf(root);
    expect(pages.map((page) => page.getAttribute("data-page"))).toEqual(["1", "2"]);
    expect(pages[0]!.classList.contains("new-page")).toBe(true);
    expect(pages[1]!.classList.contains("new-page")).toBe(true);
  });

  it("uses the Credit value and leaves out metadata fields without values", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: [heading("INT. THE GATE - NIGHT"), action("A rider enters.")],
      },
    ]);
    snapshot.books[0]!.author = "";
    snapshot.books[0]!.publishing = {
      fountainTitlePage: [
        { key: "Credit", value: "screenplay by" },
        { key: "Source", value: "" },
        { key: "Notes", value: "Only this note" },
      ],
    };
    const root = parse(buildScreenplayPrintDocument(fixtureInput(bookOptions, snapshot)).html);
    const titlePage = root.querySelector("main > .title-page")!;
    expect(titlePage.querySelector(".screenplay-title-credit")!.textContent).toBe("screenplay by");
    expect(titlePage.querySelector(".screenplay-title-author")).toBeNull();
    expect(
      [...titlePage.querySelectorAll(".screenplay-title-field")].map((f) => f.textContent),
    ).toEqual(["Only this note"]);
  });

  it("uses the book title when the book has no other metadata", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: [action("A rider enters.")],
      },
    ]);
    snapshot.books[0]!.author = "";
    snapshot.books[0]!.publishing = {};
    const root = parse(buildScreenplayPrintDocument(fixtureInput(bookOptions, snapshot)).html);
    const titlePage = root.querySelector("main > .title-page")!;
    expect(titlePage.querySelector(".screenplay-title")!.textContent).toBe("The Silver Road");
    expect(titlePage.querySelector(".screenplay-title-credit")).toBeNull();
    expect(titlePage.querySelector(".screenplay-title-author")).toBeNull();
    expect(titlePage.querySelectorAll(".screenplay-title-field")).toHaveLength(0);
  });

  it("keeps double spaces on the title page, in lines and in the PDF text", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: [action("He said.  Then left."), dialogue("Hello.  World.")],
      },
    ]);
    snapshot.books[0]!.publishing = {
      fountainTitlePage: [
        { key: "Source", value: "based on a novel  by A. Writer" },
        { key: "Notes", value: "FINAL  DRAFT\nand  omitted scenes" },
      ],
    };
    const made = buildScreenplayPrintDocument(fixtureInput(bookOptions, snapshot));
    const root = parse(made.html);
    const titlePage = root.querySelector("main > .title-page")!;
    expect(titlePage.querySelector(".screenplay-title-source")!.textContent).toBe(
      "based on a novel  by A. Writer",
    );
    expect(titlePage.querySelector(".screenplay-title-field")!.textContent).toBe(
      "FINAL  DRAFTand  omitted scenes",
    );
    expect(linesOf(root).map((line_) => line_.textContent)).toContain("He said.  Then left.");
    expect(linesOf(root).map((line_) => line_.textContent)).toContain("Hello.  World.");
  });
});

describe("screenplay page line breaks", () => {
  it("starts a new page before the line after 57 slots", () => {
    const atLimit = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: Array.from({ length: 28 }, (_, index) => action(`Action ${index + 1}.`)),
      },
    ]);
    expect(
      pagesOf(parse(buildScreenplayPrintDocument(fixtureInput(sceneOptions(), atLimit)).html)),
    ).toHaveLength(1);

    const over = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: Array.from({ length: 30 }, (_, index) => action(`Action ${index + 1}.`)),
      },
    ]);
    const pages = pagesOf(
      parse(buildScreenplayPrintDocument(fixtureInput(sceneOptions(), over)).html),
    );
    expect(pages).toHaveLength(2);
    expect(firstLineOfPage(pages[1]!).textContent).toBe("Action 30.");
  });

  it("splits dialogue with MORE and a CONT'D cue instead of starting a page with a bare cue", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: [
          ...Array.from({ length: 26 }, (_, index) => action(`Action ${index + 1}.`)),
          character("MAYA"),
          dialogue("word ".repeat(30).trim()),
        ],
      },
    ]);
    const root = parse(buildScreenplayPrintDocument(fixtureInput(sceneOptions(), snapshot)).html);
    const pages = pagesOf(root);
    expect(pages).toHaveLength(2);
    expect(linesOf(pages[0]!).at(-1)!.textContent).toBe("(MORE)");
    expect(firstLineOfPage(pages[1]!).getAttribute("data-screenplay-kind")).toBe("character");
    expect(firstLineOfPage(pages[1]!).textContent).toBe("MAYA (CONT'D)");
  });

  it("keeps a cue off the bottom when only the cue would fit", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: [
          ...Array.from({ length: 28 }, (_, index) => action(`Action ${index + 1}.`)),
          character("MAYA"),
          dialogue("Hello."),
        ],
      },
    ]);
    const pages = pagesOf(
      parse(buildScreenplayPrintDocument(fixtureInput(sceneOptions(), snapshot)).html),
    );
    expect(pages).toHaveLength(2);
    expect(firstLineOfPage(pages[1]!).getAttribute("data-screenplay-kind")).toBe("character");
    expect(firstLineOfPage(pages[1]!).textContent).toBe("MAYA");
  });

  it("matches the status bar estimate on a longer scene", () => {
    const elements: FountainElement[] = [];
    for (let index = 0; index < 80; index += 1) {
      elements.push(action(`Action ${index + 1} crosses the cold valley toward the gate.`));
      if (index % 3 === 0) {
        elements.push(
          heading(`INT. ROOM ${index + 1} - DAY`),
          character("MAYA"),
          dialogue("We should keep moving before the snow closes the road."),
        );
      }
    }
    const snapshot = screenplaySnapshot([
      { id: "scene-1", title: "The Gate", position: 0, elements },
    ]);
    const input = fixtureInput(sceneOptions(), snapshot);
    const built = buildScreenplayPrintDocument(input);
    const estimate = estimateScreenplayPages(schema.nodeFromJSON(input.snapshot.nodes[0]!.content));
    expect(estimate.pages).toBeGreaterThan(3);
    expect(pagesOf(parse(built.html))).toHaveLength(estimate.pages);
  });

  it("keeps wrapped lines at the fixed print grid for the width of each kind", () => {
    const longAction = "word ".repeat(20).trim();
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: [action(longAction), dialogue("x".repeat(70))],
      },
    ]);
    const root = parse(buildScreenplayPrintDocument(fixtureInput(sceneOptions(), snapshot)).html);
    const actionLines = [...root.querySelectorAll('[data-screenplay-kind="action"]')];
    expect(actionLines.map((line_) => line_.textContent).join(" ")).toBe(longAction);
    expect(actionLines.every((line_) => line_.textContent!.length <= 58)).toBe(true);
    const dialogueLines = [...root.querySelectorAll('[data-screenplay-kind="dialogue"]')];
    expect(dialogueLines.map((line_) => line_.textContent!.length)).toEqual([36, 34]);
  });
});

describe("screenplay scene and book export", () => {
  it("exports only the chosen scene", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: [heading("INT. THE GATE - NIGHT"), action("A rider enters.")],
      },
      {
        id: "scene-2",
        title: "Inside",
        position: 1,
        elements: [heading("INT. THE HALL - NIGHT"), action("The hall is empty.")],
      },
    ]);
    const made = buildScreenplayPrintDocument(fixtureInput(sceneOptions("scene-2"), snapshot));
    expect(made.title).toBe("Inside");
    expect(made.html).toContain("INT. THE HALL - NIGHT");
    expect(made.html).not.toContain("A rider enters.");
  });

  it("joins scenes in reading order for a book, with a blank line between scenes", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "Later",
        position: 1,
        elements: [heading("INT. LATER - NIGHT"), action("Later action.")],
      },
      {
        id: "scene-2",
        title: "Earlier",
        position: 0,
        elements: [heading("INT. EARLIER - DAY"), action("Earlier action.")],
      },
    ]);
    const made = buildScreenplayPrintDocument(fixtureInput(bookOptions, snapshot));
    expect(made.title).toBe("The Silver Road");
    const root = parse(made.html);
    expect(linesOf(root).map((line_) => line_.textContent)).toEqual([
      "INT. EARLIER - DAY",
      "Earlier action.",
      "INT. LATER - NIGHT",
      "Later action.",
    ]);
    expect(made.css).toContain("margin: 0 0 16px;");
  });

  it("continues pages across scenes and starts a new page only at a heading or action", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: Array.from({ length: 28 }, (_, index) => action(`Action ${index + 1}.`)),
      },
      {
        id: "scene-2",
        title: "Inside",
        position: 1,
        elements: [heading("INT. THE HALL - NIGHT"), action("The hall is empty.")],
      },
    ]);
    const pages = pagesOf(
      parse(buildScreenplayPrintDocument(fixtureInput(bookOptions, snapshot)).html),
    );
    expect(pages).toHaveLength(2);
    const second = firstLineOfPage(pages[1]!);
    expect(second.getAttribute("data-screenplay-kind")).toBe("sceneHeading");
    expect(second.textContent).toBe("INT. THE HALL - NIGHT");
  });
});

describe("screenplay writing font", () => {
  const snapshot = screenplaySnapshot([
    {
      id: "scene-1",
      title: "The Gate",
      position: 0,
      elements: [
        heading("INT. THE GATE - NIGHT"),
        action("A rider enters the cold valley and stops at the gate."),
        character("MAYA"),
        dialogue("We leave at dawn."),
      ],
    },
  ]);

  it("uses Courier Prime unless the writing font switch is on", () => {
    const plain = buildScreenplayPrintDocument(fixtureInput(sceneOptions(), snapshot));
    expect(plain.css).toContain("font-family: 'Courier Prime', 'Courier New', monospace;");
  });

  it("uses the writing font without changing the layout, wrapping or page count", () => {
    const plain = buildScreenplayPrintDocument(fixtureInput(sceneOptions(), snapshot));
    const written = buildScreenplayPrintDocument(
      fixtureInput(
        {
          ...sceneOptions(),
          screenplayFont: "'OpenDyslexic', 'Comic Sans MS', sans-serif",
        },
        snapshot,
      ),
    );
    expect(written.css).toContain("font-family: 'OpenDyslexic', 'Comic Sans MS', sans-serif;");
    expect(written.css).toContain(
      ".doc-screenplay { margin: 0; padding: 0; font-family: 'OpenDyslexic', 'Comic Sans MS', sans-serif; font-size: 12pt; line-height: 16px;",
    );
    expect(written.html).toBe(plain.html);
    expect(written.css).toContain("margin-left: 144pt");
    expect(written.css).toContain("font-size: 12pt");
    expect(written.css).not.toContain("Courier Prime");
  });

  it("ignores a font value that is not a safe font list", () => {
    const made = buildScreenplayPrintDocument(
      fixtureInput({ ...sceneOptions(), screenplayFont: "Georgia; } body { color: red" }, snapshot),
    );
    expect(made.css).toContain("font-family: 'Courier Prime', 'Courier New', monospace;");
    expect(made.css).not.toContain("color: red");
  });
});

describe("screenplay line wrapping", () => {
  it("splits a word longer than the line and keeps ordinary words whole", () => {
    const snapshot = screenplaySnapshot([
      {
        id: "scene-1",
        title: "The Gate",
        position: 0,
        elements: [action(`${"x".repeat(125)} end`)],
      },
    ]);
    const root = parse(buildScreenplayPrintDocument(fixtureInput(sceneOptions(), snapshot)).html);
    const lines = linesOf(root).map((line_) => line_.textContent!);
    expect(lines.map((text) => text.length)).toEqual([58, 58, 13]);
    expect(lines.slice(0, 2).join("")).toBe("x".repeat(116));
    expect(lines[2]).toBe(`${"x".repeat(9)} end`);
  });

  it("leaves a single short line intact", () => {
    const snapshot = screenplaySnapshot([
      { id: "scene-1", title: "The Gate", position: 0, elements: [action("Short.")] },
    ]);
    expect(
      linesOf(parse(buildScreenplayPrintDocument(fixtureInput(sceneOptions(), snapshot)).html))[0]!
        .textContent,
    ).toBe("Short.");
  });
});
