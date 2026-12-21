import { afterEach, describe, expect, it } from "vitest";
import { Editor, Extension } from "@tiptap/core";
import { Slice } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";

import { documentExtensions } from "../editor/schema";
import { linkAutocomplete } from "../editor/linkAutocomplete";
import { sceneKeys } from "../write/editorExtensions";
import { useTitles } from "../state/project";
import {
  screenplayKindAt,
  screenplayMode,
  setScreenplayKind,
  type ScreenplayOptions,
} from "./extension";
import {
  DEFAULT_SCREENPLAY_KEYS,
  cleanScreenplayKeys,
  defaultScreenplayKeys,
  enterKind,
  isTransitionPhrase,
  nextTabKind,
  keepsUppercase,
  uppercaseSceneHeadingPrefix,
  type ScreenplayKind,
} from "./model";

let editor: Editor | null = null;
let element: HTMLElement | null = null;

Element.prototype.scrollIntoView ??= () => {};
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () =>
  ({ top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0, x: 0, y: 0 }) as DOMRect;

function line(kind: ScreenplayKind, text = "") {
  return {
    type: "screenplayLine",
    attrs: { kind },
    ...(text ? { content: [{ type: "text", text }] } : {}),
  };
}

function makeEditor(
  content: Record<string, unknown> | Record<string, unknown>[],
  extra: Extension[] = [],
  options: ScreenplayOptions = {},
): Editor {
  element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: [
      ...documentExtensions(),
      screenplayMode({ capitalizeSentences: () => false, ...options }),
      ...extra,
    ],
    content: { type: "doc", content: Array.isArray(content) ? content : [content] },
  });
  return editor;
}

function linkedCue(name: string, target: string) {
  return {
    type: "screenplayLine",
    attrs: { kind: "character" },
    content: [{ type: "text", text: name, marks: [{ type: "wikiLink", attrs: { target } }] }],
  };
}

function autoCue(name: string) {
  return {
    type: "screenplayLine",
    attrs: { kind: "character", autoContd: true },
    content: [{ type: "text", text: name }],
  };
}

function caretAtEnd(e: Editor) {
  const end = e.state.doc.content.size - 1;
  e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, end)));
}

function caretAt(e: Editor, pos: number) {
  e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, pos)));
}

function press(e: Editor, key: string, init: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  return e.view.someProp("handleKeyDown", (handle) => handle(e.view, event)) === true;
}

function pressScreenplay(e: Editor, key: string, init: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  const plugin = e.state.plugins.find((p) =>
    String((p as unknown as { key?: string }).key).startsWith("screenplay"),
  );
  const handle = plugin?.props.handleKeyDown;
  return handle ? handle.call(plugin, e.view, event) === true : false;
}

function typeChar(e: Editor, text: string): boolean {
  const { from, to } = e.state.selection;
  return (
    e.view.someProp("handleTextInput", (handle) =>
      handle(e.view, from, to, text, () => e.state.tr),
    ) === true
  );
}

function paste(e: Editor, raw: string): boolean {
  const event = { clipboardData: { getData: () => raw } } as unknown as ClipboardEvent;
  return e.view.someProp("handlePaste", (handle) => handle(e.view, event, Slice.empty)) === true;
}

function type(e: Editor, text: string) {
  for (const ch of text) {
    if (typeChar(e, ch)) continue;
    const at = e.state.selection.head;
    e.view.dispatch(e.state.tr.insertText(ch, at));
  }
}

function kinds(e: Editor): string[] {
  const out: string[] = [];
  e.state.doc.forEach((node) => out.push(String(node.attrs.kind)));
  return out;
}

function texts(e: Editor): string[] {
  const out: string[] = [];
  e.state.doc.forEach((node) => out.push(node.textContent));
  return out;
}

afterEach(() => {
  editor?.destroy();
  editor = null;
  element?.remove();
  element = null;
  useTitles.setState({ entries: [], byKey: new Map(), byId: new Map() });
});

