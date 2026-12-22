import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Editor } from "@tiptap/core";

const fake = vi.hoisted(() => ({
  projects: new Map<string, Map<string, string>>(),
  current: "a",
}));

vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));
vi.mock("../../lib/rpc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/rpc")>();
  return {
    ...actual,
    rpc: vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
      if (method === "grammar.check") {
        const texts = params.texts as string[];
        return texts.map((text) => {
          const lints = [];
          for (const phrase of ["very unique", "bad phrase"]) {
            let start = 0;
            for (;;) {
              const at = text.indexOf(phrase, start);
              if (at < 0) break;
              lints.push({
                from: at,
                to: at + phrase.length,
                rule: "Wordy",
                message: `Avoid “${phrase}”`,
                kind: "style",
                replacements: ["better"],
                insertions: [],
                remove: false,
              });
              if (phrase === "very unique") {
                lints.push({
                  from: at,
                  to: at + phrase.length,
                  rule: "Style",
                  message: "Another note on this phrase",
                  kind: "style",
                  replacements: ["best"],
                  insertions: [],
                  remove: false,
                });
              }
              start = at + phrase.length;
            }
          }
          const french = text.indexOf(".  ");
          if (french >= 0) {
            lints.push({
              from: french + 1,
              to: french + 3,
              rule: "NoFrenchSpaces",
              message: "French spaces are generally not recommended.",
              kind: "Formatting",
              replacements: [" "],
              insertions: [],
              remove: false,
            });
          }
          return lints;
        });
      }
      if (method === "project.getMeta") {
        return fake.projects.get(fake.current)?.get(params.key as string) ?? null;
      }
      if (method === "project.setMeta") {
        fake.projects.get(fake.current)?.set(params.key as string, params.value as string);
        return true;
      }
      return null;
    }),
  };
});

import { useProject } from "../../state/project";
import { useSettings } from "../../state/settings";
import { documentExtensions } from "../schema";
import { grammarClient } from "./client";
import { IGNORED_PHRASES_META_KEY, parseIgnoredPhrases, serializeIgnoredPhrases } from "./ignored";
import { grammarCheck } from "./plugin";

let editors: Editor[] = [];
let originalSettings: ReturnType<typeof useSettings.getState>["settings"];

beforeEach(async () => {
  originalSettings = useSettings.getState().settings;
  useSettings.setState({
    settings: {
      ...originalSettings,
      editor: { ...originalSettings.editor, grammarCheck: true, hemingwayMode: false },
    },
  });
  fake.projects.clear();
  fake.projects.set("a", new Map());
  fake.projects.set("b", new Map());
  fake.current = "a";
  useProject.setState({
    status: { open: true, name: "A", path: "/a", dirty: false },
  });
  await grammarClient.loadIgnoredPhrases();
});

afterEach(() => {
  for (const editor of editors) editor.destroy();
  editors = [];
  document.querySelectorAll(".menu-popup").forEach((menu) => menu.remove());
  useSettings.setState({ settings: originalSettings });
  useProject.setState({
    status: { open: false, name: "", path: null, dirty: false },
  });
});

function makeEditor(text: string): Editor {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [...documentExtensions(), grammarCheck],
    content: {
      type: "doc",
      content: [{ type: "paragraph", content: text ? [{ type: "text", text }] : [] }],
    },
  });
  editors.push(editor);
  return editor;
}

async function waitFor(check: () => void): Promise<void> {
  let failure: unknown;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      check();
      return;
    } catch (error) {
      failure = error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  throw failure;
}

function openMenuOn(element: Element): HTMLElement {
  element.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: 20,
      clientY: 20,
    }),
  );
  const menu = document.querySelector<HTMLElement>('[data-testid="grammar-menu"]');
  expect(menu).not.toBeNull();
  return menu!;
}

function menuButton(menu: HTMLElement, label: string): HTMLButtonElement {
  const button = [...menu.querySelectorAll("button")].find((item) => item.textContent === label);
  expect(button, label).toBeTruthy();
  return button as HTMLButtonElement;
}

describe("grammar suggestion wording", () => {
  it("names the French spaces fix instead of showing a bare space", async () => {
    const editor = makeEditor("Hello.  World.");
    await waitFor(() => {
      expect(editor.view.dom.querySelectorAll(".grammar-error")).toHaveLength(1);
    });
    const menu = openMenuOn(editor.view.dom.querySelector(".grammar-error")!);
    const fix = menuButton(menu, "Use one space");
    expect(menu.querySelectorAll(".grammar-suggestion")).toHaveLength(1);
    expect(fix.textContent).toBe("Use one space");

    fix.click();
    await waitFor(() => {
      expect(editor.getText()).toBe("Hello. World.");
    });
  });
});

