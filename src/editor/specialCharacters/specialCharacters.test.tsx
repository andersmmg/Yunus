import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";

vi.mock("../../state/language", () => ({ useLocale: () => "en" }));

import { registerEditor, unregisterEditor } from "../ai/registry";
import { documentExtensions } from "../schema";
import { commandForShortcut, getCommand, startShortcuts } from "../../shell/commands";
import { DialogHost } from "../../shell/dialogs";
import {
  SPECIAL_CHARACTERS,
  MAX_RECENT_CHARACTERS,
  recentCharacters,
  rememberSpecialCharacter,
  searchSpecialCharacters,
} from "./characters";
import { registerSpecialCharacters, runSpecialCharacterCommand } from ".";
import { openSpecialCharacterPicker } from "./SpecialCharacterDialog";
import { insertSpecialCharacter } from "./insert";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

Element.prototype.scrollIntoView ??= () => {};
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () =>
  ({
    top: 0,
    left: 0,
    bottom: 0,
    right: 0,
    width: 0,
    height: 0,
    x: 0,
    y: 0,
  }) as DOMRect;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let editor: Editor | null = null;
let element: HTMLDivElement | null = null;
let wrapper: HTMLDivElement | null = null;

function mount(node: ReactNode) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<>{node}</>));
}

function makeEditor(text = "Hello world") {
  element = document.createElement("div");
  wrapper = document.createElement("div");
  wrapper.append(element);
  document.body.append(wrapper);
  editor = new Editor({
    element,
    extensions: documentExtensions(),
    content: {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    },
  });
  return editor;
}

function setSelection(ed: Editor, from: number, to = from) {
  ed.view.dispatch(ed.state.tr.setSelection(TextSelection.create(ed.state.doc, from, to)));
}

function openPicker(): Promise<string | null> {
  let result: Promise<string | null> | undefined;
  act(() => {
    result = openSpecialCharacterPicker();
  });
  return result!;
}

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  act(() => input.dispatchEvent(new Event("input", { bubbles: true })));
}

function options(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>(".special-characters-item")];
}

beforeEach(() => {
  localStorage.clear();
  registerSpecialCharacters();
});

afterEach(() => {
  for (let i = 0; i < 10 && document.querySelector("[role='dialog']"); i += 1) {
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
  }
  if (editor) unregisterEditor(editor);
  editor?.destroy();
  editor = null;
  element?.remove();
  element = null;
  wrapper?.remove();
  wrapper = null;
  if (root) act(() => root!.unmount());
  root = null;
  host?.remove();
  host = null;
  vi.restoreAllMocks();
});