describe("screenplay key table", () => {
  const enters: [ScreenplayKind, ScreenplayKind][] = [
    ["sceneHeading", "action"],
    ["action", "action"],
    ["character", "dialogue"],
    ["dialogue", "action"],
    ["parenthetical", "dialogue"],
    ["transition", "sceneHeading"],
  ];

  it.each(enters)("Enter on %s starts %s", (from, to) => {
    const e = makeEditor(line(from, "hello"));
    caretAtEnd(e);
    expect(press(e, "Enter")).toBe(true);
    expect(kinds(e)).toEqual([from, to]);
    expect(e.state.selection.from).toBe(e.state.doc.child(0).nodeSize + 1);
  });

  const tabs: [ScreenplayKind, ScreenplayKind][] = [
    ["sceneHeading", "action"],
    ["action", "character"],
    ["character", "dialogue"],
    ["dialogue", "parenthetical"],
    ["parenthetical", "transition"],
    ["transition", "action"],
  ];

  it.each(tabs)("Tab on %s makes %s", async (from, to) => {
    const e = makeEditor(line(from, "john doe"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    caretAtEnd(e);
    expect(press(e, "Tab")).toBe(true);
    expect(kinds(e)).toEqual([to]);
    const base = from === "transition" ? "JOHN DOE" : "john doe";
    expect(texts(e)).toEqual([
      to === "parenthetical" ? `(${base})` : keepsUppercase(to) ? base.toUpperCase() : base,
    ]);
  });

  const cycle: ScreenplayKind[] = [
    "sceneHeading",
    "action",
    "character",
    "dialogue",
    "parenthetical",
    "transition",
  ];

  it.each(cycle)("reverses the Tab cycle with Shift+Tab on %s", (kind) => {
    const e = makeEditor(line(kind, "x"));
    caretAtEnd(e);
    expect(press(e, "Tab", { shiftKey: true })).toBe(true);
    expect(kinds(e), kind).toEqual([nextTabKind(kind, true)]);
  });

  it.each(cycle)("cycles forward from the line's own kind on an empty %s line", (kind) => {
    const e = makeEditor(line(kind));
    caretAt(e, 1);
    expect(press(e, "Tab")).toBe(true);
    expect(kinds(e), kind).toEqual([nextTabKind(kind)]);
  });

  it.each(cycle)("cycles backward from the line's own kind on an empty %s line", (kind) => {
    const e = makeEditor(line(kind));
    caretAt(e, 1);
    expect(press(e, "Tab", { shiftKey: true })).toBe(true);
    expect(kinds(e), kind).toEqual([nextTabKind(kind, true)]);
  });

  it("reverses the cycle with the key WebKit sends for Shift+Tab", () => {
    const e = makeEditor(line("action", "x"));
    caretAtEnd(e);
    const event = new KeyboardEvent("keydown", {
      key: "Unidentified",
      code: "Tab",
      keyCode: 9,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    const handled = e.view.someProp("handleKeyDown", (handle) => handle(e.view, event));
    expect(handled).toBe(true);
    expect(kinds(e)).toEqual(["transition"]);
  });

  it("splits the line at the caret and keeps the text", () => {
    const e = makeEditor(line("action", "hello"));
    caretAt(e, 3);
    expect(press(e, "Enter")).toBe(true);
    expect(kinds(e)).toEqual(["action", "action"]);
    expect(texts(e)).toEqual(["he", "llo"]);
    expect(e.state.selection.from).toBe(5);
  });

  it("uppercases the new scene heading when Enter splits a transition", () => {
    const e = makeEditor(line("transition", "fade out"));
    caretAt(e, 6);
    expect(press(e, "Enter")).toBe(true);
    expect(kinds(e)).toEqual(["transition", "sceneHeading"]);
    expect(texts(e)).toEqual(["fade ", "OUT"]);
  });

  it("converts in one undo step", () => {
    const e = makeEditor(line("action", "Maya"));
    caretAtEnd(e);
    press(e, "Tab");
    expect(kinds(e)).toEqual(["character"]);
    expect(texts(e)).toEqual(["MAYA"]);
    e.commands.undo();
    expect(kinds(e)).toEqual(["action"]);
    expect(texts(e)).toEqual(["Maya"]);
  });

  it("keeps each line in the table consistent with the model", () => {
    for (const [from, to] of enters) expect(enterKind(from)).toBe(to);
  });
});

describe("custom screenplay keys", () => {
  it("uses the default Enter and Tab targets", () => {
    expect(DEFAULT_SCREENPLAY_KEYS).toEqual({
      enter: {
        sceneHeading: "action",
        action: "action",
        character: "dialogue",
        parenthetical: "dialogue",
        dialogue: "action",
        transition: "sceneHeading",
      },
      tab: {
        sceneHeading: "action",
        action: "character",
        character: "dialogue",
        dialogue: "parenthetical",
        parenthetical: "transition",
        transition: "action",
      },
      nextTab: {
        sceneHeading: "action",
        action: "character",
        character: "dialogue",
        dialogue: "parenthetical",
        parenthetical: "transition",
        transition: "action",
      },
      prevTab: {
        sceneHeading: "action",
        action: "transition",
        character: "action",
        dialogue: "character",
        parenthetical: "dialogue",
        transition: "parenthetical",
      },
    });
    expect(enterKind("action")).toBe("action");
    expect(nextTabKind("action")).toBe("character");
    expect(nextTabKind("action", true)).toBe("transition");
  });

  it("loads old saved keys and adds the next and previous Tab defaults", () => {
    const keys = cleanScreenplayKeys({
      enter: { action: "dialogue" },
      tab: { action: "transition" },
    });
    expect(keys.enter.action).toBe("dialogue");
    expect(keys.tab.action).toBe("transition");
    expect(keys.nextTab.action).toBe("character");
    expect(keys.prevTab.action).toBe("transition");
    expect(keys.prevTab.character).toBe("action");
  });

  it("uses changed Tab switches and Shift+Tab switches targets without restarting", () => {
    const keys = defaultScreenplayKeys();
    const e = makeEditor(line("action", "hello"), [], { keys: () => keys });
    caretAtEnd(e);
    keys.nextTab.action = "dialogue";
    expect(press(e, "Tab")).toBe(true);
    expect(kinds(e)).toEqual(["dialogue"]);
    keys.prevTab.dialogue = "transition";
    expect(press(e, "Tab", { shiftKey: true })).toBe(true);
    expect(kinds(e)).toEqual(["transition"]);
  });

  it("uses changed Enter and Tab targets without restarting the editor", () => {
    const keys = defaultScreenplayKeys();
    const e = makeEditor(line("action", "hello"), [], { keys: () => keys });
    caretAtEnd(e);
    keys.enter.action = "dialogue";
    expect(press(e, "Enter")).toBe(true);
    expect(kinds(e)).toEqual(["action", "dialogue"]);
    keys.tab.dialogue = "action";
    expect(press(e, "Tab")).toBe(true);
    expect(kinds(e)).toEqual(["action", "action"]);
  });

  it("goes before a changed Tab target on Shift+Tab in the standard cycle", () => {
    const keys = defaultScreenplayKeys();
    keys.tab.action = "transition";
    const e = makeEditor(line("action", "hello"), [], { keys: () => keys });
    caretAtEnd(e);
    expect(press(e, "Tab", { shiftKey: true })).toBe(true);
    expect(kinds(e)).toEqual(["parenthetical"]);
  });

  it("keeps a changed Tab conversion in one undo step", () => {
    const keys = defaultScreenplayKeys();
    keys.tab.action = "transition";
    const e = makeEditor(line("action", "Maya"), [], { keys: () => keys });
    caretAtEnd(e);
    expect(press(e, "Tab")).toBe(true);
    expect(kinds(e)).toEqual(["transition"]);
    expect(texts(e)).toEqual(["MAYA"]);
    e.commands.undo();
    expect(kinds(e)).toEqual(["action"]);
    expect(texts(e)).toEqual(["Maya"]);
  });
});

describe("screenplay typing", () => {
  it("turns int. and ext. at the start of Action into a Scene heading", () => {
    for (const prefix of ["int", "ext"]) {
      const e = makeEditor(line("action"));
      caretAt(e, 1);
      type(e, `${prefix}. kitchen`);
      expect(kinds(e), prefix).toEqual(["sceneHeading"]);
      expect(texts(e), prefix).toEqual([`${prefix.toUpperCase()}. KITCHEN`]);
      e.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
  });

  it("uppercases only the prefix when converting an Action line", () => {
    const e = makeEditor(line("action", "int. kitchen"));
    caretAtEnd(e);
    e.view.dispatch(e.state.tr.insertText(" "));
    expect(kinds(e)).toEqual(["sceneHeading"]);
    expect(texts(e)).toEqual(["INT. kitchen "]);
    expect(uppercaseSceneHeadingPrefix("ext. street")).toBe("EXT. street");
    expect(uppercaseSceneHeadingPrefix("Int./Ext. road")).toBe("INT./EXT. road");
    expect(uppercaseSceneHeadingPrefix("i/e. car")).toBe("I/E. car");
  });

  it("converts every scene heading prefix form in upper, lower and mixed case", () => {
    const cases: [string, string][] = [
      ["int. room", "INT. room"],
      ["INT. room", "INT. room"],
      ["Int. room", "INT. room"],
      ["ext. street", "EXT. street"],
      ["EXT. street", "EXT. street"],
      ["Ext. street", "EXT. street"],
      ["int./ext. car", "INT./EXT. car"],
      ["INT./EXT. car", "INT./EXT. car"],
      ["Int./Ext. car", "INT./EXT. car"],
      ["i/e. car", "I/E. car"],
      ["I/E. car", "I/E. car"],
      ["I/E car", "I/E car"],
    ];
    for (const [input, expected] of cases) {
      const e = makeEditor(line("action", input));
      caretAtEnd(e);
      e.view.dispatch(e.state.tr.insertText(" "));
      expect(kinds(e), input).toEqual(["sceneHeading"]);
      expect(texts(e), input).toEqual([`${expected} `]);
      e.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
  });

  it("recovers a stray paragraph on the next edit and converts its prefix", () => {
    const e = makeEditor(line("action", "Action one"));
    e.view.dispatch(
      e.state.tr.replaceWith(0, e.state.doc.content.size, e.state.schema.nodes.paragraph!.create()),
    );
    expect(kinds(e)).toEqual(["action"]);
    caretAt(e, 1);
    type(e, "ext. park");
    expect(kinds(e)).toEqual(["sceneHeading"]);
    expect(texts(e)).toEqual(["EXT. PARK"]);
  });

  it("puts one space on each side of every dash type in a scene heading", () => {
    for (const dash of ["-", "–", "—"]) {
      const tight = makeEditor(line("sceneHeading"));
      caretAt(tight, 1);
      type(tight, `int. home${dash}day`);
      expect(texts(tight), dash).toEqual([`INT. HOME ${dash} DAY`]);
      expect(tight.state.selection.from, dash).toBe(1 + `INT. HOME ${dash} DAY`.length);
      tight.destroy();
      editor = null;
      element?.remove();

      const loose = makeEditor(line("sceneHeading"));
      caretAt(loose, 1);
      type(loose, `int. home  ${dash}  day`);
      expect(texts(loose), dash).toEqual([`INT. HOME ${dash} DAY`]);
      loose.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
  });

  it("keeps the caret after the added space when a dash is typed between words", () => {
    for (const dash of ["-", "–", "—"]) {
      const e = makeEditor(line("sceneHeading", "INT. HOMEDAY"));
      caretAt(e, 1 + "INT. HOME".length);
      type(e, dash);
      expect(texts(e), dash).toEqual([`INT. HOME ${dash} DAY`]);
      expect(e.state.selection.from, dash).toBe(1 + `INT. HOME ${dash} `.length);
      type(e, "S");
      expect(texts(e), dash).toEqual([`INT. HOME ${dash} SDAY`]);
      e.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
  });

  it("normalizes spaces around an existing dash on the next edit", () => {
    const e = makeEditor(line("sceneHeading", "INT. HOME  -  DAY"));
    caretAtEnd(e);
    type(e, "!");
    expect(texts(e)).toEqual(["INT. HOME - DAY!"]);
  });

  it("leaves a scene heading dash alone until text follows it", () => {
    const cases: [string, string][] = [
      ["-", "-"],
      ["- ", "- "],
      [" - DAY", " - DAY"],
      ["int. home-", "INT. HOME-"],
      ["int. home- ", "INT. HOME- "],
      ["int. home -", "INT. HOME -"],
      ["int. home - ", "INT. HOME - "],
    ];
    for (const [raw, expected] of cases) {
      const e = makeEditor(line("sceneHeading"));
      caretAt(e, 1);
      type(e, raw);
      expect(texts(e), raw).toEqual([expected]);
      expect(e.state.selection.from, raw).toBe(1 + expected.length);
      e.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
  });

  it("adds the spaces around a dash once text is typed after it", () => {
    for (const dash of ["-", "–", "—"]) {
      const e = makeEditor(line("sceneHeading"));
      caretAt(e, 1);
      type(e, `int. home${dash} `);
      expect(texts(e), dash).toEqual([`INT. HOME${dash} `]);
      type(e, "d");
      expect(texts(e), dash).toEqual([`INT. HOME ${dash} D`]);
      expect(e.state.selection.from, dash).toBe(1 + `INT. HOME ${dash} D`.length);
      e.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
  });

  it("lets Backspace erase the spaces and the dash in a scene heading", () => {
    const e = makeEditor(line("sceneHeading", "INT. HOME - DAY"));
    caretAtEnd(e);
    const expected = [
      "INT. HOME - DA",
      "INT. HOME - D",
      "INT. HOME - ",
      "INT. HOME -",
      "INT. HOME ",
      "INT. HOME",
    ];
    for (const next of expected) {
      const at = e.state.selection.from;
      e.view.dispatch(e.state.tr.delete(at - 1, at));
      expect(texts(e), next).toEqual([next]);
      expect(e.state.selection.from, next).toBe(1 + next.length);
    }
  });

  it("does not put back a scene heading space or dash removed with Backspace or Delete", () => {
    const e = makeEditor(line("sceneHeading", "INT. HOME - DAY"));
    // Delete the left space while DAY is still on the right.
    caretAt(e, 1 + "INT. HOME ".length);
    e.view.dispatch(e.state.tr.delete(1 + "INT. HOME".length, 1 + "INT. HOME ".length));
    expect(texts(e)).toEqual(["INT. HOME- DAY"]);
    const afterSpace = e.state.selection.from;
    e.view.dispatch(e.state.tr.delete(afterSpace, afterSpace + 1));
    expect(texts(e)).toEqual(["INT. HOME DAY"]);
    e.destroy();
    // Delete the right space while the words on both sides remain.
    const spaced = makeEditor(line("sceneHeading", "INT. HOME - DAY"));
    caretAt(spaced, 1 + "INT. HOME -".length);
    spaced.view.dispatch(
      spaced.state.tr.delete(1 + "INT. HOME -".length, 1 + "INT. HOME - ".length),
    );
    expect(texts(spaced)).toEqual(["INT. HOME -DAY"]);
  });

  it("undoes a prefix conversion back to Action", () => {
    const e = makeEditor(line("action", "int. kitchen"));
    caretAtEnd(e);
    e.view.dispatch(e.state.tr.insertText(" "));
    expect(kinds(e)).toEqual(["sceneHeading"]);
    e.commands.undo();
    expect(kinds(e)).toEqual(["action"]);
    expect(texts(e)).toEqual(["int. kitchen "]);
  });

  it("keeps each conversion a separate undo step from typing", () => {
    const e = makeEditor(line("action"));
    caretAt(e, 1);
    type(e, "Maya");
    press(e, "Tab");
    expect(kinds(e)).toEqual(["character"]);
    expect(texts(e)).toEqual(["MAYA"]);
    press(e, "Tab");
    expect(kinds(e)).toEqual(["dialogue"]);
    e.commands.undo();
    expect(kinds(e)).toEqual(["character"]);
    expect(texts(e)).toEqual(["MAYA"]);
    e.commands.undo();
    expect(kinds(e)).toEqual(["action"]);
    expect(texts(e)).toEqual(["Maya"]);
  });

  it("leaves words that only start like a prefix alone", () => {
    const e = makeEditor(line("action"));
    caretAt(e, 1);
    type(e, "internal.");
    expect(kinds(e)).toEqual(["action"]);
    expect(texts(e)).toEqual(["internal."]);
  });

  it("turns a typed one-word transition to or fade in/out into an all-caps Transition", () => {
    const phrases = [
      "fade in:",
      "fade out:",
      "fade to:",
      "cut to:",
      "dissolve to:",
      "wipe to:",
      "match to:",
      "Fade In:",
      "CUT TO:",
    ];
    for (const phrase of phrases) {
      const e = makeEditor(line("action"));
      caretAt(e, 1);
      type(e, phrase);
      expect(kinds(e), phrase).toEqual(["transition"]);
      expect(texts(e), phrase).toEqual([phrase.toUpperCase()]);
      e.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
  });

  it("leaves longer transition phrases and phrases inside a sentence as Action", () => {
    const cases = [
      "fade to black:",
      "cut to black:",
      "cut back to:",
      "smash cut to:",
      "match cut to:",
      "jump cut to:",
      "hard cut to:",
      "iris out:",
      "intercut with:",
      "then fade to:",
      "fade to",
      "cut to the chase:",
      "the cut to:",
    ];
    for (const raw of cases) {
      const e = makeEditor(line("action"));
      caretAt(e, 1);
      type(e, raw);
      expect(kinds(e), raw).toEqual(["action"]);
      expect(texts(e), raw).toEqual([raw]);
      e.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
    expect(isTransitionPhrase("  cut to:  ")).toBe(true);
    expect(isTransitionPhrase("dissolve to:")).toBe(true);
    expect(isTransitionPhrase("smash cut to:")).toBe(false);
    expect(isTransitionPhrase("fade in:")).toBe(true);
    expect(isTransitionPhrase("fade out:")).toBe(true);
    expect(isTransitionPhrase("iris out:")).toBe(false);
    expect(isTransitionPhrase("cut to: black")).toBe(false);
  });

  it("uppercases a line made Transition from the line type menu", () => {
    const e = makeEditor(line("action", "fade to:"));
    caretAtEnd(e);
    expect(setScreenplayKind(e, "transition")).toBe(true);
    expect(kinds(e)).toEqual(["transition"]);
    expect(texts(e)).toEqual(["FADE TO:"]);
    expect(e.state.selection.from).toBe(9);
  });

  it("uppercases pasted text in a transition line", () => {
    const e = makeEditor(line("transition"));
    caretAt(e, 1);
    const event = { clipboardData: { getData: () => "dissolve to:" } } as unknown as ClipboardEvent;
    e.view.someProp("handlePaste", (handle) => handle(e.view, event, Slice.empty));
    expect(kinds(e)).toEqual(["transition"]);
    expect(texts(e)).toEqual(["DISSOLVE TO:"]);
  });

  it("uppercases existing transition lines when a script opens", async () => {
    const e = makeEditor(line("transition", "fade out:"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(kinds(e)).toEqual(["transition"]);
    expect(texts(e)).toEqual(["FADE OUT:"]);
    expect(e.getJSON().content?.[0]?.content).toEqual([{ type: "text", text: "FADE OUT:" }]);
  });

  it("undoes a transition conversion back to Action", () => {
    const e = makeEditor(line("action", "cut to:"));
    caretAtEnd(e);
    e.view.dispatch(e.state.tr.insertText(" "));
    expect(kinds(e)).toEqual(["transition"]);
    expect(texts(e)).toEqual(["CUT TO: "]);
    e.commands.undo();
    expect(kinds(e)).toEqual(["action"]);
    expect(texts(e)).toEqual(["cut to: "]);
  });

  it("turns ( at the start of Dialogue into a parenthetical with the caret inside", () => {
    const e = makeEditor(line("dialogue"));
    caretAt(e, 1);
    expect(typeChar(e, "(")).toBe(true);
    expect(kinds(e)).toEqual(["parenthetical"]);
    expect(texts(e)).toEqual(["()"]);
    expect(e.state.selection.from).toBe(2);
    e.view.dispatch(e.state.tr.insertText("beat", e.state.selection.from));
    expect(texts(e)).toEqual(["(beat)"]);
    press(e, "Enter");
    expect(kinds(e)).toEqual(["parenthetical", "dialogue"]);
    expect(texts(e)).toEqual(["(beat)", ""]);
  });

  it("turns ( at the start of any line kind into a parenthetical", () => {
    for (const kind of ["action", "character", "sceneHeading", "transition"] as const) {
      const e = makeEditor(line(kind, kind === "action" ? "" : "BEAT"));
      caretAt(e, 1);
      expect(typeChar(e, "("), kind).toBe(true);
      expect(kinds(e)).toEqual(["parenthetical"]);
      expect(texts(e)).toEqual([kind === "action" ? "()" : "(BEAT)"]);
      expect(e.state.selection.from).toBe(2);
      e.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
  });

  it("wraps existing action text when ( is typed at the start", () => {
    const e = makeEditor(line("action", "hello there"));
    caretAt(e, 1);
    expect(typeChar(e, "(")).toBe(true);
    expect(kinds(e)).toEqual(["parenthetical"]);
    expect(texts(e)).toEqual(["(hello there)"]);
    expect(e.state.selection.from).toBe(2);
  });

  it("turns a new line from Enter into a parenthetical when ( is typed first", () => {
    const e = makeEditor(line("action", "Hello."));
    caretAtEnd(e);
    expect(press(e, "Enter")).toBe(true);
    expect(kinds(e)).toEqual(["action", "action"]);
    const start = e.state.doc.child(0).nodeSize;
    expect(typeChar(e, "(")).toBe(true);
    expect(kinds(e)).toEqual(["action", "parenthetical"]);
    expect(texts(e)).toEqual(["Hello.", "()"]);
    expect(e.state.selection.from).toBe(start + 2);
  });

  it("leaves ( alone anywhere else", () => {
    const e = makeEditor(line("dialogue", "hello"));
    caretAtEnd(e);
    expect(typeChar(e, "(")).toBe(false);
    expect(kinds(e)).toEqual(["dialogue"]);
  });

  it("wraps typed parenthetical text in parentheses with the caret inside", () => {
    const e = makeEditor(line("parenthetical"));
    caretAt(e, 1);
    type(e, "beat");
    expect(texts(e)).toEqual(["(beat)"]);
    expect(e.state.selection.from).toBe(6);
    type(e, "s");
    expect(texts(e)).toEqual(["(beats)"]);
  });

  it("does not double parentheses the writer typed", () => {
    for (const raw of ["(beat)", "(beat", "beat)", "(beat)"]) {
      const e = makeEditor(line("parenthetical"));
      caretAt(e, 1);
      type(e, raw);
      expect(texts(e), raw).toEqual(["(beat)"]);
      e.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
  });

  it("keeps typing inside the parentheses when the caret sits after them", () => {
    const e = makeEditor(line("parenthetical", "(beat)"));
    caretAtEnd(e);
    type(e, "!");
    expect(texts(e)).toEqual(["(beat!)"]);
  });

  it("wraps text when Tab makes a Dialogue line parenthetical", () => {
    const e = makeEditor(line("dialogue", "beat"));
    caretAtEnd(e);
    expect(press(e, "Tab")).toBe(true);
    expect(kinds(e)).toEqual(["parenthetical"]);
    expect(texts(e)).toEqual(["(beat)"]);
    expect(e.state.selection.from).toBe(6);
  });

  it("removes the added parentheses after a Tab round trip from Action", () => {
    for (const next of ["dialogue", "action"] as const) {
      const keys = defaultScreenplayKeys();
      keys.tab.action = "parenthetical";
      keys.tab.parenthetical = next;
      const e = makeEditor(line("action"), [], { keys: () => keys });
      caretAt(e, 1);
      type(e, "beat");
      expect(press(e, "Tab")).toBe(true);
      expect(kinds(e)).toEqual(["parenthetical"]);
      expect(texts(e)).toEqual(["(beat)"]);
      expect(press(e, "Tab")).toBe(true);
      expect(kinds(e)).toEqual([next]);
      expect(texts(e)).toEqual(["beat"]);
      e.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
  });

  it("removes added parentheses when the line type menu leaves Parenthetical", () => {
    for (const target of [
      "character",
      "dialogue",
      "action",
      "transition",
      "sceneHeading",
    ] as const) {
      const e = makeEditor(line("action", "beat"));
      caretAtEnd(e);
      expect(setScreenplayKind(e, "parenthetical")).toBe(true);
      expect(texts(e)).toEqual(["(beat)"]);
      expect(setScreenplayKind(e, target)).toBe(true);
      expect(kinds(e)).toEqual([target]);
      expect(texts(e)).toEqual([keepsUppercase(target) ? "BEAT" : "beat"]);
      e.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
  });

  it("keeps user-typed parentheses when a parenthetical conversion leaves", () => {
    const cases = [
      ["(beat)", "(beat)"],
      ["(beat", "(beat"],
      ["beat)", "beat)"],
    ] as const;
    for (const [raw, expected] of cases) {
      const keys = defaultScreenplayKeys();
      keys.tab.action = "parenthetical";
      keys.tab.parenthetical = "action";
      const e = makeEditor(line("action", raw), [], { keys: () => keys });
      caretAtEnd(e);
      expect(press(e, "Tab")).toBe(true);
      expect(texts(e)).toEqual(["(" + raw.replace(/^\(/, "").replace(/\)$/, "") + ")"]);
      expect(press(e, "Tab")).toBe(true);
      expect(texts(e)).toEqual([expected]);
      e.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
    const e = makeEditor(line("parenthetical", "(beat)"));
    caretAtEnd(e);
    expect(setScreenplayKind(e, "action")).toBe(true);
    expect(texts(e)).toEqual(["(beat)"]);
  });

  it("removes both parentheses added when ( turns Dialogue into a parenthetical", () => {
    const e = makeEditor(line("dialogue"));
    caretAt(e, 1);
    expect(typeChar(e, "(")).toBe(true);
    type(e, "beat");
    expect(texts(e)).toEqual(["(beat)"]);
    expect(press(e, "Tab")).toBe(true);
    expect(kinds(e)).toEqual(["transition"]);
    expect(texts(e)).toEqual(["BEAT"]);
  });

  it("puts () around the caret when Tab makes an empty line Parenthetical", () => {
    const keys = defaultScreenplayKeys();
    keys.tab.action = "parenthetical";
    keys.tab.parenthetical = "dialogue";
    const e = makeEditor(line("action"), [], { keys: () => keys });
    caretAt(e, 1);
    expect(press(e, "Tab")).toBe(true);
    expect(kinds(e)).toEqual(["parenthetical"]);
    expect(texts(e)).toEqual(["()"]);
    expect(e.state.doc.child(0).attrs.autoParens).toBe("both");
    expect(e.state.selection.from).toBe(2);
    caretAt(e, 1);
    expect(e.state.selection.from).toBe(2);
    caretAtEnd(e);
    expect(e.state.selection.from).toBe(2);
    type(e, "beat");
    expect(texts(e)).toEqual(["(beat)"]);
    expect(press(e, "Tab")).toBe(true);
    expect(kinds(e)).toEqual(["dialogue"]);
    expect(texts(e)).toEqual(["beat"]);
    expect(e.state.doc.child(0).attrs.autoParens).toBe("");
  });

  it("puts () around the caret when the line type menu makes an empty line Parenthetical", () => {
    const e = makeEditor(line("action"));
    caretAt(e, 1);
    expect(setScreenplayKind(e, "parenthetical")).toBe(true);
    expect(texts(e)).toEqual(["()"]);
    expect(e.state.doc.child(0).attrs.autoParens).toBe("both");
    expect(e.state.selection.from).toBe(2);
    type(e, "beat");
    expect(texts(e)).toEqual(["(beat)"]);
    expect(setScreenplayKind(e, "action")).toBe(true);
    expect(texts(e)).toEqual(["beat"]);
    expect(e.state.doc.child(0).attrs.autoParens).toBe("");
  });

  it("leaves an empty line when an unchanged auto () Parenthetical switches away", () => {
    const keys = defaultScreenplayKeys();
    keys.tab.action = "parenthetical";
    keys.tab.parenthetical = "action";
    const e = makeEditor(line("action"), [], { keys: () => keys });
    caretAt(e, 1);
    expect(press(e, "Tab")).toBe(true);
    expect(texts(e)).toEqual(["()"]);
    expect(press(e, "Tab")).toBe(true);
    expect(kinds(e)).toEqual(["action"]);
    expect(texts(e)).toEqual([""]);
    expect(e.state.selection.from).toBe(1);
    expect(e.state.doc.child(0).attrs.autoParens).toBe("");
    expect(setScreenplayKind(e, "dialogue")).toBe(true);
    expect(texts(e)).toEqual([""]);
  });

  it("puts () in an empty Parenthetical line made by Enter", () => {
    const keys = defaultScreenplayKeys();
    keys.enter.action = "parenthetical";
    const e = makeEditor(line("action"), [], { keys: () => keys });
    caretAt(e, 1);
    expect(press(e, "Enter")).toBe(true);
    expect(kinds(e)).toEqual(["action", "parenthetical"]);
    expect(texts(e)).toEqual(["", "()"]);
    expect(e.state.doc.child(1).attrs.autoParens).toBe("both");
    expect(e.state.selection.from).toBe(e.state.doc.child(0).nodeSize + 2);
    type(e, "beat");
    expect(texts(e)).toEqual(["", "(beat)"]);
    expect(setScreenplayKind(e, "action")).toBe(true);
    expect(texts(e)).toEqual(["", "beat"]);
  });

  it("wraps text when the line type menu makes a line parenthetical", () => {
    const e = makeEditor(line("dialogue", "beat"));
    caretAtEnd(e);
    expect(setScreenplayKind(e, "parenthetical")).toBe(true);
    expect(kinds(e)).toEqual(["parenthetical"]);
    expect(texts(e)).toEqual(["(beat)"]);
    expect(e.state.selection.from).toBe(6);
  });

  it("wraps existing parenthetical lines when a script opens", async () => {
    const e = makeEditor(line("parenthetical", "beat"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(texts(e)).toEqual(["(beat)"]);
    expect(e.getJSON().content?.[0]?.content).toEqual([{ type: "text", text: "(beat)" }]);
  });

  it("adds (CONT'D) when the same character speaks again and starts dialogue", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      line("character"),
    ]);
    caretAtEnd(e);
    type(e, "edward");
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD"]);
    expect(press(e, "Enter")).toBe(true);
    expect(kinds(e)).toEqual(["character", "dialogue", "character", "dialogue"]);
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D)", ""]);
  });

  it("adds (CONT'D) when a written cue line is left", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      line("character"),
    ]);
    caretAtEnd(e);
    type(e, "edward");
    caretAt(e, e.state.doc.child(0).nodeSize + 1);
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D)"]);
  });

  it("does not add (CONT'D) for the first speaker or a different character", () => {
    const first = makeEditor(line("character"));
    caretAt(first, 1);
    type(first, "edward");
    press(first, "Enter");
    expect(texts(first)).toEqual(["EDWARD", ""]);
    first.destroy();
    editor = null;
    element?.remove();
    element = null;
    const other = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      line("character"),
    ]);
    caretAtEnd(other);
    type(other, "maya");
    press(other, "Enter");
    expect(texts(other)).toEqual(["EDWARD", "Hello.", "MAYA", ""]);
  });

  it("matches the previous speaker through a linked character page", () => {
    const e = makeEditor([
      linkedCue("ED", "Edward"),
      line("dialogue", "Hello."),
      line("character"),
    ]);
    caretAtEnd(e);
    type(e, "edward");
    press(e, "Enter");
    expect(texts(e)).toEqual(["ED", "Hello.", "EDWARD (CONT'D)", ""]);
  });

  it("does not add (CONT'D) twice or after the user already typed it", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      line("character", "EDWARD (CONT'D)"),
    ]);
    caretAtEnd(e);
    press(e, "Enter");
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D)", ""]);
  });

  it("adds (CONT'D) right after another extension with no space", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      line("character", "EDWARD (V.O.)"),
    ]);
    caretAtEnd(e);
    press(e, "Enter");
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (V.O.)(CONT'D)", ""]);
    expect(kinds(e)).toEqual(["character", "dialogue", "character", "dialogue"]);
  });

  it("does not add (CONT'D) when the setting is off", () => {
    const e = makeEditor(
      [line("character", "EDWARD"), line("dialogue", "Hello."), line("character")],
      [],
      { autoContd: () => false },
    );
    caretAtEnd(e);
    type(e, "edward");
    expect(press(e, "Enter")).toBe(true);
    expect(kinds(e)).toEqual(["character", "dialogue", "character", "dialogue"]);
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD", ""]);
    expect(e.state.doc.child(2).attrs.autoContd).toBe(false);
  });

  it("reads the Auto (CONT'D) setting when the cue is made", () => {
    let on = false;
    const e = makeEditor(
      [line("character", "EDWARD"), line("dialogue", "Hello."), line("character")],
      [],
      { autoContd: () => on },
    );
    caretAtEnd(e);
    type(e, "edward");
    on = true;
    expect(press(e, "Enter")).toBe(true);
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D)", ""]);
  });

  it("keeps an automatic (CONT'D) when the cue name changes with the setting off", () => {
    const e = makeEditor(
      [line("character", "EDWARD"), line("dialogue", "Hello."), autoCue("EDWARD (CONT'D)")],
      [],
      { autoContd: () => false },
    );
    const start = e.state.doc.child(0).nodeSize + e.state.doc.child(1).nodeSize + 1;
    e.view.dispatch(e.state.tr.insertText("MAYA", start, start + 6));
    caretAtEnd(e);
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "MAYA (CONT'D)"]);
    expect(e.state.doc.child(2).attrs.autoContd).toBe(true);
  });

  it("keeps an existing (CONT'D) when the cue changes kind with the setting off", () => {
    const e = makeEditor(
      [line("character", "EDWARD"), line("dialogue", "Hello."), autoCue("EDWARD (CONT'D)")],
      [],
      { autoContd: () => false },
    );
    caretAtEnd(e);
    expect(setScreenplayKind(e, "action")).toBe(true);
    expect(kinds(e)).toEqual(["character", "dialogue", "action"]);
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D)"]);
  });

  it("keeps an existing (CONT'D) when Enter splits the cue with the setting off", () => {
    const e = makeEditor(
      [line("character", "EDWARD"), line("dialogue", "Hello."), autoCue("EDWARD (CONT'D)")],
      [],
      { autoContd: () => false },
    );
    caretAtEnd(e);
    expect(press(e, "Enter")).toBe(true);
    expect(kinds(e)).toEqual(["character", "dialogue", "character", "dialogue"]);
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D)", ""]);
  });

  it("leaves an automatic (CONT'D) editable after the setting is turned off", () => {
    let on = true;
    const e = makeEditor(
      [line("character", "EDWARD"), line("dialogue", "Hello."), line("character")],
      [],
      { autoContd: () => on },
    );
    caretAtEnd(e);
    type(e, "edward");
    expect(press(e, "Enter")).toBe(true);
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D)", ""]);
    on = false;
    const saved = e.getJSON();
    caretAt(e, 17 + 10);
    expect(e.state.selection.from).toBe(17 + 10);
    expect(e.getJSON()).toEqual(saved);
    expect(press(e, "ArrowRight")).toBe(false);
  });

  it("removes the auto (CONT'D) when the cue is erased with the setting off", () => {
    const e = makeEditor(
      [line("character", "EDWARD"), line("dialogue", "Hello."), autoCue("EDWARD (CONT'D)")],
      [],
      { autoContd: () => false },
    );
    const start = e.state.doc.child(0).nodeSize + e.state.doc.child(1).nodeSize + 1;
    const size = e.state.doc.child(2).content.size;
    e.view.dispatch(e.state.tr.delete(start, start + size));
    caretAt(e, e.state.doc.child(0).nodeSize + 1);
    expect(texts(e)).toEqual(["EDWARD", "Hello.", ""]);
    expect(e.state.doc.child(2).attrs.autoContd).toBe(false);
  });

  it("keeps a hand-typed (CONT'D) editable when the setting is off", () => {
    const e = makeEditor(line("character", "EDWARD (CONT'D)"), [], { autoContd: () => false });
    caretAt(e, 11);
    expect(e.state.selection.from).toBe(11);
    caretAtEnd(e);
    expect(e.state.selection.from).toBe(16);
    expect(e.state.doc.child(0).attrs.autoContd).toBe(false);
  });

  it("removes the auto (CONT'D) when the cue changes to a different character", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      autoCue("EDWARD (CONT'D)"),
    ]);
    const start = e.state.doc.child(0).nodeSize + e.state.doc.child(1).nodeSize + 1;
    const size = e.state.doc.child(2).content.size;
    e.view.dispatch(e.state.tr.insertText("MAYA", start, start + size));
    caretAtEnd(e);
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "MAYA"]);
    expect(e.state.doc.child(2).attrs.autoContd).toBe(false);
  });

  it("removes the auto (CONT'D) when the cue is erased", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      autoCue("EDWARD (CONT'D)"),
    ]);
    const start = e.state.doc.child(0).nodeSize + e.state.doc.child(1).nodeSize + 1;
    const size = e.state.doc.child(2).content.size;
    e.view.dispatch(e.state.tr.delete(start, start + size));
    caretAt(e, e.state.doc.child(0).nodeSize + 1);
    expect(texts(e)).toEqual(["EDWARD", "Hello.", ""]);
    expect(e.state.doc.child(2).attrs.autoContd).toBe(false);
  });

  it("undoes adding (CONT'D) and starting dialogue in one step", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      line("character"),
    ]);
    caretAtEnd(e);
    type(e, "edward");
    press(e, "Enter");
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D)", ""]);
    e.commands.undo();
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD"]);
    expect(e.state.doc.childCount).toBe(3);
  });

  it("clears empty parentheses with Backspace so erased parentheticals leave nothing", () => {
    const e = makeEditor(line("parenthetical", "()"));
    caretAt(e, 2);
    expect(press(e, "Backspace")).toBe(true);
    expect(kinds(e)).toEqual(["parenthetical"]);
    expect(texts(e)).toEqual([""]);
  });

  it("wraps pasted text in a parenthetical line", () => {
    const e = makeEditor(line("parenthetical"));
    caretAt(e, 1);
    const event = { clipboardData: { getData: () => "beat" } } as unknown as ClipboardEvent;
    e.view.someProp("handlePaste", (handle) => handle(e.view, event, Slice.empty));
    expect(texts(e)).toEqual(["(beat)"]);
  });

  it("uppercases typing in a scene heading, character cue or transition", () => {
    for (const kind of ["sceneHeading", "character", "transition"] as const) {
      const e = makeEditor(line(kind, "THE"));
      caretAtEnd(e);
      type(e, " h");
      expect(texts(e)).toEqual(["THE H"]);
      e.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
  });

  it("does not force case or keys during IME composition", () => {
    const e = makeEditor(line("character", "THE"));
    caretAtEnd(e);
    e.view.dom.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    e.view.dispatch(e.state.tr.insertText("h"));
    expect(texts(e)).toEqual(["THEh"]);
    expect(pressScreenplay(e, "Tab")).toBe(false);
    expect(pressScreenplay(e, "Enter")).toBe(false);
    expect(kinds(e)).toEqual(["character"]);
    e.view.dom.dispatchEvent(new Event("compositionend", { bubbles: true }));
    expect(pressScreenplay(e, "Enter", { isComposing: true })).toBe(false);
    expect(kinds(e)).toEqual(["character"]);
  });

  it("pastes plain text into the current line", () => {
    const e = makeEditor(line("action", "A "));
    caretAtEnd(e);
    const event = {
      clipboardData: { getData: () => "line one\nline two" },
    } as unknown as ClipboardEvent;
    const handled = e.view.someProp("handlePaste", (handle) => handle(e.view, event, Slice.empty));
    expect(handled).toBe(true);
    expect(kinds(e)).toEqual(["action"]);
    expect(e.getJSON().content?.[0]?.content).toEqual([
      { type: "text", text: "A line one" },
      { type: "hardBreak" },
      { type: "text", text: "line two" },
    ]);
  });

  it("uppercases pasted text in a character cue", () => {
    const e = makeEditor(line("character", ""));
    caretAt(e, 1);
    const event = { clipboardData: { getData: () => "john doe" } } as unknown as ClipboardEvent;
    e.view.someProp("handlePaste", (handle) => handle(e.view, event, Slice.empty));
    expect(kinds(e)).toEqual(["character"]);
    expect(texts(e)).toEqual(["JOHN DOE"]);
  });

  it("pastes a multi-element Fountain script into an empty scene as one undo step", () => {
    const e = makeEditor(line("action"));
    caretAt(e, 1);
    const script = [
      "INT. THE GATE - NIGHT",
      "Aria waits by the gate.",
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
    expect(paste(e, script)).toBe(true);
    expect(kinds(e)).toEqual([
      "sceneHeading",
      "action",
      "character",
      "parenthetical",
      "dialogue",
      "transition",
      "sceneHeading",
      "action",
    ]);
    expect(texts(e)).toEqual([
      "INT. THE GATE - NIGHT",
      "Aria waits by the gate.",
      "ARIA",
      "(quietly)",
      "We leave at dawn.",
      "CUT TO:",
      "EXT. THE ROAD - DAY",
      "The riders leave.",
    ]);
    expect(e.state.selection.from).toBe(e.state.doc.content.size - 1);
    e.commands.undo();
    expect(kinds(e)).toEqual(["action"]);
    expect(texts(e)).toEqual([""]);
  });

  it("pastes Fountain lines after the careted line mid-scene", () => {
    const e = makeEditor([
      line("action", "First."),
      line("action", "Second."),
      line("action", "Third."),
    ]);
    caretAt(e, e.state.doc.child(0).nodeSize + 1 + "Second.".length);
    const script = "INT. THE GATE - NIGHT\nAria waits.\n\nARIA\nHello.\n\nCUT TO:";
    expect(paste(e, script)).toBe(true);
    expect(kinds(e)).toEqual([
      "action",
      "action",
      "sceneHeading",
      "action",
      "character",
      "dialogue",
      "transition",
      "action",
    ]);
    expect(texts(e)).toEqual([
      "First.",
      "Second.",
      "INT. THE GATE - NIGHT",
      "Aria waits.",
      "ARIA",
      "Hello.",
      "CUT TO:",
      "Third.",
    ]);
    e.commands.undo();
    expect(texts(e)).toEqual(["First.", "Second.", "Third."]);
  });

  it("replaces selected text with Fountain lines and keeps the split text", () => {
    const e = makeEditor(line("action", "Before after"));
    e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, 3, 11)));
    expect(paste(e, "INT. THE GATE - NIGHT\nAria waits.\n\nCUT TO:")).toBe(true);
    expect(kinds(e)).toEqual(["action", "sceneHeading", "action", "transition", "action"]);
    expect(texts(e)).toEqual(["Be", "INT. THE GATE - NIGHT", "Aria waits.", "CUT TO:", "er"]);
  });

  it("keeps forced Fountain markers and escapes when pasting", () => {
    const e = makeEditor(line("action"));
    caretAt(e, 1);
    const script = [
      ".THE GATE",
      "Aria waits.",
      "",
      "!INT. ROOM - DAY",
      "He said \\*not\\* now.",
      "",
      "@Aria",
      "(quietly)",
      "Hello.",
      "",
      ">cut to:",
    ].join("\n");
    expect(paste(e, script)).toBe(true);
    expect(kinds(e)).toEqual([
      "sceneHeading",
      "action",
      "action",
      "action",
      "character",
      "parenthetical",
      "dialogue",
      "transition",
    ]);
    expect(texts(e)).toEqual([
      "THE GATE",
      "Aria waits.",
      "INT. ROOM - DAY",
      "He said *not* now.",
      "Aria",
      "(quietly)",
      "Hello.",
      "cut to:",
    ]);
  });

  it("keeps a short single Fountain-looking line as plain text", () => {
    for (const raw of ["INT. THE GATE - NIGHT", "CUT TO:", ".THE GATE"]) {
      const e = makeEditor(line("action"));
      caretAt(e, 1);
      expect(paste(e, raw)).toBe(true);
      expect(kinds(e), raw).toEqual(["action"]);
      expect(texts(e), raw).toEqual([raw]);
      e.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
  });

  it("keeps multi-line plain text with blank lines as plain text", () => {
    const e = makeEditor(line("action"));
    caretAt(e, 1);
    const raw = "The room was quiet.\n\nShe waited by the door.";
    expect(paste(e, raw)).toBe(true);
    expect(kinds(e)).toEqual(["action"]);
    expect(e.state.doc.child(0).content.childCount).toBe(4);
    expect(texts(e)).toEqual(["The room was quiet.She waited by the door."]);
  });

  it("keeps Fountain text as plain paragraphs in a prose editor", () => {
    element = document.createElement("div");
    document.body.append(element);
    editor = new Editor({
      element,
      extensions: [...documentExtensions()],
      content: { type: "doc", content: [{ type: "paragraph" }] },
    });
    const e = editor;
    const script = "INT. THE GATE - NIGHT\nAria waits.\n\nARIA\nHello.";
    e.view.pasteText(script, {} as ClipboardEvent);
    const types: string[] = [];
    e.state.doc.forEach((node) => types.push(node.type.name));
    expect(types).not.toContain("screenplayLine");
    expect(types.every((name) => name === "paragraph")).toBe(true);
    expect(e.state.doc.textContent).toContain("INT. THE GATE - NIGHT");
    expect(e.state.doc.textContent).toContain("Hello.");
  });

  it("changes the current line kind from the line type menu in one undo step", () => {
    const e = makeEditor(line("action", "Maya"));
    caretAtEnd(e);
    expect(screenplayKindAt(e.state)).toBe("action");
    expect(setScreenplayKind(e, "character")).toBe(true);
    expect(kinds(e)).toEqual(["character"]);
    expect(texts(e)).toEqual(["MAYA"]);
    expect(screenplayKindAt(e.state)).toBe("character");
    e.commands.undo();
    expect(kinds(e)).toEqual(["action"]);
    expect(texts(e)).toEqual(["Maya"]);
  });

  it("changes every line in the selection from the line type menu", () => {
    element = document.createElement("div");
    document.body.append(element);
    editor = new Editor({
      element,
      extensions: [...documentExtensions(), screenplayMode()],
      content: { type: "doc", content: [line("action", "one"), line("dialogue", "two")] },
    });
    const e = editor;
    const from = 1;
    const to = e.state.doc.content.size - 1;
    e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, from, to)));
    expect(setScreenplayKind(e, "character")).toBe(true);
    expect(kinds(e)).toEqual(["character", "character"]);
    expect(texts(e)).toEqual(["ONE", "TWO"]);
    e.commands.undo();
    expect(kinds(e)).toEqual(["action", "dialogue"]);
    expect(texts(e)).toEqual(["one", "two"]);
  });

  it("converts a selected scene heading to action without changing its text", () => {
    const e = makeEditor(line("sceneHeading", "INT. ROOM"));
    caretAt(e, 1);
    expect(setScreenplayKind(e, "action")).toBe(true);
    expect(kinds(e)).toEqual(["action"]);
    expect(texts(e)).toEqual(["INT. ROOM"]);
  });

  it("turns paragraphs into Action lines when a script opens", async () => {
    element = document.createElement("div");
    document.body.append(element);
    editor = new Editor({
      element,
      extensions: [...documentExtensions(), screenplayMode()],
      content: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "The room is dark." }] }],
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(kinds(editor)).toEqual(["action"]);
    expect(texts(editor)).toEqual(["The room is dark."]);
  });
});

