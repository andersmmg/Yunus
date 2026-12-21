import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";

import { documentExtensions } from "../editor/schema";
import { screenplayPageBreakMarks } from "./pageBreaks";

let element: HTMLDivElement | null = null;
let editor: Editor | null = null;

function line(kind: string, text?: string) {
  return {
    type: "screenplayLine",
    attrs: { kind },
    ...(text ? { content: [{ type: "text", text }] } : {}),
  };
}

afterEach(() => {
  editor?.destroy();
  editor = null;
  element?.remove();
  element = null;
});

describe("chapter view page break marks", () => {
  it("marks the same page break as the editor in a read-only screenplay", () => {
    element = document.createElement("div");
    document.body.append(element);
    const actions = Array.from({ length: 30 }, (_, index) =>
      line("action", `Action ${index + 1}.`),
    );
    editor = new Editor({
      element,
      editable: false,
      extensions: [...documentExtensions(), screenplayPageBreakMarks()],
      content: { type: "doc", content: actions },
    });
    const marks = element.querySelectorAll(".screenplay-line.screenplay-page-break");
    expect(marks).toHaveLength(1);
    expect(marks[0]!.getAttribute("data-screenplay-page")).toBe("2");
    expect(marks[0]!.textContent).toBe("Action 30.");
  });
});
