import { getSchema } from "@tiptap/core";
import { Node as ProseNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";

import { documentExtensions } from "../editor/schema";
import type { PmNode } from "../lib/types";
import { splitScreenplayAtHeadings } from "./splitHeadings";

const schema = getSchema(documentExtensions());

function text(value: string, marks?: PmNode["marks"]): PmNode {
  return marks ? { type: "text", text: value, marks } : { type: "text", text: value };
}

function line(
  kind: string,
  value: string,
  options: { marks?: PmNode["marks"]; attrs?: Record<string, unknown> } = {},
): PmNode {
  return {
    type: "screenplayLine",
    attrs: { kind, ...options.attrs },
    ...(value ? { content: [text(value, options.marks)] } : {}),
  };
}

function paragraph(value: string): PmNode {
  return { type: "paragraph", content: [text(value)] };
}

function doc(...content: PmNode[]): PmNode {
  return { type: "doc", content };
}

describe("splitScreenplayAtHeadings", () => {
  it("splits three scene headings into three scenes in order", () => {
    const original = doc(
      line("sceneHeading", "INT. ONE - DAY"),
      line("action", "First."),
      line("sceneHeading", "EXT. TWO - NIGHT"),
      line("action", "Second."),
      line("sceneHeading", "INT. THREE - DAY"),
      line("action", "Third."),
    );
    const parts = splitScreenplayAtHeadings(original);
    expect(parts).toEqual([
      doc(line("sceneHeading", "INT. ONE - DAY"), line("action", "First.")),
      doc(line("sceneHeading", "EXT. TWO - NIGHT"), line("action", "Second.")),
      doc(line("sceneHeading", "INT. THREE - DAY"), line("action", "Third.")),
    ]);
    parts!.forEach((part) => ProseNode.fromJSON(schema, part).check());
    expect(parts!.flatMap((part) => part.content ?? [])).toEqual(original.content);
  });

  it("keeps plain text before the first heading at the top of the current scene", () => {
    const original = doc(
      paragraph("A note before the scenes."),
      line("action", "An opening action."),
      line("sceneHeading", "INT. ONE - DAY"),
      line("action", "First."),
      line("sceneHeading", "EXT. TWO - NIGHT"),
      line("action", "Second."),
    );
    const parts = splitScreenplayAtHeadings(original);
    expect(parts?.[0]).toEqual(
      doc(
        paragraph("A note before the scenes."),
        line("action", "An opening action."),
        line("sceneHeading", "INT. ONE - DAY"),
        line("action", "First."),
      ),
    );
    expect(parts?.[1]).toEqual(
      doc(line("sceneHeading", "EXT. TWO - NIGHT"), line("action", "Second.")),
    );
  });

  it("keeps marks, attributes, element kinds and text exactly", () => {
    const original = doc(
      line("sceneHeading", "INT. ONE - DAY"),
      line("character", "MAYA", { attrs: { autoContd: true } }),
      line("parenthetical", "(quietly)", { attrs: { autoParens: "both" } }),
      line("dialogue", "Hello.", { marks: [{ type: "bold" }] }),
      line("action", "A note.", { marks: [{ type: "comment", attrs: { id: "c1" } }] }),
      line("sceneHeading", "EXT. TWO - NIGHT"),
      line("transition", "CUT TO:"),
      {
        type: "paragraph",
        content: [
          text("Link "),
          { type: "reference", attrs: { text: "Arrival" } },
          text(" end", [{ type: "italic" }]),
        ],
      },
    );
    const parts = splitScreenplayAtHeadings(original);
    expect(parts).toHaveLength(2);
    expect(parts?.[0]).toEqual(
      doc(
        line("sceneHeading", "INT. ONE - DAY"),
        line("character", "MAYA", { attrs: { autoContd: true } }),
        line("parenthetical", "(quietly)", { attrs: { autoParens: "both" } }),
        line("dialogue", "Hello.", { marks: [{ type: "bold" }] }),
        line("action", "A note.", { marks: [{ type: "comment", attrs: { id: "c1" } }] }),
      ),
    );
    expect(parts?.[1]).toEqual(
      doc(line("sceneHeading", "EXT. TWO - NIGHT"), line("transition", "CUT TO:"), {
        type: "paragraph",
        content: [
          text("Link "),
          { type: "reference", attrs: { text: "Arrival" } },
          text(" end", [{ type: "italic" }]),
        ],
      }),
    );
  });

  it("does nothing with one heading or none", () => {
    expect(splitScreenplayAtHeadings(doc(line("action", "Only action.")))).toBeNull();
    expect(
      splitScreenplayAtHeadings(
        doc(line("sceneHeading", "INT. ONE - DAY"), line("action", "Only one.")),
      ),
    ).toBeNull();
  });
});