describe("screenplay caret units", () => {
  it("snaps a caret before ( or after ) inside parenthetical parentheses", () => {
    const e = makeEditor(line("parenthetical", "(beat)"));
    caretAt(e, 1);
    expect(e.state.selection.from).toBe(2);
    caretAtEnd(e);
    expect(e.state.selection.from).toBe(6);
  });

  it("steps over a parenthetical parenthesis with the arrow keys", () => {
    const e = makeEditor(line("parenthetical", "(beat)"));
    caretAt(e, 2);
    expect(press(e, "ArrowLeft")).toBe(true);
    expect(e.state.selection.from).toBe(1);
    caretAt(e, 6);
    expect(press(e, "ArrowRight")).toBe(true);
    expect(e.state.selection.from).toBe(7);
  });

  it("keeps a selection that spans the parentheses", () => {
    const e = makeEditor(line("parenthetical", "(beat)"));
    e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, 1, 7)));
    expect(e.state.selection.from).toBe(1);
    expect(e.state.selection.to).toBe(7);
    expect(e.state.doc.textContent).toBe("(beat)");
  });

  it("replaces a selection that spans the parentheses cleanly", () => {
    const e = makeEditor(line("parenthetical", "(beat)"));
    e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, 1, 7)));
    expect(typeChar(e, "x")).toBe(true);
    expect(texts(e)).toEqual(["(x)"]);
  });

  it("still wraps typed parenthetical text with the caret inside", () => {
    const e = makeEditor(line("parenthetical"));
    caretAt(e, 1);
    type(e, "beat");
    expect(texts(e)).toEqual(["(beat)"]);
    expect(e.state.selection.from).toBe(6);
    expect(typeChar(e, "!")).toBe(true);
    expect(texts(e)).toEqual(["(beat!)"]);
  });

  it("lets Backspace remove the opening parenthesis and wraps it back", () => {
    const e = makeEditor(line("parenthetical", "(beat)"));
    caretAt(e, 2);
    expect(press(e, "Backspace")).toBe(false);
    e.view.dispatch(e.state.tr.delete(1, 2));
    expect(texts(e)).toEqual(["(beat)"]);
    expect(e.state.selection.from).toBe(2);
  });

  it("snaps a caret away from the automatic (CONT'D) suffix", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      autoCue("EDWARD (CONT'D)"),
    ]);
    caretAt(e, 17 + 10);
    expect(e.state.selection.from).toBe(17 + 6);
    caretAtEnd(e);
    expect(e.state.selection.from).toBe(17 + 15);
  });

  it("steps over the automatic (CONT'D) suffix with the arrow keys", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      autoCue("EDWARD (CONT'D)"),
    ]);
    caretAt(e, 17 + 6);
    expect(press(e, "ArrowRight")).toBe(true);
    expect(e.state.selection.from).toBe(17 + 15);
    expect(press(e, "ArrowLeft")).toBe(true);
    expect(e.state.selection.from).toBe(17 + 6);
  });

  it("steps over the automatic suffix after another extension", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      autoCue("EDWARD (V.O.)(CONT'D)"),
    ]);
    caretAt(e, 17 + 17);
    expect(e.state.selection.from).toBe(17 + 13);
    expect(press(e, "ArrowRight")).toBe(true);
    expect(e.state.selection.from).toBe(17 + 21);
    expect(press(e, "ArrowLeft")).toBe(true);
    expect(e.state.selection.from).toBe(17 + 13);
  });

  it("keeps ( typed after an automatic (CONT'D) at the end with the caret", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      autoCue("EDWARD (CONT'D)"),
    ]);
    caretAtEnd(e);
    type(e, "(V.O.)");
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D)(V.O.)"]);
    expect(e.state.selection.from).toBe(17 + "EDWARD (CONT'D)(V.O.)".length);
    expect(e.state.doc.child(2).attrs.autoContd).toBe(true);
  });

  it("keeps only the separator space before an automatic (CONT'D) protected", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      autoCue("EDWARD (CONT'D)"),
    ]);
    caretAt(e, 17 + 6);
    type(e, "  ");
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD   (CONT'D)"]);
    const end = e.state.selection.from;
    expect(press(e, "Backspace")).toBe(false);
    e.view.dispatch(e.state.tr.delete(end - 1, end));
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD  (CONT'D)"]);
    const one = e.state.selection.from;
    expect(press(e, "Backspace")).toBe(false);
    e.view.dispatch(e.state.tr.delete(one - 1, one));
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D)"]);
    caretAt(e, 17 + 6);
    expect(press(e, "Delete")).toBe(true);
    type(e, " ");
    caretAt(e, 17 + 6);
    expect(press(e, "Delete")).toBe(false);
  });

  it("adds a parenthetical at the name and attaches the automatic (CONT'D) to it", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      autoCue("EDWARD (CONT'D)"),
    ]);
    caretAt(e, 17 + 6);
    type(e, "(V.O.)");
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (V.O.)(CONT'D)"]);
    expect(e.state.selection.from).toBe(17 + "EDWARD (V.O.)".length);
    expect(e.state.doc.child(2).attrs.autoContd).toBe(true);
  });

  it("keeps spaces typed after an automatic (CONT'D) and lets them be deleted", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      autoCue("EDWARD (CONT'D)"),
    ]);
    caretAtEnd(e);
    type(e, "  ");
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D)  "]);
    const end = e.state.selection.from;
    expect(press(e, "Backspace")).toBe(false);
    e.view.dispatch(e.state.tr.delete(end - 1, end));
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D) "]);
    const one = e.state.selection.from;
    expect(press(e, "Backspace")).toBe(false);
    e.view.dispatch(e.state.tr.delete(one - 1, one));
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D)"]);
    expect(press(e, "Backspace")).toBe(true);
    caretAt(e, 17 + 15);
    type(e, " ");
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D) "]);
    caretAt(e, 17 + 15);
    expect(press(e, "Delete")).toBe(false);
  });

  it("turns typing after the automatic suffix into an edit of the name", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      autoCue("EDWARD (CONT'D)"),
    ]);
    caretAt(e, 17 + 15);
    type(e, "x");
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARDX"]);
    expect(e.state.doc.child(2).attrs.autoContd).toBe(false);
  });

  it("removes the automatic (CONT'D) suffix when the name is edited", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      autoCue("EDWARD (CONT'D)"),
    ]);
    caretAt(e, 17 + 6);
    e.view.dispatch(e.state.tr.delete(17 + 5, 17 + 6));
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWAR"]);
    expect(e.state.doc.child(2).attrs.autoContd).toBe(false);
  });

  it("does not delete the automatic (CONT'D) suffix one character at a time", () => {
    const e = makeEditor([
      line("character", "EDWARD"),
      line("dialogue", "Hello."),
      autoCue("EDWARD (CONT'D)"),
    ]);
    caretAt(e, 17 + 15);
    expect(press(e, "Backspace")).toBe(true);
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D)"]);
    caretAt(e, 17 + 6);
    expect(press(e, "Delete")).toBe(true);
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D)"]);
  });

  it("keeps a hand-typed (CONT'D) as normal editable text", () => {
    const e = makeEditor(line("character", "EDWARD (CONT'D)"));
    caretAt(e, 11);
    expect(e.state.selection.from).toBe(11);
    caretAtEnd(e);
    expect(e.state.selection.from).toBe(16);
  });

  it("keeps an existing (CONT'D) editable and unguarded when the setting is off", () => {
    const e = makeEditor(
      [line("character", "EDWARD"), line("dialogue", "Hello."), autoCue("EDWARD (CONT'D)")],
      [],
      { autoContd: () => false },
    );
    for (const offset of [6, 7, 10, 14, 15]) {
      caretAt(e, 17 + offset);
      expect(e.state.selection.from).toBe(17 + offset);
    }
    caretAt(e, 17 + 6);
    expect(press(e, "ArrowRight")).toBe(false);
    expect(press(e, "Delete")).toBe(false);
    caretAt(e, 17 + 15);
    expect(press(e, "ArrowLeft")).toBe(false);
    expect(press(e, "Backspace")).toBe(false);
    expect(texts(e)).toEqual(["EDWARD", "Hello.", "EDWARD (CONT'D)"]);
    expect(typeChar(e, "s")).toBe(true);
    expect(texts(e)[2]).toBe("EDWARD (CONT'D)S");
  });

  it("selects and changes (CONT'D) text like normal text when the setting is off", () => {
    const e = makeEditor(
      [line("character", "EDWARD"), line("dialogue", "Hello."), autoCue("EDWARD (CONT'D)")],
      [],
      { autoContd: () => false },
    );
    caretAt(e, 17 + 10);
    expect(typeChar(e, "x")).toBe(true);
    expect(texts(e)[2]).toBe("EDWARD (COXNT'D)");
    e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, 17 + 7, 17 + 10)));
    expect(e.state.selection.from).toBe(17 + 7);
    expect(e.state.selection.to).toBe(17 + 10);
    expect(typeChar(e, "z")).toBe(true);
    expect(texts(e)[2]).toBe("EDWARD ZXNT'D)");
    e.view.dispatch(e.state.tr.delete(17 + 8, 17 + 9));
    expect(texts(e)[2]).toBe("EDWARD ZNT'D)");
  });
});