describe("special characters", () => {
  it("finds characters by name and keyword without duplicate entries", () => {
    expect(new Set(SPECIAL_CHARACTERS.map((item) => item.char)).size).toBe(
      SPECIAL_CHARACTERS.length,
    );
    expect(searchSpecialCharacters("em dash")[0]?.char).toBe("\u2014");
    expect(searchSpecialCharacters("eacute")[0]?.char).toBe("\u00e9");
    expect(searchSpecialCharacters("copyright").some((item) => item.char === "\u00a9")).toBe(true);
    expect(searchSpecialCharacters("ellipsis").some((item) => item.char === "\u2026")).toBe(true);
    expect(searchSpecialCharacters("nbsp").some((item) => item.char === "\u00a0")).toBe(true);
    expect(searchSpecialCharacters("arrow").length).toBeGreaterThanOrEqual(4);
    expect(searchSpecialCharacters("nothing-like-this")).toEqual([]);
  });

  it("searches in the dialog and inserts the selected character with Enter", async () => {
    mount(<DialogHost />);
    const result = openPicker();
    const input = document.querySelector<HTMLInputElement>(".special-characters-input")!;
    expect(input).not.toBeNull();
    typeInto(input, "copyright");
    expect(options().map((item) => item.textContent)).toEqual([
      expect.stringContaining("Copyright sign"),
    ]);
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await expect(result).resolves.toBe("\u00a9");
    expect(document.querySelector("[role='dialog']")).toBeNull();
  });

  it("inserts at the cursor as one undo step and keeps scroll", () => {
    const ed = makeEditor();
    setSelection(ed, 6);
    wrapper!.scrollTop = 120;

    insertSpecialCharacter(ed, "\u2014");

    expect(ed.state.doc.textContent).toBe("Hello\u2014 world");
    expect(ed.state.selection.from).toBe(7);
    expect(ed.state.selection.empty).toBe(true);
    expect(wrapper!.scrollTop).toBe(120);
    expect(recentCharacters()).toEqual(["\u2014"]);

    ed.commands.undo();
    expect(ed.state.doc.textContent).toBe("Hello world");
  });

  it("shows recent characters first when the search is empty", async () => {
    rememberSpecialCharacter("\u00a9");
    rememberSpecialCharacter("\u2014");
    expect(recentCharacters()).toEqual(["\u2014", "\u00a9"]);

    mount(<DialogHost />);
    const result = openPicker();
    const groups = [...document.querySelectorAll(".palette-group")].map((node) => node.textContent);
    expect(groups[0]).toBe("Recent");
    expect(options()[0]?.textContent).toContain("Em dash");
    expect(options()[1]?.textContent).toContain("Copyright sign");
    expect(options().filter((item) => item.textContent?.includes("Em dash"))).toHaveLength(1);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    await expect(result).resolves.toBeNull();
  });

  it("keeps the recent list unique and capped", () => {
    for (const item of SPECIAL_CHARACTERS.slice(0, MAX_RECENT_CHARACTERS + 2))
      rememberSpecialCharacter(item.char);
    expect(recentCharacters()).toHaveLength(MAX_RECENT_CHARACTERS);
    const first = SPECIAL_CHARACTERS[0]!.char;
    rememberSpecialCharacter(first);
    expect(recentCharacters()[0]).toBe(first);
    expect(recentCharacters().filter((char) => char === first)).toHaveLength(1);
  });

  it("runs from Insert with Ctrl+Alt+E and inserts from the picker", async () => {
    const command = getCommand("insert.specialCharacter")!;
    expect(command.title).toBe("Special character…");
    expect(command.shortcut).toBe("Ctrl+Alt+E");
    expect(command.menu).toBe("Insert");

    const ed = makeEditor();
    setSelection(ed, 6);
    wrapper!.scrollTop = 120;
    registerEditor(ed, { kind: "page", id: "p1", title: "Aria" });
    mount(<DialogHost />);

    let run: Promise<void> | undefined;
    act(() => {
      run = runSpecialCharacterCommand();
    });
    const input = document.querySelector<HTMLInputElement>(".special-characters-input")!;
    typeInto(input, "em dash");
    const option = options().find((item) => item.textContent?.includes("Em dash"))!;
    act(() => option.click());
    await run;

    expect(ed.state.doc.textContent).toBe("Hello\u2014 world");
    expect(ed.state.selection.from).toBe(7);
    expect(wrapper!.scrollTop).toBe(120);
    expect(recentCharacters()[0]).toBe("\u2014");
    expect(document.querySelector("[role='dialog']")).toBeNull();

    ed.commands.undo();
    expect(ed.state.doc.textContent).toBe("Hello world");
  });

  it("keeps Ctrl+Shift+U free and handles Ctrl+Alt+E before the editor", () => {
    const ed = makeEditor();
    registerEditor(ed, { kind: "page", id: "p1", title: "Aria" });
    mount(<DialogHost />);
    const stop = startShortcuts();
    let reachedEditor = false;
    const onKey = () => {
      reachedEditor = true;
    };
    ed.view.dom.addEventListener("keydown", onKey);
    try {
      expect(commandForShortcut("Ctrl+Shift+U")).toBeUndefined();
      expect(commandForShortcut("Ctrl+Alt+E")?.id).toBe("insert.specialCharacter");

      const old = new KeyboardEvent("keydown", {
        key: "u",
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        ed.view.dom.dispatchEvent(old);
      });
      expect(document.querySelector("[role='dialog']")).toBeNull();

      const plain = new KeyboardEvent("keydown", {
        key: "e",
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        ed.view.dom.dispatchEvent(plain);
      });
      expect(reachedEditor).toBe(true);
      expect(plain.defaultPrevented).toBe(false);

      reachedEditor = false;
      const next = new KeyboardEvent("keydown", {
        key: "e",
        ctrlKey: true,
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        ed.view.dom.dispatchEvent(next);
      });
      expect(reachedEditor).toBe(false);
      expect(next.defaultPrevented).toBe(true);
      expect(document.querySelector(".special-characters-input")).not.toBeNull();
    } finally {
      stop();
      ed.view.dom.removeEventListener("keydown", onKey);
      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      });
    }
  });
});
