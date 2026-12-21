import { getSchema } from "@tiptap/core";
import { Node as ProseNode } from "@tiptap/pm/model";
import { describe, expect, it, vi } from "vitest";

import * as api from "../lib/api";
import { documentExtensions } from "../editor/schema";
import type { PmNode } from "../lib/types";
import { elementsFromDoc } from "../screenplay/fountain";
import { normalizeFountain } from "./import/fountain";
import { readSource, sourceFromFiles, sourceKindOf } from "./import/source";
import { DEFAULT_MARKDOWN_OPTIONS } from "./import/markdownFiles";
import { bytesToBase64, utf8 } from "./util";

const schema = getSchema(documentExtensions());
const valid = (doc: PmNode | undefined) => {
  if (doc) ProseNode.fromJSON(schema, doc).check();
};

const sample = [
  "INT. THE GATE - NIGHT",
  "Aria waits.",
  "",
  "ARIA",
  "(quietly)",
  "We leave at dawn.",
  "",
  "CUT TO:",
  "",
  "EXT. THE ROAD - DAY",
  "The riders leave.",
].join("\n");

describe("Fountain import", () => {
  it("pastes Fountain text into a new scene of a new screenplay book", () => {
    const { payload, problems } = normalizeFountain(sample, {
      mode: "scene",
      title: "Pasted Scene",
    });
    expect(problems).toEqual([]);
    expect(payload.books).toHaveLength(1);
    const book = payload.books[0]!;
    expect(book.title).toBe("Pasted Scene");
    expect(book.format).toBe("screenplay");
    const scene = book.children![0]!.children![0]!;
    expect(scene.kind).toBe("scene");
    expect(scene.title).toBe("Pasted Scene");
    valid(scene.content);
    expect(elementsFromDoc(scene.content!)).toEqual([
      { kind: "sceneHeading", text: "INT. THE GATE - NIGHT", spaced: false },
      { kind: "action", text: "Aria waits." },
      { kind: "character", text: "ARIA", spaced: false },
      { kind: "parenthetical", text: "(quietly)", spaced: false },
      { kind: "dialogue", text: "We leave at dawn." },
      { kind: "transition", text: "CUT TO:" },
      { kind: "sceneHeading", text: "EXT. THE ROAD - DAY", spaced: false },
      { kind: "action", text: "The riders leave." },
    ]);
  });

  it("pastes Fountain text into a new book of scenes", () => {
    const { payload, problems } = normalizeFountain(sample, {
      mode: "book",
      title: "Pasted Script",
    });
    expect(problems).toEqual([]);
    const book = payload.books[0]!;
    expect(book.title).toBe("Pasted Script");
    expect(book.format).toBe("screenplay");
    const scenes = book.children![0]!.children!;
    expect(scenes.map((s) => s.title)).toEqual(["INT. THE GATE - NIGHT", "EXT. THE ROAD - DAY"]);
    scenes.forEach((s) => valid(s.content));
  });

  it("adds pasted scenes to an existing book and chapter", () => {
    const { payload } = normalizeFountain("INT. ONE\nText.", {
      mode: "scene",
      title: "Added",
      bookId: "book-1",
      chapterId: "ch-1",
    });
    expect(payload.books[0]).toMatchObject({
      intoBookId: "book-1",
      intoParentId: "ch-1",
      format: "screenplay",
    });
    expect(payload.books[0]!.children![0]).toMatchObject({ kind: "scene", title: "Added" });
  });

  it("parses a Fountain title page into book metadata without making scene lines", () => {
    const text = [
      "Title: The Long Road",
      "Credit: written by",
      "Authors: A. Writer",
      "    B. Writer",
      "Source: based on a true story",
      "Draft date: March 2024",
      "Contact:",
      "    A. Writer",
      "    writer@example.com",
      "Copyright: © 2024 A. Writer",
      "Notes: a note",
      "Studio: Example Pictures",
      "",
      sample,
    ].join("\n");
    const { payload, problems } = normalizeFountain(text, {
      mode: "book",
      title: "Fallback Title",
    });
    expect(problems).toEqual([]);
    const book = payload.books[0]!;
    expect(book.title).toBe("The Long Road");
    expect(book.author).toBe("A. Writer\nB. Writer");
    expect(book.copyright).toBe("© 2024 A. Writer");
    expect(book.publishing).toEqual({
      fountainTitlePage: [
        { key: "Credit", value: "written by" },
        { key: "Source", value: "based on a true story" },
        { key: "Draft date", value: "March 2024" },
        { key: "Contact", value: "A. Writer\nwriter@example.com" },
        { key: "Notes", value: "a note" },
        { key: "Studio", value: "Example Pictures" },
      ],
    });
    const scenes = book.children![0]!.children!;
    expect(scenes.map((scene) => scene.title)).toEqual([
      "INT. THE GATE - NIGHT",
      "EXT. THE ROAD - DAY",
    ]);
    expect(elementsFromDoc(scenes[0]!.content!)).toEqual([
      { kind: "sceneHeading", text: "INT. THE GATE - NIGHT", spaced: false },
      { kind: "action", text: "Aria waits." },
      { kind: "character", text: "ARIA", spaced: false },
      { kind: "parenthetical", text: "(quietly)", spaced: false },
      { kind: "dialogue", text: "We leave at dawn." },
      { kind: "transition", text: "CUT TO:" },
    ]);
  });

  it("stores title page metadata when adding scenes to an existing book", () => {
    const text = [
      "Title: Existing Book",
      "Credit: written by",
      "Author: A. Writer",
      "Source: A novel",
      "",
      "INT. ONE",
      "Text.",
    ].join("\n");
    const { payload } = normalizeFountain(text, {
      mode: "scene",
      title: "Added",
      bookId: "book-1",
      chapterId: "ch-1",
    });
    expect(payload.books[0]).toMatchObject({
      intoBookId: "book-1",
      intoParentId: "ch-1",
      format: "screenplay",
      title: "Existing Book",
      author: "A. Writer",
      publishing: {
        fountainTitlePage: [
          { key: "Credit", value: "written by" },
          { key: "Source", value: "A novel" },
        ],
      },
    });
    const scene = payload.books[0]!.children![0]!;
    expect(elementsFromDoc(scene.content!)).toEqual([
      { kind: "sceneHeading", text: "INT. ONE", spaced: false },
      { kind: "action", text: "Text." },
    ]);
  });

  it("uses the title page title from a .fountain file over its name", async () => {
    const text = `Title: The Real Title\nAuthor: A. Writer\n\n${sample}`;
    const source = sourceFromFiles(["C:/Scripts/My Film.fountain"]);
    const read = vi
      .spyOn(api.files, "readBytes")
      .mockResolvedValue({ base64: bytesToBase64(utf8(text)) });
    try {
      const { payload } = await readSource(source!, {
        markdown: DEFAULT_MARKDOWN_OPTIONS,
        docx: { mode: "book", splitLevel: 1 },
        text: { mode: "scene" },
        fountain: { mode: "book" },
        onProgress: () => {},
      });
      const book = payload.books[0]!;
      expect(book.title).toBe("The Real Title");
      expect(book.author).toBe("A. Writer");
    } finally {
      read.mockRestore();
    }
  });

  it("recognises a .fountain file and imports it as a screenplay book", async () => {
    expect(sourceKindOf("C:/Scripts/My Film.fountain")).toBe("fountain");
    const source = sourceFromFiles(["C:/Scripts/My Film.fountain"]);
    expect(source).toMatchObject({
      kind: "fountain",
      path: "C:/Scripts/My Film.fountain",
      name: "My Film.fountain",
    });
    const read = vi
      .spyOn(api.files, "readBytes")
      .mockResolvedValue({ base64: bytesToBase64(utf8(sample)) });
    try {
      const { payload, problems } = await readSource(source!, {
        markdown: DEFAULT_MARKDOWN_OPTIONS,
        docx: { mode: "book", splitLevel: 1 },
        text: { mode: "scene" },
        fountain: { mode: "book" },
        onProgress: () => {},
      });
      expect(problems).toEqual([]);
      const book = payload.books[0]!;
      expect(book.title).toBe("My Film");
      expect(book.format).toBe("screenplay");
      const scenes = book.children![0]!.children!;
      expect(scenes.map((s) => s.title)).toEqual(["INT. THE GATE - NIGHT", "EXT. THE ROAD - DAY"]);
      scenes.forEach((s) => valid(s.content));
    } finally {
      read.mockRestore();
    }
  });
});
