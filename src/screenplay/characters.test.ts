import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";

import { documentExtensions } from "../editor/schema";
import type { TitleEntry } from "../lib/types";
import {
  COMMON_PARENTHETICALS,
  characterSuggestions,
  parentheticalSuggestions,
  previousSpeakerNames,
  scriptCharactersForCue,
  scriptCharactersFromDoc,
  scriptParentheticalsFromDoc,
} from "./characters";

const schema = getSchema(documentExtensions());

function page(title: string, pageType: string, aliases: string[] = []): TitleEntry {
  return { id: title, title, pageType, status: "draft", summary: "", aliases };
}

const entries = [
  page("Maya", "character"),
  page("Marcus", "character"),
  page("Maya's House", "place"),
  page("Maya's Story", "article"),
];

function cue(kind: string, text?: string) {
  return {
    type: "screenplayLine",
    attrs: { kind },
    ...(text ? { content: [{ type: "text", text }] } : {}),
  };
}

/** Position of the last line in a document. */
function lastPos(doc: ReturnType<typeof schema.nodeFromJSON>): number {
  let pos = 0;
  doc.forEach((_node, offset) => {
    pos = offset;
  });
  return pos;
}

describe("characterSuggestions", () => {
  it("offers character pages ignoring case", () => {
    expect(characterSuggestions("MA", entries, [])).toEqual(["MAYA", "MARCUS"]);
  });

  it("offers a character page by another name", () => {
    const aliases = [page("Aria Vale", "character", ["Mai"])];
    expect(characterSuggestions("ma", aliases, [])).toEqual(["MAI"]);
    expect(characterSuggestions("mai", aliases, [])).toEqual([]);
  });

  it("offers character names already used in the script before character pages", () => {
    expect(characterSuggestions("MA", entries, ["Mabel", "MAYA"])).toEqual([
      "MABEL",
      "MAYA",
      "MARCUS",
    ]);
    expect(characterSuggestions("MA", entries, ["Mabel"])).toEqual(["MABEL", "MAYA", "MARCUS"]);
    expect(characterSuggestions("MAB", entries, ["Mabel"])).toEqual(["MABEL"]);
  });

  it("keeps the script's usefulness order for matching names", () => {
    expect(characterSuggestions("MA", entries, ["MARCUS", "Mabel", "MAYA"])).toEqual([
      "MARCUS",
      "MABEL",
      "MAYA",
    ]);
  });

  it("ignores pages that are not characters", () => {
    expect(characterSuggestions("MAYA'S", entries, [])).toEqual([]);
    expect(characterSuggestions("ma", [page("Maya's House", "place")], [])).toEqual([]);
  });

  it("hides the list once the typed name is complete", () => {
    expect(characterSuggestions("Maya", entries, [])).toEqual([]);
    expect(characterSuggestions("MAYA ", entries, [])).toEqual([]);
    expect(characterSuggestions("marcus", entries, [])).toEqual([]);
    expect(characterSuggestions("mabel", entries, ["Mabel"])).toEqual([]);
  });

  it("shows nothing for an empty query", () => {
    expect(characterSuggestions("  ", entries, ["Maya"])).toEqual([]);
  });

  it("puts the last speaker at the bottom of the list", () => {
    expect(characterSuggestions("MA", entries, ["Mabel", "MAYA"], ["Maya"])).toEqual([
      "MABEL",
      "MARCUS",
      "MAYA",
    ]);
    expect(characterSuggestions("MA", entries, ["MARCUS", "Mabel", "MAYA"], ["mabel"])).toEqual([
      "MARCUS",
      "MAYA",
      "MABEL",
    ]);
  });
});

