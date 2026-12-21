import { describe, expect, it } from "vitest";

import { firstSceneHeading, sceneNameFromHeading } from "./sceneTitle";

function line(kind: string, text = "") {
  return {
    type: "screenplayLine",
    attrs: { kind },
    ...(text ? { content: [{ type: "text", text }] } : {}),
  };
}

function doc(...lines: ReturnType<typeof line>[]) {
  return { type: "doc", content: lines } as never;
}

describe("scene names from the first scene heading", () => {
  it("finds the first heading and skips lines before it", () => {
    expect(
      firstSceneHeading(
        doc(
          line("action", "A room."),
          line("sceneHeading", "INT. KITCHEN - DAY"),
          line("sceneHeading", "EXT. STREET - NIGHT"),
        ),
      ),
    ).toBe("INT. KITCHEN - DAY");
  });

  it("has no name without a scene heading", () => {
    expect(firstSceneHeading(doc(line("action", "A room.")))).toBeNull();
    expect(firstSceneHeading(doc(line("sceneHeading", "   ")))).toBeNull();
  });

  it("drops the leading INT./EXT. part unless asked to include it", () => {
    expect(sceneNameFromHeading("INT. KITCHEN - DAY", false)).toBe("KITCHEN - DAY");
    expect(sceneNameFromHeading("EXT. STREET - NIGHT", false)).toBe("STREET - NIGHT");
    expect(sceneNameFromHeading("INT./EXT. CAR - DUSK", false)).toBe("CAR - DUSK");
    expect(sceneNameFromHeading("INT. KITCHEN - DAY", true)).toBe("INT. KITCHEN - DAY");
    expect(sceneNameFromHeading("EXT. STREET - NIGHT", true)).toBe("EXT. STREET - NIGHT");
  });
});