describe("screenplay auto capitalization", () => {
  const on = { capitalizeSentences: () => true };

  it("capitalizes the start of Dialogue and Action lines", () => {
    const dialogue = makeEditor(line("dialogue"), [], on);
    caretAt(dialogue, 1);
    type(dialogue, "hello there");
    expect(texts(dialogue)).toEqual(["Hello there"]);

    const action = makeEditor(line("action"), [], on);
    caretAt(action, 1);
    type(action, "the door opens");
    expect(texts(action)).toEqual(["The door opens"]);
  });

  it("capitalizes after a period, exclamation mark or question mark and a space", () => {
    const e = makeEditor(line("action"), [], on);
    caretAt(e, 1);
    type(e, "hello. world! again? yes");
    expect(texts(e)).toEqual(["Hello. World! Again? Yes"]);
    expect(typeChar(e, ",")).toBe(false);
    expect(texts(e)).toEqual(["Hello. World! Again? Yes"]);
  });

  it("capitalizes the start of a new typed line", () => {
    const e = makeEditor([line("action", "Hello."), line("action")], [], on);
    caretAt(e, 9);
    type(e, "next line");
    expect(texts(e)).toEqual(["Hello.", "Next line"]);
  });

  it("leaves existing text and letters inside a word alone", () => {
    const existing = makeEditor(line("action", "hello world"), [], on);
    caretAt(existing, 3);
    type(existing, "x");
    expect(texts(existing)).toEqual(["hexllo world"]);
    expect(existing.state.selection.from).toBe(4);

    const sentence = makeEditor(line("action", "hello"), [], on);
    caretAtEnd(sentence);
    type(sentence, " world. next");
    expect(texts(sentence)).toEqual(["hello world. Next"]);
  });

  it("does not capitalize inside parentheticals", () => {
    const e = makeEditor(line("parenthetical", "()"), [], on);
    caretAt(e, 2);
    type(e, "quietly. then");
    expect(texts(e)).toEqual(["(quietly. then)"]);
  });

  it("does not capitalize when the setting is off", () => {
    const e = makeEditor(line("dialogue"), [], { capitalizeSentences: () => false });
    caretAt(e, 1);
    type(e, "hello. world! again?");
    expect(texts(e)).toEqual(["hello. world! again?"]);
  });

  it("keeps the capitalization and typing as one undo step with the caret after the letter", () => {
    const e = makeEditor(line("action"), [], on);
    caretAt(e, 1);
    expect(typeChar(e, "h")).toBe(true);
    expect(texts(e)).toEqual(["H"]);
    expect(e.state.selection.from).toBe(2);
    e.commands.undo();
    expect(texts(e)).toEqual([""]);
  });
});

