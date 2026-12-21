import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";

import { documentExtensions } from "../editor/schema";
import {
  SCENE_PREFIXES,
  SCENE_TIMES,
  earlierSceneHeadings,
  parseSceneHeading,
  sceneHeadingParts,
  sceneHeadingSuggestions,
  sceneHeadingsBefore,
} from "./sceneHeadings";

const schema = getSchema(documentExtensions());

function line(kind: string, text?: string) {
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

describe("parseSceneHeading", () => {
  it("reads the location and time after the prefix", () => {
    expect(parseSceneHeading("INT. KITCHEN - NIGHT")).toEqual({
      location: "KITCHEN",
      time: "NIGHT",
    });
    expect(parseSceneHeading("ext. street - day")).toEqual({
      location: "STREET",
      time: "DAY",
    });
    expect(parseSceneHeading("INT./EXT. CAR - CONTINUOUS")).toEqual({
      location: "CAR",
      time: "CONTINUOUS",
    });
    expect(parseSceneHeading("i/e. VAN – DAWN")).toEqual({ location: "VAN", time: "DAWN" });
  });

  it("reads a heading with no time and ignores lines without a prefix", () => {
    expect(parseSceneHeading("EXT. STREET")).toEqual({ location: "STREET", time: "" });
    expect(parseSceneHeading("The room is dark.")).toBeNull();
    expect(parseSceneHeading("INT.")).toBeNull();
  });
});

describe("scene heading sources", () => {
  it("gathers headings before the open line, leaving out the line itself", () => {
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: [
        line("sceneHeading", "int. kitchen - night"),
        line("action", "A door opens."),
        line("sceneHeading", "EXT. STREET - DAY"),
        line("sceneHeading"),
      ],
    });
    expect(sceneHeadingsBefore(doc, lastPos(doc))).toEqual([
      "INT. KITCHEN - NIGHT",
      "EXT. STREET - DAY",
    ]);
    expect(sceneHeadingsBefore(doc, 0)).toEqual([]);
    expect(
      earlierSceneHeadings(doc, lastPos(doc), ["int. kitchen - night", "EXT. CAR - NIGHT"]),
    ).toEqual([
      "int. kitchen - night",
      "EXT. CAR - NIGHT",
      "INT. KITCHEN - NIGHT",
      "EXT. STREET - DAY",
    ]);
  });

  it("collects earlier locations and adds the standard times", () => {
    const parts = sceneHeadingParts(["INT. KITCHEN - NIGHT", "int. kitchen - day", "EXT. STREET"]);
    expect(parts.locations).toEqual(["KITCHEN", "STREET"]);
    expect(parts.times).toEqual([...new Set(["NIGHT", "DAY", ...SCENE_TIMES])]);
  });
});

describe("sceneHeadingSuggestions", () => {
  const headings = ["INT. KITCHEN - NIGHT", "EXT. STREET - DAY", "INT./EXT. CAR - DUSK"];

  it("offers the prefixes at the start of the line, ignoring case", () => {
    expect(sceneHeadingSuggestions("prefix", "", headings)).toEqual([...SCENE_PREFIXES]);
    expect(sceneHeadingSuggestions("prefix", "in", headings)).toEqual(["INT.", "INT./EXT."]);
    expect(sceneHeadingSuggestions("prefix", "I/E", headings)).toEqual(["I/E."]);
    expect(sceneHeadingSuggestions("prefix", "INT.", headings)).toEqual([]);
    expect(sceneHeadingSuggestions("prefix", "zz", headings)).toEqual([]);
  });

  it("offers earlier locations as the writer types", () => {
    expect(sceneHeadingSuggestions("location", "ki", headings)).toEqual(["KITCHEN"]);
    expect(sceneHeadingSuggestions("location", "TCH", headings)).toEqual(["KITCHEN"]);
    expect(sceneHeadingSuggestions("location", "s", headings)).toEqual(["STREET"]);
    expect(sceneHeadingSuggestions("location", "KITCHEN", headings)).toEqual([]);
    expect(
      sceneHeadingSuggestions("location", "HOME", ["INT. HOME - DAY", "INT. HOME OFFICE - DAY"]),
    ).toEqual(["HOME OFFICE"]);
    expect(sceneHeadingSuggestions("location", "nowhere", headings)).toEqual([]);
    expect(sceneHeadingSuggestions("location", "", headings)).toEqual(["KITCHEN", "STREET", "CAR"]);
  });

  it("offers the earlier and standard times after the dash", () => {
    expect(sceneHeadingSuggestions("time", "ni", headings)).toEqual([
      "NIGHT",
      "MORNING",
      "EVENING",
    ]);
    expect(sceneHeadingSuggestions("time", "nig", headings)).toEqual(["NIGHT"]);
    expect(sceneHeadingSuggestions("time", "ev", headings)).toEqual(["EVENING"]);
    expect(sceneHeadingSuggestions("time", "co", headings)).toEqual(["CONTINUOUS"]);
    expect(sceneHeadingSuggestions("time", "d", headings)).toEqual(["DAY", "DUSK", "DAWN"]);
    expect(sceneHeadingSuggestions("time", "night", headings)).toEqual([]);
    expect(sceneHeadingSuggestions("time", "xyz", headings)).toEqual([]);
  });

  it("keeps the option list short", () => {
    const many = ["INT. A - NIGHT", "EXT. B - DAY", "INT./EXT. C - DUSK"];
    expect(sceneHeadingSuggestions("time", "", many).length).toBeLessThanOrEqual(7);
  });
});