describe("ignored grammar phrases", () => {
  it("ignores a phrase from the grammar menu and hides its suggestions", async () => {
    const editor = makeEditor("This is very unique and very unique.");
    await waitFor(() => {
      expect(editor.view.dom.querySelectorAll(".grammar-error")).toHaveLength(2);
    });
    editor.view.dom.scrollTop = 42;
    const selection = editor.state.selection.from;

    const menu = openMenuOn(editor.view.dom.querySelector(".grammar-error")!);
    menuButton(menu, "Ignore for this project").click();

    await waitFor(() => {
      expect(editor.view.dom.querySelectorAll(".grammar-error")).toHaveLength(0);
    });
    await waitFor(() => {
      expect(editor.view.dom.querySelectorAll(".grammar-ignored").length).toBeGreaterThan(0);
    });
    expect(fake.projects.get("a")!.get(IGNORED_PHRASES_META_KEY)).toBe(
      JSON.stringify(["very unique"]),
    );
    expect(editor.state.selection.from).toBe(selection);
    expect(editor.view.dom.scrollTop).toBe(42);
  });

  it("keeps the phrase ignored after the project data loads again", async () => {
    fake.projects.get("a")!.set(IGNORED_PHRASES_META_KEY, JSON.stringify(["very unique"]));
    useProject.setState({
      status: { open: false, name: "", path: null, dirty: false },
    });
    useProject.setState({
      status: { open: true, name: "A", path: "/a", dirty: false },
    });
    await waitFor(() => {
      expect(grammarClient.isPhraseIgnored("very unique")).toBe(true);
    });

    const editor = makeEditor("This is very unique here.");
    await waitFor(() => {
      expect(editor.view.dom.querySelectorAll(".grammar-error")).toHaveLength(0);
      expect(editor.view.dom.querySelectorAll(".grammar-ignored").length).toBeGreaterThan(0);
    });
  });

  it("still gets the suggestion in another project", async () => {
    await grammarClient.ignorePhraseForProject("very unique");
    expect(fake.projects.get("a")!.get(IGNORED_PHRASES_META_KEY)).toBe(
      JSON.stringify(["very unique"]),
    );

    fake.current = "b";
    useProject.setState({
      status: { open: false, name: "", path: null, dirty: false },
    });
    useProject.setState({
      status: { open: true, name: "B", path: "/b", dirty: false },
    });
    await waitFor(() => {
      expect(grammarClient.isPhraseIgnored("very unique")).toBe(false);
    });

    const editor = makeEditor("In another book this is very unique.");
    await waitFor(() => {
      expect(editor.view.dom.querySelectorAll(".grammar-error").length).toBeGreaterThan(0);
    });
    expect(fake.projects.get("b")!.get(IGNORED_PHRASES_META_KEY)).toBeUndefined();
  });

  it("round-trips the stored phrase list", async () => {
    await grammarClient.ignorePhraseForProject("bad phrase");
    await grammarClient.ignorePhraseForProject("very unique");
    useProject.setState({
      status: { open: false, name: "", path: null, dirty: false },
    });
    useProject.setState({
      status: { open: true, name: "A", path: "/a", dirty: false },
    });
    await waitFor(() => {
      expect(grammarClient.isPhraseIgnored("bad phrase")).toBe(true);
      expect(grammarClient.isPhraseIgnored("very unique")).toBe(true);
    });
    expect(
      parseIgnoredPhrases(fake.projects.get("a")!.get(IGNORED_PHRASES_META_KEY) ?? null),
    ).toEqual(["bad phrase", "very unique"]);
  });

  it("reads and writes the stored list safely", () => {
    expect(
      parseIgnoredPhrases(
        serializeIgnoredPhrases(["very unique", "bad phrase", "very unique", ""]),
      ),
    ).toEqual(["very unique", "bad phrase"]);
    expect(parseIgnoredPhrases("not json")).toEqual([]);
    expect(parseIgnoredPhrases('{"phrase":"very unique"}')).toEqual([]);
    expect(parseIgnoredPhrases('["very unique", 4, null, "very unique", ""]')).toEqual([
      "very unique",
    ]);
  });

  it("stops ignoring a phrase from its menu", async () => {
    fake.projects.get("a")!.set(IGNORED_PHRASES_META_KEY, JSON.stringify(["very unique"]));
    useProject.setState({
      status: { open: false, name: "", path: null, dirty: false },
    });
    useProject.setState({
      status: { open: true, name: "A", path: "/a", dirty: false },
    });
    await waitFor(() => {
      expect(grammarClient.isPhraseIgnored("very unique")).toBe(true);
    });

    const editor = makeEditor("This is very unique.");
    await waitFor(() => {
      expect(editor.view.dom.querySelectorAll(".grammar-ignored").length).toBeGreaterThan(0);
    });
    const menu = openMenuOn(editor.view.dom.querySelector(".grammar-ignored")!);
    menuButton(menu, "Stop ignoring for this project").click();

    await waitFor(() => {
      expect(editor.view.dom.querySelectorAll(".grammar-error").length).toBeGreaterThan(0);
    });
    expect(
      parseIgnoredPhrases(fake.projects.get("a")!.get(IGNORED_PHRASES_META_KEY) ?? null),
    ).toEqual([]);
  });

  it("clears ignored phrases from a grammar menu", async () => {
    fake.projects.get("a")!.set(IGNORED_PHRASES_META_KEY, JSON.stringify(["very unique"]));
    useProject.setState({
      status: { open: false, name: "", path: null, dirty: false },
    });
    useProject.setState({
      status: { open: true, name: "A", path: "/a", dirty: false },
    });
    await waitFor(() => {
      expect(grammarClient.isPhraseIgnored("very unique")).toBe(true);
    });

    const editor = makeEditor("This is very unique and bad phrase.");
    await waitFor(() => {
      expect(editor.view.dom.querySelectorAll(".grammar-error").length).toBeGreaterThan(0);
    });
    const menu = openMenuOn(editor.view.dom.querySelector(".grammar-error")!);
    menuButton(menu, "Clear ignored phrases for this project").click();

    await waitFor(() => {
      expect(grammarClient.hasIgnoredPhrases()).toBe(false);
      expect(editor.view.dom.querySelectorAll(".grammar-ignored")).toHaveLength(0);
    });
    expect(
      parseIgnoredPhrases(fake.projects.get("a")!.get(IGNORED_PHRASES_META_KEY) ?? null),
    ).toEqual([]);
  });
});