describe("screenplay character cue helpers", () => {
  it("adds a space before ( typed directly after a character name", () => {
    const e = makeEditor(line("character", "EDWARD"));
    caretAtEnd(e);
    expect(typeChar(e, "(")).toBe(true);
    expect(texts(e)).toEqual(["EDWARD ("]);
    expect(e.state.selection.from).toBe(1 + "EDWARD (".length);
  });

  it("does not add a space before a second ( after a closing )", () => {
    const e = makeEditor(line("character", "EDWARD (V.O.)"));
    caretAtEnd(e);
    type(e, "(CONT'D)");
    expect(texts(e)).toEqual(["EDWARD (V.O.)(CONT'D)"]);
  });

  it("turns an empty cue into a parenthetical and does not add a space after an existing space", () => {
    const empty = makeEditor(line("character"));
    caretAt(empty, 1);
    type(empty, "(");
    expect(kinds(empty)).toEqual(["parenthetical"]);
    expect(texts(empty)).toEqual(["()"]);
    expect(empty.state.selection.from).toBe(2);

    const spaced = makeEditor(line("character", "EDWARD "));
    caretAtEnd(spaced);
    type(spaced, "(");
    expect(texts(spaced)).toEqual(["EDWARD ("]);
  });

  it("suggests common parentheticals after typing ( and completes the closing parenthesis", () => {
    const e = makeEditor(line("character", "MAYA"));
    e.view.dom.focus();
    caretAtEnd(e);
    type(e, "(");
    expect(texts(e)).toEqual(["MAYA ("]);
    const popup = () => document.querySelector(".screenplay-character-suggest:not([hidden])");
    const options = () =>
      Array.from(popup()?.querySelectorAll(".link-suggest-item") ?? []).map((el) => el.textContent);
    expect(options()).toContain("(V.O.)");
    expect(options()).toContain("(CONT'D)");
    expect(options()).toContain("(FILTERED)");
    expect(options()[0]).toBe("(V.O.)");
    expect(press(e, "Tab")).toBe(true);
    expect(texts(e)).toEqual(["MAYA (V.O.)"]);
    expect(e.state.selection.from).toBe(1 + "MAYA (V.O.)".length);
    expect(popup()).toBeNull();
  });

  it("puts parentheticals already used in the script before the common ones", () => {
    const e = makeEditor([line("character", "MARCUS (WHISPERING)"), line("character", "MAYA")]);
    e.view.dom.focus();
    caretAtEnd(e);
    type(e, "(");
    const options = Array.from(
      document.querySelectorAll(".screenplay-character-suggest:not([hidden]) .link-suggest-item"),
    ).map((el) => el.textContent);
    expect(options[0]).toBe("(WHISPERING)");
    expect(options).toContain("(V.O.)");
    expect(press(e, "Tab")).toBe(true);
    expect(texts(e)).toEqual(["MARCUS (WHISPERING)", "MAYA (WHISPERING)"]);
  });
});