describe("scriptCharactersFromDoc", () => {
  it("collects character cues and leaves out the line being edited", () => {
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: [
        cue("character", "MAYA"),
        cue("dialogue", "Hello."),
        cue("character", "Marcus"),
        cue("character", "MAYA"),
        cue("character"),
      ],
    });
    expect(scriptCharactersFromDoc(doc)).toEqual(["MAYA", "Marcus"]);
    expect(scriptCharactersFromDoc(doc, 0)).toEqual(["Marcus", "MAYA"]);
  });

  it("leaves parenthetical extensions out of script cue names", () => {
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: [cue("character", "MAYA (CONT'D)"), cue("character", "EDWARD (V.O.)")],
    });
    expect(scriptCharactersFromDoc(doc)).toEqual(["MAYA", "EDWARD"]);
  });

  it("leaves the cue's own saved name out of the offered script names", () => {
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: [cue("character", "MA"), cue("character", "MARCUS")],
    });
    expect(scriptCharactersForCue(doc, 0, ["MA", "MARCUS", "Mabel"], "ma")).toEqual([
      "MARCUS",
      "Mabel",
    ]);
  });
});

describe("character parenthetical suggestions", () => {
  it("finds parentheticals used on character cues", () => {
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: [
        cue("character", "MAYA (V.O.)"),
        cue("dialogue", "(not a cue)"),
        cue("character", "EDWARD (WHISPERING) (CONT'D)"),
        cue("character", "MAYA (V.O.)"),
      ],
    });
    expect(scriptParentheticalsFromDoc(doc)).toEqual(["(V.O.)", "(WHISPERING)", "(CONT'D)"]);
  });

  it("puts parentheticals already used first and includes the common ones", () => {
    const options = parentheticalSuggestions("", ["(WHISPERING)", "(V.O.)"]);
    expect(options[0]).toBe("(WHISPERING)");
    expect(options[1]).toBe("(V.O.)");
    for (const common of COMMON_PARENTHETICALS) expect(options).toContain(common);
    expect(options.filter((value) => value === "(V.O.)")).toHaveLength(1);
  });

  it("filters by what was typed inside the parenthesis", () => {
    expect(parentheticalSuggestions("v", [])).toEqual(["(V.O.)"]);
    expect(parentheticalSuggestions("o.s", [])).toEqual(["(O.S.)"]);
    expect(parentheticalSuggestions("screen", [])).toEqual(["(OFF SCREEN)", "(ON SCREEN)"]);
  });
});

describe("previousSpeakerNames", () => {
  it("finds the speaker when the line before is dialogue", () => {
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: [
        cue("character", "MAYA"),
        cue("parenthetical", "(softly)"),
        cue("dialogue", "Hello."),
        cue("character"),
      ],
    });
    const lastSpeaker = previousSpeakerNames(doc, lastPos(doc));
    expect(lastSpeaker).toEqual(["MAYA"]);
    expect(characterSuggestions("MA", entries, ["Mabel", "MAYA"], lastSpeaker)).toEqual([
      "MABEL",
      "MARCUS",
      "MAYA",
    ]);
  });

  it("uses the page a character cue links to", () => {
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: [
        {
          type: "screenplayLine",
          attrs: { kind: "character" },
          content: [
            {
              type: "text",
              text: "MAI",
              marks: [{ type: "wikiLink", attrs: { target: "Maya" } }],
            },
          ],
        },
        cue("dialogue", "Hello."),
        cue("character"),
      ],
    });
    expect(previousSpeakerNames(doc, lastPos(doc))).toEqual(["MAI", "Maya"]);
  });

  it("keeps the normal order when the line before is not dialogue", () => {
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: [
        cue("character", "MAYA"),
        cue("dialogue", "Hello."),
        cue("action", "A door opens."),
        cue("character"),
      ],
    });
    const lastSpeaker = previousSpeakerNames(doc, lastPos(doc));
    expect(lastSpeaker).toEqual([]);
    expect(characterSuggestions("MA", entries, ["Mabel", "MAYA"], lastSpeaker)).toEqual([
      "MABEL",
      "MAYA",
      "MARCUS",
    ]);
  });
});
