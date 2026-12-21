import { describe, expect, it } from "vitest";

import {
  docFromElements,
  parseFountain,
  parseFountainTitlePage,
  type FountainElement,
} from "../screenplay/fountain";
import { exportFountain } from "./novel/fountain";
import { fixtureInput, fixtureSnapshot } from "./testFixture";

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const sceneOne: FountainElement[] = [
  { kind: "sceneHeading", text: "INT. THE GATE - NIGHT" },
  { kind: "action", text: "ARIA" },
  { kind: "character", text: "ARIA", spaced: false },
  { kind: "parenthetical", text: "(quietly)", spaced: false },
  { kind: "dialogue", text: "We leave at dawn." },
];

const sceneTwo: FountainElement[] = [
  { kind: "action", text: "The hall was empty." },
  { kind: "transition", text: "CUT TO:" },
];

function screenplaySnapshot() {
  const snapshot = fixtureSnapshot();
  snapshot.nodes.find((n) => n.id === "scene-gate")!.content = docFromElements(sceneOne);
  snapshot.nodes.find((n) => n.id === "scene-in")!.content = docFromElements(sceneTwo);
  for (const id of ["scene-snow"]) {
    snapshot.nodes.find((n) => n.id === id)!.content = docFromElements([
      { kind: "action", text: "Snow fell on the road." },
    ]);
  }
  return snapshot;
}

describe("Fountain export", () => {
  it("exports the current scene alone", () => {
    const input = fixtureInput(
      { scope: "scene", bookId: "book-1", sceneId: "scene-gate" },
      screenplaySnapshot(),
    );
    const text = decode(exportFountain(input));
    expect(text).toContain("INT. THE GATE - NIGHT");
    expect(text).toContain("ARIA\n(quietly)\nWe leave at dawn.");
    expect(text).not.toContain("The hall was empty.");
    expect(parseFountain(text)).toEqual(sceneOne);
  });

  it("exports the whole book in order with scene breaks", () => {
    const input = fixtureInput({ scope: "book", bookId: "book-1" }, screenplaySnapshot());
    const text = decode(exportFountain(input));
    expect(text.indexOf("INT. THE GATE - NIGHT")).toBeLessThan(text.indexOf("The hall was empty."));
    expect(text.indexOf("The hall was empty.")).toBeLessThan(
      text.indexOf("Snow fell on the road."),
    );
    expect(text).toContain(
      "We leave at dawn.\n\nThe hall was empty.\n\nCUT TO:\n\nSnow fell on the road.",
    );
    expect(text.endsWith("\n")).toBe(true);
  });

  it("writes book metadata as a title page and keeps it through a round trip", () => {
    const snapshot = screenplaySnapshot();
    snapshot.books[0]!.copyright = "© 2024 A. Writer";
    snapshot.books[0]!.publishing = {
      fountainTitlePage: [
        { key: "Credit", value: "written by" },
        { key: "Source", value: "based on a true story" },
        { key: "Draft date", value: "March 2024" },
        { key: "Contact", value: "A. Writer\nwriter@example.com" },
        { key: "Copyright", value: "© 2024 A. Writer" },
        { key: "Notes", value: "a note" },
        { key: "Studio", value: "Example Pictures" },
      ],
    };
    const input = fixtureInput({ scope: "book", bookId: "book-1" }, snapshot);
    const text = decode(exportFountain(input));
    const titlePage = parseFountainTitlePage(text);
    expect(titlePage.fields).toEqual([
      { key: "Title", value: "The Silver Road" },
      { key: "Credit", value: "written by" },
      { key: "Author", value: 'Élodie "E." Writer' },
      { key: "Source", value: "based on a true story" },
      { key: "Draft date", value: "March 2024" },
      { key: "Contact", value: "A. Writer\nwriter@example.com" },
      { key: "Notes", value: "a note" },
      { key: "Studio", value: "Example Pictures" },
      { key: "Copyright", value: "© 2024 A. Writer" },
    ]);
    expect(text).toContain(
      "Studio: Example Pictures\nCopyright: © 2024 A. Writer\n\nINT. THE GATE - NIGHT",
    );
    expect(parseFountain(text)).toEqual([
      ...sceneOne,
      ...sceneTwo,
      { kind: "action", text: "Snow fell on the road." },
    ]);
    const again = decode(
      exportFountain(fixtureInput({ scope: "book", bookId: "book-1" }, snapshot)),
    );
    expect(again).toBe(text);
  });

  it("writes no title page when a book has no metadata", () => {
    const snapshot = screenplaySnapshot();
    snapshot.books[0]!.title = "";
    snapshot.books[0]!.author = "";
    snapshot.books[0]!.publishing = {};
    const text = decode(
      exportFountain(fixtureInput({ scope: "book", bookId: "book-1" }, snapshot)),
    );
    expect(text.startsWith("INT. THE GATE - NIGHT")).toBe(true);
    expect(parseFountainTitlePage(text).fields).toEqual([]);
  });

  it("uses forced markers in exported screenplay text", () => {
    const snapshot = screenplaySnapshot();
    snapshot.nodes.find((n) => n.id === "scene-gate")!.content = docFromElements([
      { kind: "action", text: "ARIA" },
      { kind: "action", text: "INT. ROOM" },
      { kind: "character", text: "Aria" },
      { kind: "dialogue", text: "Hello." },
    ]);
    const text = decode(
      exportFountain(
        fixtureInput({ scope: "scene", bookId: "book-1", sceneId: "scene-gate" }, snapshot),
      ),
    );
    expect(text.startsWith("ARIA\n")).toBe(true);
    expect(text).not.toContain("!ARIA");
    expect(text).toContain("!INT. ROOM");
    expect(text).toContain("@Aria\nHello.");
  });
});
