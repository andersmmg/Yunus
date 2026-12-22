import { getSchema } from "@tiptap/core";
import { Node as ProseNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";

import { documentExtensions } from "../editor/schema";
import type { PmNode } from "../lib/types";
import {
  docFromElements,
  docToFountain,
  elementsFromDoc,
  elementsToFountain,
  formatFountainElements,
  formatFountainMetadata,
  formatFountainTitlePage,
  fountainToDoc,
  parseFountain,
  parseFountainMetadata,
  parseFountainScenes,
  parseFountainTitlePage,
  titlePageFieldsForBook,
  type FountainElement,
} from "./fountain";

const schema = getSchema(documentExtensions());
const valid = (doc: PmNode) => ProseNode.fromJSON(schema, doc).check();
const roundTrip = (elements: FountainElement[]) => parseFountain(formatFountainElements(elements));

describe("Fountain conversion", () => {
  it("round trips all six screenplay kinds", () => {
    const elements: FountainElement[] = [
      { kind: "sceneHeading", text: "INT. THE SILVER GATE - NIGHT" },
      { kind: "action", text: "Aria waits by the gate." },
      { kind: "character", text: "ARIA", spaced: false },
      { kind: "parenthetical", text: "(quietly)", spaced: false },
      { kind: "dialogue", text: "We leave at dawn." },
      { kind: "transition", text: "CUT TO:" },
    ];
    const fountain = formatFountainElements(elements);
    expect(fountain).toContain("INT. THE SILVER GATE - NIGHT");
    expect(fountain).toContain("ARIA\n(quietly)\nWe leave at dawn.");
    expect(roundTrip(elements)).toEqual(elements);
    const doc = fountainToDoc(fountain);
    valid(doc);
    expect(elementsFromDoc(doc)).toEqual(elements);
  });

  it("keeps each line kind through a document", () => {
    const elements: FountainElement[] = [
      { kind: "sceneHeading", text: "THE GATE" },
      { kind: "action", text: "ARIA" },
      { kind: "character", text: "Aria", spaced: false },
      { kind: "dialogue", text: "Hello." },
      { kind: "transition", text: "cut to:" },
    ];
    const doc = docFromElements(elements);
    valid(doc);
    expect(roundTrip(elements)).toEqual(elements);
    expect(parseFountain(docToFountain(doc))).toEqual(elements);
  });

  it("uses FORCED markers where Fountain would misread a line", () => {
    const elements: FountainElement[] = [
      { kind: "sceneHeading", text: "THE GATE" },
      { kind: "action", text: "ARIA" },
      { kind: "action", text: "INT. ROOM - DAY" },
      { kind: "action", text: "CUT TO:" },
      { kind: "action", text: "!RUN" },
      { kind: "action", text: ".lower" },
      { kind: "action", text: "====" },
      { kind: "character", text: "Aria", spaced: false },
      { kind: "dialogue", text: "Hello." },
      { kind: "transition", text: "cut to:" },
    ];
    const fountain = formatFountainElements(elements);
    expect(fountain).toContain(".THE GATE");
    expect(fountain).not.toContain("!ARIA");
    expect(fountain).toContain("!INT. ROOM - DAY");
    expect(fountain).toContain("!CUT TO:");
    expect(fountain).toContain("!!RUN");
    expect(fountain).toContain("!.lower");
    expect(fountain).toContain("!====");
    expect(fountain).toContain("@Aria\nHello.");
    expect(fountain).toContain(">cut to:");
    expect(roundTrip(elements)).toEqual(elements);
  });

  it("keeps action emphasis and trailing spaces unchanged without forced markers", () => {
    const text = ["**FADE IN:**", "", "TITLE OVER:", "", "A long action line that stays action.  "];
    const elements = parseFountain(text.join("\n"));
    expect(elements).toEqual([
      {
        kind: "action",
        text: "FADE IN:",
        spans: [{ text: "FADE IN:", marks: ["bold"] }],
      },
      { kind: "action", text: "TITLE OVER:" },
      { kind: "action", text: "A long action line that stays action.  " },
    ]);
    const fountain = formatFountainElements(elements);
    expect(fountain).toBe("**FADE IN:**\n\nTITLE OVER:\n\nA long action line that stays action.  ");
    expect(parseFountain(fountain)).toEqual(elements);
  });

  it("keeps consecutive spaces through Fountain and document round trips", () => {
    const elements: FountainElement[] = [
      { kind: "sceneHeading", text: "INT.  ROOM - DAY" },
      { kind: "action", text: "He said.  Then left.   Three spaces." },
      { kind: "character", text: "EDWARD  BLOOM", spaced: false },
      { kind: "parenthetical", text: "(very  quietly)", spaced: false },
      { kind: "dialogue", text: "Hello.  World.   Again." },
    ];
    const fountain = formatFountainElements(elements);
    expect(fountain).toContain("He said.  Then left.   Three spaces.");
    expect(fountain).toContain("EDWARD  BLOOM");
    expect(roundTrip(elements)).toEqual(elements);
    const doc = docFromElements(elements);
    valid(doc);
    expect(elementsFromDoc(doc)).toEqual(elements);
    expect(parseFountain(docToFountain(doc))).toEqual(elements);
  });

  it("keeps punctuation that can look like Fountain markup", () => {
    const elements: FountainElement[] = [
      { kind: "action", text: "He said *not* now, and _definitely_ not [yet]." },
      { kind: "character", text: "ARIA", spaced: false },
      { kind: "dialogue", text: "(hello) is not a parenthetical", spaced: false },
      { kind: "dialogue", text: "(hello)" },
    ];
    expect(roundTrip(elements)).toEqual(elements);
  });

  it("reads title page fields, wrapped values and custom keys, and keeps them out of the script", () => {
    const text = [
      "Title: The Long Road",
      "Credit: written by",
      "Author: A. Writer",
      "Source: based on a true story",
      "Draft date: March 2024",
      "Contact:",
      "    A. Writer",
      "    writer@example.com",
      "    Phone: 555-0100",
      "Copyright: © 2024 A. Writer",
      "Notes: a note",
      "Studio: Example Pictures",
      "",
      "INT. THE GATE",
      "Action.",
    ].join("\n");
    const parsed = parseFountainTitlePage(text);
    expect(parsed.fields).toEqual([
      { key: "Title", value: "The Long Road" },
      { key: "Credit", value: "written by" },
      { key: "Author", value: "A. Writer" },
      { key: "Source", value: "based on a true story" },
      { key: "Draft date", value: "March 2024" },
      { key: "Contact", value: "A. Writer\nwriter@example.com\nPhone: 555-0100" },
      { key: "Copyright", value: "© 2024 A. Writer" },
      { key: "Notes", value: "a note" },
      { key: "Studio", value: "Example Pictures" },
    ]);
    expect(parseFountain(text)).toEqual([
      { kind: "sceneHeading", text: "INT. THE GATE", spaced: false },
      { kind: "action", text: "Action." },
    ]);
    expect(parseFountainTitlePage(formatFountainTitlePage(parsed.fields)).fields).toEqual(
      parsed.fields,
    );
  });

  it("reads and writes the extra title page metadata as plain lines", () => {
    const fields = parseFountainMetadata(
      [
        "Credit: written by",
        "Source: a true story",
        "Contact:",
        "    A. Writer",
        "",
        "    writer@example.com",
        "Studio: Example Pictures",
        "Title: From the book field",
        "Author: From the book field",
        "Copyright: From the book field",
      ].join("\n"),
    );
    expect(fields).toEqual([
      { key: "Credit", value: "written by" },
      { key: "Source", value: "a true story" },
      { key: "Contact", value: "A. Writer\n\nwriter@example.com" },
      { key: "Studio", value: "Example Pictures" },
    ]);
    expect(
      formatFountainMetadata([
        { key: "Title", value: "Ignored" },
        { key: "Author", value: "Ignored" },
        { key: "Copyright", value: "Ignored" },
        ...fields,
      ]),
    ).toBe(
      [
        "Credit: written by",
        "Source: a true story",
        "Contact: A. Writer",
        "",
        "    writer@example.com",
        "Studio: Example Pictures",
      ].join("\n"),
    );
    expect(parseFountainMetadata(formatFountainMetadata(fields))).toEqual(fields);
  });

  it("round trips centered text and forced page breaks", () => {
    const elements: FountainElement[] = [
      { kind: "action", text: "Opening image." },
      { kind: "pageBreak", text: "" },
      { kind: "centered", text: "BIG FISH" },
      { kind: "action", text: "The end." },
    ];
    const fountain = formatFountainElements(elements);
    expect(fountain).toContain("Opening image.\n\n====\n\n> BIG FISH <");
    expect(fountain).not.toContain("!====");
    expect(roundTrip(elements)).toEqual(elements);
    const doc = docFromElements(elements);
    valid(doc);
    expect(elementsFromDoc(doc)).toEqual(elements);
    expect(parseFountain("> _BIG FISH_ <\n\n> _**THE END**_ <")).toEqual([
      { kind: "centered", text: "BIG FISH", spans: [{ text: "BIG FISH", marks: ["underline"] }] },
      {
        kind: "centered",
        text: "THE END",
        spans: [{ text: "THE END", marks: ["bold", "underline"] }],
      },
    ]);
  });

  it("maps unsupported Fountain syntax to plain text on supported lines", () => {
    const text = [
      ">THE END<",
      "",
      "===",
      "",
      "[[remember the lamp]]",
      "",
      "*soft* **bold** _quietly_ text",
      "",
      "ARIA^",
      "Hello.",
      "",
      "JOHN^",
      "Hi.",
    ].join("\n");
    expect(parseFountain(text)).toEqual([
      { kind: "centered", text: "THE END" },
      { kind: "pageBreak", text: "" },
      { kind: "action", text: "remember the lamp" },
      {
        kind: "action",
        text: "soft bold quietly text",
        spans: [
          { text: "soft", marks: ["italic"] },
          { text: " " },
          { text: "bold", marks: ["bold"] },
          { text: " " },
          { text: "quietly", marks: ["underline"] },
          { text: " text" },
        ],
      },
      { kind: "character", text: "ARIA^", spaced: false },
      { kind: "dialogue", text: "Hello." },
      { kind: "character", text: "JOHN^", spaced: false },
      { kind: "dialogue", text: "Hi." },
    ]);
  });

  it("splits a book at scene headings and keeps text before the first one", () => {
    const scenes = parseFountainScenes(
      "Title: The Long Road\n\nOpening image.\n\nINT. THE GATE\nAction.\n\nEXT. THE ROAD\nMore.\n",
      "Untitled screenplay",
    );
    expect(scenes.map((scene) => scene.title)).toEqual([
      "Untitled screenplay",
      "INT. THE GATE",
      "EXT. THE ROAD",
    ]);
    expect(scenes[1]!.elements.map((element) => element.text)).toEqual([
      "INT. THE GATE",
      "Action.",
    ]);
    expect(scenes[0]!.elements.map((element) => element.text)).toEqual(["Opening image."]);
    scenes.forEach((scene) => valid(scene.doc));
  });

  it("uses the book copyright field and removes an older duplicate from metadata", () => {
    const fields = titlePageFieldsForBook({
      title: "The Long Road",
      author: "A. Writer",
      copyright: "© 2026 A. Writer",
      publishing: {
        fountainTitlePage: [
          { key: "Source", value: "A novel" },
          { key: "Copyright", value: "© 2024 Old Writer" },
          { key: "Notes", value: "Final draft" },
        ],
      },
    });
    expect(fields).toEqual([
      { key: "Title", value: "The Long Road" },
      { key: "Author", value: "A. Writer" },
      { key: "Source", value: "A novel" },
      { key: "Notes", value: "Final draft" },
      { key: "Copyright", value: "© 2026 A. Writer" },
    ]);
    expect(fields.filter((field) => field.key === "Copyright")).toHaveLength(1);
  });

  it("puts book title, credit, author and stored title page keys in order", () => {
    expect(
      titlePageFieldsForBook({
        title: "The Long Road",
        author: "A. Writer",
        publishing: {
          fountainTitlePage: [
            { key: "Source", value: "A novel" },
            { key: "Credit", value: "screenplay by" },
            { key: "Studio", value: "Example" },
          ],
        },
      }),
    ).toEqual([
      { key: "Title", value: "The Long Road" },
      { key: "Credit", value: "screenplay by" },
      { key: "Author", value: "A. Writer" },
      { key: "Source", value: "A novel" },
      { key: "Studio", value: "Example" },
    ]);
    expect(titlePageFieldsForBook({ title: "", author: "" })).toEqual([]);
  });

  it("parses emphasis in every element kind and writes it back", () => {
    const text = [
      "**FADE IN:**",
      "",
      "A **bold** and *soft* and _quiet_ line with ***loud*** and **_strong quiet_** words.",
      "",
      "**MAYA**",
      "(*softly*)",
      "_Hello_ and *goodbye*.",
      "",
      "> _**THE END**_ <",
      "",
      "**_CUT TO:_**",
    ].join("\n");
    const elements = parseFountain(text);
    expect(elements.map((element) => element.kind)).toEqual([
      "action",
      "action",
      "character",
      "parenthetical",
      "dialogue",
      "centered",
      "transition",
    ]);
    expect(elements[1]!.spans).toEqual([
      { text: "A " },
      { text: "bold", marks: ["bold"] },
      { text: " and " },
      { text: "soft", marks: ["italic"] },
      { text: " and " },
      { text: "quiet", marks: ["underline"] },
      { text: " line with " },
      { text: "loud", marks: ["bold", "italic"] },
      { text: " and " },
      { text: "strong quiet", marks: ["bold", "underline"] },
      { text: " words." },
    ]);
    expect(elements[0]).toMatchObject({
      text: "FADE IN:",
      spans: [{ text: "FADE IN:", marks: ["bold"] }],
    });
    expect(elements[2]).toMatchObject({ text: "MAYA", spans: [{ text: "MAYA", marks: ["bold"] }] });
    expect(elements[3]).toMatchObject({
      text: "(softly)",
      spans: [{ text: "(" }, { text: "softly", marks: ["italic"] }, { text: ")" }],
    });
    expect(elements[4]).toMatchObject({
      text: "Hello and goodbye.",
      spans: [
        { text: "Hello", marks: ["underline"] },
        { text: " and " },
        { text: "goodbye", marks: ["italic"] },
        { text: "." },
      ],
    });
    expect(elements[6]).toMatchObject({
      text: "CUT TO:",
      spans: [{ text: "CUT TO:", marks: ["bold", "underline"] }],
    });

    const fountain = formatFountainElements(elements);
    expect(parseFountain(fountain)).toEqual(elements);
    const doc = docFromElements(elements);
    valid(doc);
    expect(elementsFromDoc(doc)).toEqual(elements);
    expect(docToFountain(doc)).toBe(fountain);
  });

  it("leaves unmatched emphasis markers as plain text with no marks", () => {
    expect(parseFountain("*Sometimes a line starts with a star.")).toEqual([
      { kind: "action", text: "*Sometimes a line starts with a star." },
    ]);
    expect(parseFountain("A _half marker and **two stars.")).toEqual([
      { kind: "action", text: "A _half marker and **two stars." },
    ]);
  });

  it("keeps escaped emphasis markers literal and round trips them", () => {
    const elements = parseFountain("A \\*literal\\* and \\_plain\\_ word.");
    expect(elements).toEqual([{ kind: "action", text: "A *literal* and _plain_ word." }]);
    const fountain = formatFountainElements(elements);
    expect(fountain).toBe("A \\*literal\\* and \\_plain\\_ word.");
    expect(parseFountain(fountain)).toEqual(elements);
  });

  it("removes emphasis markers from title page values", () => {
    const text = ["Title: **The *Long* Road**", "Author: _A. Writer_", "", "Action."].join("\n");
    expect(parseFountainTitlePage(text).fields).toEqual([
      { key: "Title", value: "The Long Road" },
      { key: "Author", value: "A. Writer" },
    ]);
  });

  it("makes a valid empty document from nothing", () => {
    const doc = fountainToDoc("");
    valid(doc);
    expect(elementsFromDoc(doc)).toEqual([{ kind: "action", text: "" }]);
    expect(elementsToFountain([])).toBe("");
  });

  it("reads only uppercase TO: lines and period transitions as transitions", () => {
    const text = [
      "TITLE OVER:",
      "",
      "CUT TO BLACK.",
      "",
      "FADE OUT.",
      "",
      "TITLE CARD:",
      "",
      "FADE TO BLACK.",
      "",
      "CUT TO:",
      "",
      "A RIVER.",
      "",
      "cut to black.",
      "",
      "> Burn to White.",
    ].join("\n");
    const elements = parseFountain(text);
    expect(elements.map((element) => [element.kind, element.text])).toEqual([
      ["action", "TITLE OVER:"],
      ["transition", "CUT TO BLACK."],
      ["transition", "FADE OUT."],
      ["action", "TITLE CARD:"],
      ["transition", "FADE TO BLACK."],
      ["transition", "CUT TO:"],
      ["action", "A RIVER."],
      ["action", "cut to black."],
      ["transition", "Burn to White."],
    ]);
    const fountain = formatFountainElements(elements);
    expect(fountain).toContain("TITLE OVER:");
    expect(fountain).not.toContain("!TITLE OVER:");
    expect(fountain).toContain("CUT TO BLACK.");
    expect(fountain).toContain("FADE OUT.");
    expect(fountain).toContain("A RIVER.");
    expect(fountain).not.toContain("!A RIVER.");
    expect(fountain).toContain("\n\ncut to black.\n\n");
    expect(fountain).toContain(">Burn to White.");
    expect(parseFountain(fountain)).toEqual(elements);
  });

  it("keeps single-spaced action lines and intentional empty lines through import and export", () => {
    const text = [
      "INT. ROOM - DAY",
      "First line.",
      "Second line.",
      "",
      "",
      "After two blank lines.",
    ].join("\n");
    const elements = parseFountain(text);
    expect(elements).toEqual([
      { kind: "sceneHeading", text: "INT. ROOM - DAY", spaced: false },
      { kind: "action", text: "First line.", spaced: false },
      { kind: "action", text: "Second line." },
      { kind: "action", text: "", spaced: false },
      { kind: "action", text: "After two blank lines." },
    ]);
    expect(formatFountainElements(elements)).toBe(text);
    const doc = docFromElements(elements);
    valid(doc);
    expect(elementsFromDoc(doc)).toEqual(elements);
    expect(docToFountain(doc)).toBe(text);
  });

  it("keeps a two-space blank line inside dialogue as an empty dialogue line", () => {
    const text = ["MAYA", "Hello.", "  ", "World."].join("\n");
    const elements = parseFountain(text);
    expect(elements).toEqual([
      { kind: "character", text: "MAYA", spaced: false },
      { kind: "dialogue", text: "Hello.", spaced: false },
      { kind: "dialogue", text: "", spaced: false },
      { kind: "dialogue", text: "World." },
    ]);
    expect(formatFountainElements(elements)).toBe(text);
    expect(parseFountain(formatFountainElements(elements))).toEqual(elements);
  });

  it("keeps multi-line lyric dialogue single-spaced with its literal stars", () => {
    const text = [
      "PING",
      "*Sometimes a girl can feel so alone",
      "Without a lover to call her own.*",
    ].join("\n");
    const elements = parseFountain(text);
    expect(elements).toEqual([
      { kind: "character", text: "PING", spaced: false },
      { kind: "dialogue", text: "*Sometimes a girl can feel so alone", spaced: false },
      { kind: "dialogue", text: "Without a lover to call her own.*" },
    ]);
    const fountain = formatFountainElements(elements);
    expect(fountain.split("\n")).toHaveLength(3);
    expect(parseFountain(fountain)).toEqual(elements);
  });
});