describe("screenplay key priority", () => {
  it("lets a higher priority handler take Tab and Enter first", () => {
    const claim = Extension.create({
      name: "claimKeys",
      priority: 1000,
      addProseMirrorPlugins() {
        return [
          new Plugin({
            key: new PluginKey("claimKeys"),
            props: {
              handleKeyDown: () => true,
            },
          }),
        ];
      },
    });
    const e = makeEditor(line("action", "hello"), [claim]);
    caretAtEnd(e);
    expect(press(e, "Tab")).toBe(true);
    expect(press(e, "Enter")).toBe(true);
    expect(kinds(e)).toEqual(["action"]);
    expect(texts(e)).toEqual(["hello"]);
  });

  it("autocompletes character cues from character pages and script names", () => {
    useTitles.setState({
      entries: [
        { id: "p1", title: "Maya", aliases: ["Mai"], pageType: "character" } as never,
        { id: "p2", title: "Maya's House", aliases: [], pageType: "place" } as never,
      ],
      byKey: new Map(),
      byId: new Map(),
    });
    element = document.createElement("div");
    document.body.append(element);
    editor = new Editor({
      element,
      extensions: [...documentExtensions(), screenplayMode()],
      content: { type: "doc", content: [line("character", "MARCUS"), line("character")] },
    });
    const e = editor;
    e.view.dom.focus();
    caretAt(e, e.state.doc.child(0).nodeSize + 1);
    type(e, "ma");
    const popup = document.querySelector(".screenplay-character-suggest:not([hidden])");
    expect(popup).not.toBeNull();
    expect(
      Array.from(popup!.querySelectorAll(".link-suggest-item")).map((el) => el.textContent),
    ).toEqual(["MARCUS", "MAYA"]);
    // Tab takes the suggestion first, then cycles once the name is complete.
    expect(press(e, "Tab")).toBe(true);
    expect(texts(e)).toEqual(["MARCUS", "MARCUS"]);
    expect(kinds(e)).toEqual(["character", "character"]);
    expect(document.querySelector(".screenplay-character-suggest:not([hidden])")).toBeNull();
    expect(press(e, "Tab")).toBe(true);
    expect(kinds(e)).toEqual(["character", "dialogue"]);
  });

  it("suggests scene heading prefixes, locations and times and keeps the heading uppercase", () => {
    element = document.createElement("div");
    document.body.append(element);
    editor = new Editor({
      element,
      extensions: [...documentExtensions(), screenplayMode()],
      content: {
        type: "doc",
        content: [
          line("sceneHeading", "INT. KITCHEN - NIGHT"),
          line("action", "A door opens."),
          line("sceneHeading"),
        ],
      },
    });
    const e = editor;
    e.view.dom.focus();
    caretAt(e, e.state.doc.content.size - 1);
    type(e, "in");
    const popup = () => document.querySelector(".screenplay-scene-heading-suggest:not([hidden])");
    const options = () =>
      Array.from(popup()?.querySelectorAll(".link-suggest-item") ?? []).map((el) => el.textContent);
    expect(options()).toEqual(["INT.", "INT./EXT."]);
    // Tab takes the first prefix and leaves a space for the location.
    expect(press(e, "Tab")).toBe(true);
    expect(texts(e)[2]).toBe("INT. ");
    expect(e.state.selection.from).toBe(
      e.state.doc.child(0).nodeSize + e.state.doc.child(1).nodeSize + 1 + 5,
    );
    type(e, "kit");
    expect(options()).toEqual(["KITCHEN"]);
    expect(press(e, "Tab")).toBe(true);
    expect(texts(e)[2]).toBe("INT. KITCHEN");
    expect(popup()).toBeNull();
    type(e, " - nig");
    expect(options()).toEqual(["NIGHT"]);
    expect(press(e, "Enter")).toBe(true);
    expect(texts(e)[2]).toBe("INT. KITCHEN - NIGHT");
    expect(popup()).toBeNull();
  });

  it("does not open scene heading suggestions on load or when the caret is placed in a heading", () => {
    element = document.createElement("div");
    document.body.append(element);
    editor = new Editor({
      element,
      extensions: [...documentExtensions(), screenplayMode()],
      content: {
        type: "doc",
        content: [line("sceneHeading", "INT. WILL'S BEDROOM - NIGHT (1973)"), line("sceneHeading")],
      },
    });
    const e = editor;
    const popup = () => document.querySelector(".screenplay-scene-heading-suggest:not([hidden])");
    e.view.dom.focus();
    expect(popup()).toBeNull();
    caretAt(e, 1);
    expect(popup()).toBeNull();
    caretAt(e, e.state.doc.child(0).nodeSize - 2);
    expect(popup()).toBeNull();
    caretAt(e, e.state.doc.content.size - 1);
    type(e, "in");
    expect(popup()).not.toBeNull();
    expect(
      Array.from(popup()!.querySelectorAll(".link-suggest-item")).map((el) => el.textContent),
    ).toEqual(["INT.", "INT./EXT."]);
  });

  it("keeps scene heading suggestions steady while typing after a complete location", () => {
    element = document.createElement("div");
    document.body.append(element);
    editor = new Editor({
      element,
      extensions: [...documentExtensions(), screenplayMode()],
      content: {
        type: "doc",
        content: [
          line("sceneHeading", "INT. HOME - DAY"),
          line("sceneHeading", "INT. HOME OFFICE - DAY"),
          line("sceneHeading"),
        ],
      },
    });
    const e = editor;
    e.view.dom.focus();
    const popup = () => document.querySelector(".screenplay-scene-heading-suggest:not([hidden])");
    const options = () =>
      Array.from(popup()?.querySelectorAll(".link-suggest-item") ?? []).map((el) => el.textContent);
    caretAt(e, e.state.doc.content.size - 1);
    type(e, "int. home");
    expect(options()).toEqual(["HOME OFFICE"]);
    e.view.dispatch(e.state.tr.setMeta("spellcheck", { refresh: true }));
    expect(options()).toEqual(["HOME OFFICE"]);
    type(e, " off");
    expect(options()).toEqual(["HOME OFFICE"]);
  });

  it("keeps scene heading suggestions working when a dash is typed close to the location", () => {
    const popup = () => document.querySelector(".screenplay-scene-heading-suggest:not([hidden])");
    const options = () =>
      Array.from(popup()?.querySelectorAll(".link-suggest-item") ?? []).map((el) => el.textContent);
    for (const dash of ["-", "–", "—"]) {
      const current = makeEditor([line("sceneHeading", "INT. HOME - DAY"), line("sceneHeading")]);
      current.view.dom.focus();
      const second = current.state.doc.child(0).nodeSize + 1;
      caretAt(current, second);
      type(current, `int. home${dash}`);
      expect(texts(current)[1], dash).toBe(`INT. HOME${dash}`);
      expect(options(), dash).toContain("DAY");
      type(current, "nig");
      expect(texts(current)[1], dash).toBe(`INT. HOME ${dash} NIG`);
      expect(options(), dash).toEqual(["NIGHT"]);
      expect(press(current, "Enter"), dash).toBe(true);
      expect(texts(current)[1], dash).toBe(`INT. HOME ${dash} NIGHT`);
      current.destroy();
      editor = null;
      element?.remove();
      element = null;
    }
  });

  it("keeps scene heading suggestions steady while typing spaces after a location", () => {
    element = document.createElement("div");
    document.body.append(element);
    editor = new Editor({
      element,
      extensions: [...documentExtensions(), screenplayMode()],
      content: {
        type: "doc",
        content: [
          line("sceneHeading", "INT. HOME OFFICE - DAY"),
          line("sceneHeading", "INT. HOME - DAY"),
        ],
      },
    });
    const e = editor;
    e.view.dom.focus();
    const popup = () => document.querySelector(".screenplay-scene-heading-suggest:not([hidden])");
    const options = () =>
      Array.from(popup()?.querySelectorAll(".link-suggest-item") ?? []).map((el) => el.textContent);
    const second = e.state.doc.child(0).nodeSize + 1;
    caretAt(e, second + "INT. HOME".length);
    type(e, " ");
    expect(options()).toEqual(["HOME OFFICE"]);
    type(e, "O");
    expect(options()).toEqual(["HOME OFFICE"]);
  });

  it("moves scene heading suggestions with arrows and closes them with Escape", () => {
    const e = makeEditor(line("sceneHeading"));
    e.view.dom.focus();
    caretAt(e, 1);
    type(e, "i");
    const popup = () => document.querySelector(".screenplay-scene-heading-suggest:not([hidden])");
    const options = () =>
      Array.from(popup()?.querySelectorAll(".link-suggest-item") ?? []).map((el) => el.textContent);
    expect(options()).toEqual(["INT.", "INT./EXT.", "I/E."]);
    expect(press(e, "ArrowDown")).toBe(true);
    expect(popup()?.querySelector(".is-selected")?.textContent).toBe("INT./EXT.");
    expect(press(e, "ArrowUp")).toBe(true);
    expect(popup()?.querySelector(".is-selected")?.textContent).toBe("INT.");
    expect(press(e, "Escape")).toBe(true);
    expect(popup()).toBeNull();
    // After Escape, Tab goes back to cycling the line kind.
    expect(press(e, "Tab")).toBe(true);
    expect(kinds(e)).toEqual(["action"]);
  });

  it("shows no scene heading list when nothing matches", () => {
    const e = makeEditor(line("sceneHeading"));
    e.view.dom.focus();
    caretAt(e, 1);
    type(e, "zz");
    expect(document.querySelector(".screenplay-scene-heading-suggest:not([hidden])")).toBeNull();
  });

  it("marks the lines where the next estimated page starts", () => {
    const actions = Array.from({ length: 30 }, (_, index) =>
      line("action", `Action ${index + 1}.`),
    );
    const e = makeEditor(actions);
    const marks = element!.querySelectorAll(".screenplay-line.screenplay-page-break");
    expect(marks).toHaveLength(1);
    expect(marks[0]!.getAttribute("data-screenplay-page")).toBe("2");
    expect(marks[0]!.textContent).toBe("Action 30.");
    // The guide is a decoration, not saved text.
    expect(e.state.doc.child(29).textContent).toBe("Action 30.");
    expect(e.state.doc.child(29).attrs).toEqual({
      kind: "action",
      autoContd: false,
      autoParens: "",
      spaced: true,
    });
  });

  it("lets the open link list take Tab before the screenplay cycle", () => {
    useTitles.setState({
      entries: [{ id: "p1", title: "Aria Vale", aliases: [], pageType: "article" } as never],
      byKey: new Map(),
      byId: new Map(),
    });
    element = document.createElement("div");
    document.body.append(element);
    editor = new Editor({
      element,
      extensions: [...documentExtensions(), screenplayMode(), linkAutocomplete],
      content: { type: "doc", content: [line("action", "[[Ar")] },
    });
    const e = editor;
    e.view.dom.focus();
    caretAtEnd(e);
    e.view.dispatch(e.state.tr.insertText("i"));
    expect(document.querySelector(".link-suggest:not([hidden])")).not.toBeNull();
    expect(press(e, "Tab")).toBe(true);
    expect(kinds(e)).toEqual(["action"]);
    expect(texts(e)).toEqual(["Aria Vale"]);
  });

  it("leaves Ctrl+Enter to the scene keys", () => {
    let ended = 0;
    const e = makeEditor(line("action", "hello"), [
      sceneKeys({
        onEndOfScene: () => {
          ended += 1;
        },
        onLeaveTop: () => {},
      }),
    ]);
    caretAtEnd(e);
    expect(press(e, "Enter", { ctrlKey: true })).toBe(true);
    expect(ended).toBe(1);
    expect(kinds(e)).toEqual(["action"]);
    expect(texts(e)).toEqual(["hello"]);
  });
});
