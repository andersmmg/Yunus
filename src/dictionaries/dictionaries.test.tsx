import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../state/language", () => ({ useLocale: () => "en" }));

const eventListeners = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>());

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, callback: (event: { payload: unknown }) => void) => {
    eventListeners.set(name, callback);
    return () => eventListeners.delete(name);
  }),
}));

const rpc = vi.hoisted(() => ({
  list: vi.fn(),
  lookup: vi.fn(),
  importStarDict: vi.fn(),
  downloadWordNet: vi.fn(),
  remove: vi.fn(),
  setEnabled: vi.fn(),
  pickOpen: vi.fn(),
  openExternal: vi.fn(async () => true),
}));

vi.mock("../lib/api", () => ({
  dictionaries: {
    list: rpc.list,
    lookup: rpc.lookup,
    importStarDict: rpc.importStarDict,
    downloadWordNet: rpc.downloadWordNet,
    remove: rpc.remove,
    setEnabled: rpc.setEnabled,
  },
  files: { pickOpen: rpc.pickOpen },
  app: { openExternal: rpc.openExternal },
}));

import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";

import { openDictionaryLookup } from "./DictionaryLookupDialog";
import { currentPanelBackground, readableColor } from "./color";
import { DictionariesSettings } from "./DictionariesSettings";
import { registerDictionaries } from ".";
import { registerEditor, unregisterEditor } from "../editor/ai/registry";
import { documentExtensions } from "../editor/schema";
import { DialogHost } from "../shell/dialogs";
import { getCommand } from "../shell/commands";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WORDNET = {
  id: "open-english-wordnet",
  name: "Open English WordNet 2026",
  kind: "wordnet" as const,
  source: "Open English WordNet (en-word.net)",
  license: "CC BY 4.0 attribution text",
  description: "Definitions",
  website: "https://en-word.net/",
  author: "Open English WordNet Community",
  entryCount: 3,
  installedAt: "2026-12-22T00:00:00Z",
  enabled: true,
};

const PACK = {
  id: "stardict-test",
  name: "Test Pack",
  kind: "stardict" as const,
  source: "Test Author (https://example.test)",
  license: "Test license text",
  description: "A small pack",
  website: "https://example.test",
  author: "Test Author",
  entryCount: 2,
  installedAt: "2026-12-22T00:00:00Z",
  enabled: true,
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let editor: Editor | null = null;
let element: HTMLDivElement | null = null;

function mount(node: ReactNode = <DialogHost />) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<>{node}</>));
}

const flush = () => act(() => new Promise((done) => setTimeout(done, 0)));

function makeEditor(text = "Run home") {
  element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: documentExtensions(),
    content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] },
  });
  return editor;
}

beforeEach(() => {
  rpc.list.mockReset().mockResolvedValue([WORDNET, PACK]);
  rpc.lookup.mockReset();
  rpc.importStarDict.mockReset();
  rpc.downloadWordNet.mockReset();
  rpc.remove.mockReset();
  rpc.setEnabled.mockReset();
  rpc.pickOpen.mockReset();
  eventListeners.clear();
  registerDictionaries();
});

afterEach(() => {
  for (
    let i = 0;
    i < 10 && document.querySelector("[role='dialog'], [role='alertdialog']");
    i += 1
  ) {
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
  }
  if (editor) unregisterEditor(editor);
  editor?.destroy();
  editor = null;
  element?.remove();
  element = null;
  if (root) act(() => root!.unmount());
  root = null;
  host?.remove();
  host = null;
  vi.restoreAllMocks();
});

describe("dictionary lookup", () => {
  it("merges senses from every installed source and names each source", async () => {
    rpc.lookup.mockResolvedValue({
      word: "run",
      found: true,
      senses: [
        {
          dictionaryId: WORDNET.id,
          dictionaryName: WORDNET.name,
          partOfSpeech: "verb",
          definition: "move fast by using your legs",
          examples: ["she ran home"],
          synonyms: ["sprint", "jog"],
          antonyms: ["walk"],
        },
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          definition: "A score in cricket.",
          examples: [],
          synonyms: [],
          antonyms: [],
        },
      ],
    });
    mount();

    void act(() => void openDictionaryLookup("run"));
    await flush();

    expect(rpc.lookup).toHaveBeenCalledWith("run");
    const senses = [...document.querySelectorAll("[data-testid='dictionary-sense']")];
    expect(senses).toHaveLength(2);
    expect(senses[0]!.textContent).toContain("move fast by using your legs");
    expect(senses[0]!.textContent).toContain("Source: Open English WordNet 2026");
    expect(senses[0]!.textContent).toContain("sprint");
    expect(senses[0]!.textContent).toContain("walk");
    expect(senses[1]!.textContent).toContain("A score in cricket.");
    expect(senses[1]!.textContent).toContain("Source: Test Pack");
  });

  it("says clearly when a word is not found and lets the user search again", async () => {
    rpc.lookup.mockResolvedValueOnce({ word: "zzzz", found: false, senses: [] });
    rpc.lookup.mockResolvedValueOnce({
      word: "dog",
      found: true,
      senses: [
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          definition: "A domesticated animal.",
          examples: [],
          synonyms: [],
          antonyms: [],
        },
      ],
    });
    mount();

    void act(() => void openDictionaryLookup("zzzz"));
    await flush();
    expect(document.querySelector(".dictionary-empty")?.textContent).toBe(
      "No definitions found for “zzzz”.",
    );

    const input = document.querySelector<HTMLInputElement>(".dictionary-search-input")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, "dog");
    act(() => input.dispatchEvent(new Event("input", { bubbles: true })));
    act(() =>
      input
        .closest("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await flush();
    expect(rpc.lookup).toHaveBeenLastCalledWith("dog");
    expect(document.querySelector("[data-testid='dictionary-sense']")?.textContent).toContain(
      "A domesticated animal.",
    );
  });

  it("says when a dictionary is preparing and looks up again", async () => {
    rpc.lookup
      .mockResolvedValueOnce({
        word: "run",
        found: false,
        senses: [],
        preparing: ["Open English WordNet 2026"],
      })
      .mockResolvedValue({
        word: "run",
        found: true,
        senses: [
          {
            dictionaryId: PACK.id,
            dictionaryName: PACK.name,
            definition: "move fast",
            examples: [],
            synonyms: [],
            antonyms: [],
          },
        ],
        preparing: [],
      });
    mount();
    void act(() => void openDictionaryLookup("run"));
    await flush();
    expect(document.querySelector(".dictionary-results")?.textContent).toContain(
      "Preparing dictionaries…",
    );
    expect(document.querySelector(".dictionary-empty")).toBeNull();
    await act(() => new Promise((done) => setTimeout(done, 450)));
    await flush();
    expect(rpc.lookup).toHaveBeenCalledTimes(2);
    expect(document.querySelector("[data-testid='dictionary-sense']")?.textContent).toContain(
      "move fast",
    );
  });

  it("does not restart the preparing retry timer on every keystroke", async () => {
    rpc.lookup
      .mockResolvedValueOnce({
        word: "run",
        found: false,
        senses: [],
        preparing: ["Open English WordNet 2026"],
      })
      .mockResolvedValue({
        word: "ru",
        found: false,
        senses: [],
        preparing: [],
      });
    mount();
    void act(() => void openDictionaryLookup("run"));
    await flush();
    await act(() => new Promise((done) => setTimeout(done, 250)));
    const input = document.querySelector<HTMLInputElement>(".dictionary-search-input")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, "ru");
    act(() => input.dispatchEvent(new Event("input", { bubbles: true })));
    await act(() => new Promise((done) => setTimeout(done, 300)));
    await flush();
    expect(rpc.lookup).toHaveBeenCalledTimes(2);
    expect(rpc.lookup).toHaveBeenLastCalledWith("ru");
  });

  it("shows why a dictionary could not be prepared and stops retrying", async () => {
    rpc.lookup.mockResolvedValue({
      word: "run",
      found: false,
      senses: [],
      preparing: [],
      failed: [{ dictionary: "Broken Pack", reason: "The pack is damaged." }],
    });
    mount();
    void act(() => void openDictionaryLookup("run"));
    await flush();
    expect(document.querySelector("[role='alert']")?.textContent).toBe(
      "Could not prepare Broken Pack: The pack is damaged.",
    );
    expect(document.querySelector(".dictionary-status")).toBeNull();
    await act(() => new Promise((done) => setTimeout(done, 500)));
    await flush();
    expect(rpc.lookup).toHaveBeenCalledTimes(1);
  });

  it("shows the enabled count and toggles a dictionary from the lookup dropdown", async () => {
    rpc.setEnabled.mockImplementation(async (id: string, enabled: boolean) =>
      id === PACK.id ? { ...PACK, enabled } : { ...WORDNET, enabled },
    );
    rpc.lookup
      .mockResolvedValueOnce({
        word: "run",
        found: true,
        senses: [
          {
            dictionaryId: WORDNET.id,
            dictionaryName: WORDNET.name,
            definition: "move fast by using your legs",
            examples: [],
            synonyms: [],
            antonyms: [],
          },
          {
            dictionaryId: PACK.id,
            dictionaryName: PACK.name,
            definition: "A score in cricket.",
            examples: [],
            synonyms: [],
            antonyms: [],
          },
        ],
      })
      .mockResolvedValue({
        word: "run",
        found: true,
        senses: [
          {
            dictionaryId: WORDNET.id,
            dictionaryName: WORDNET.name,
            definition: "move fast by using your legs",
            examples: [],
            synonyms: [],
            antonyms: [],
          },
        ],
      });
    mount();
    void act(() => void openDictionaryLookup("run"));
    await flush();
    const control = document.querySelector<HTMLButtonElement>(".dictionary-scope-button")!;
    expect(control.textContent).toBe("2 of 2 enabled");
    expect(control.getAttribute("aria-expanded")).toBe("false");
    act(() => control.click());
    expect(control.getAttribute("aria-expanded")).toBe("true");
    const items = [...document.querySelectorAll<HTMLLabelElement>(".dictionary-scope-item")];
    expect(items.map((item) => item.textContent)).toEqual([WORDNET.name, PACK.name]);
    const packItem = items.find((item) => item.textContent?.includes(PACK.name))!;
    const packToggle = packItem.querySelector<HTMLInputElement>("input[type='checkbox']")!;
    expect(packToggle.checked).toBe(true);
    await act(async () => {
      packToggle.click();
      await Promise.resolve();
    });
    await flush();
    expect(rpc.setEnabled).toHaveBeenCalledWith(PACK.id, false);
    expect(control.textContent).toBe("1 of 2 enabled");
    expect(rpc.lookup).toHaveBeenCalledTimes(2);
    expect(rpc.lookup).toHaveBeenLastCalledWith("run");
    const senses = [...document.querySelectorAll("[data-testid='dictionary-sense']")];
    expect(senses).toHaveLength(1);
    expect(senses[0]!.textContent).toContain(WORDNET.name);
  });

  it("keeps the dropdown overlaid inside a short dialog without moving the search form", async () => {
    const longName = "A Very Long Dictionary Name That Should Truncate on One Line";
    rpc.list.mockResolvedValue([
      WORDNET,
      PACK,
      { ...PACK, id: "obscene", name: "Obscene language" },
      { ...WORDNET, id: "long", name: longName },
    ]);
    rpc.lookup.mockResolvedValue({ word: "faded", found: false, senses: [] });
    mount();
    void act(() => void openDictionaryLookup("faded"));
    await flush();
    expect(document.querySelector(".dictionary-empty")?.textContent).toBe(
      "No definitions found for “faded”.",
    );
    const dialog = document.querySelector<HTMLElement>(".dialog")!;
    const header = dialog.querySelector<HTMLElement>(".dictionary-lookup-head")!;
    const anchor = dialog.querySelector<HTMLElement>(".dictionary-scope")!;
    const form = dialog.querySelector<HTMLElement>(".dictionary-search")!;
    const control = dialog.querySelector<HTMLButtonElement>(".dictionary-scope-button")!;
    const rect = (values: { top: number; bottom: number; left: number; right: number }) =>
      ({
        ...values,
        x: values.left,
        y: values.top,
        width: values.right - values.left,
        height: values.bottom - values.top,
        toJSON: () => values,
      }) as DOMRect;
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(
      rect({ top: 60, bottom: 88, left: 560, right: 700 }),
    );
    vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(
      rect({ top: 20, bottom: 240, left: 300, right: 720 }),
    );
    act(() => control.click());
    const menu = dialog.querySelector<HTMLElement>(".dictionary-scope-menu")!;
    expect(menu).not.toBeNull();
    expect(dialog.contains(menu)).toBe(true);
    expect(menu.parentElement).toBe(anchor);
    expect(header.contains(menu)).toBe(true);
    expect(header.nextElementSibling).toBe(form);
    expect(form.contains(menu)).toBe(false);
    expect(menu.style.position).toBe("fixed");
    const top = parseFloat(menu.style.top);
    const left = parseFloat(menu.style.left);
    const width = parseFloat(menu.style.width);
    const maxHeight = parseFloat(menu.style.maxHeight);
    expect(top).toBe(92);
    expect(left).toBe(348);
    expect(width).toBe(352);
    expect(maxHeight).toBe(148);
    expect(top).toBeGreaterThanOrEqual(88);
    expect(left).toBeGreaterThanOrEqual(300);
    expect(left + width).toBeLessThanOrEqual(720);
    expect(top + maxHeight).toBeLessThanOrEqual(240);
    const items = [...menu.querySelectorAll(".dictionary-scope-item")];
    expect(items).toHaveLength(4);
    expect(items[2]!.querySelector("span")?.textContent).toBe("Obscene language");
    expect(items[3]!.querySelector("span")?.textContent).toBe(longName);
    expect(items[3]!.querySelector("span")?.getAttribute("title")).toBe(longName);

    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.querySelector(".dictionary-scope-menu")).toBeNull();
    expect(document.querySelector(".dialog")).not.toBeNull();
    act(() => control.click());
    expect(document.querySelector(".dictionary-scope-menu")).not.toBeNull();
    act(() => document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(document.querySelector(".dictionary-scope-menu")).toBeNull();
  });

  it("shows an empty state that points to the toggles when no dictionary is enabled", async () => {
    rpc.list.mockResolvedValue([
      { ...PACK, enabled: false },
      { ...WORDNET, enabled: false },
    ]);
    rpc.setEnabled.mockImplementation(async (id: string, enabled: boolean) =>
      id === PACK.id ? { ...PACK, enabled } : { ...WORDNET, enabled },
    );
    rpc.lookup.mockResolvedValue({ word: "run", found: false, senses: [] });
    mount();
    void act(() => void openDictionaryLookup("run"));
    await flush();
    const control = document.querySelector<HTMLButtonElement>(".dictionary-scope-button")!;
    expect(control.textContent).toBe("0 of 2 enabled");
    expect(document.querySelector(".dictionary-no-sources")?.textContent).toBe(
      "No dictionaries are enabled. Turn one on in the list above.",
    );
    expect(document.querySelector(".dictionary-empty")).toBeNull();

    rpc.lookup.mockResolvedValueOnce({
      word: "run",
      found: true,
      senses: [
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          definition: "A score in cricket.",
          examples: [],
          synonyms: [],
          antonyms: [],
        },
      ],
    });
    act(() => control.click());
    const packItem = [
      ...document.querySelectorAll<HTMLLabelElement>(".dictionary-scope-item"),
    ].find((item) => item.textContent?.includes(PACK.name))!;
    const packToggle = packItem.querySelector<HTMLInputElement>("input[type='checkbox']")!;
    expect(packToggle.checked).toBe(false);
    await act(async () => {
      packToggle.click();
      await Promise.resolve();
    });
    await flush();
    expect(rpc.setEnabled).toHaveBeenCalledWith(PACK.id, true);
    expect(control.textContent).toBe("1 of 2 enabled");
    expect(document.querySelector(".dictionary-no-sources")).toBeNull();
    expect(document.querySelector("[data-testid='dictionary-sense']")?.textContent).toContain(
      "A score in cricket.",
    );
  });

  it("renders a sense that has no examples or relation arrays", async () => {
    rpc.lookup.mockResolvedValue({
      word: "run",
      found: true,
      senses: [
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          definition: "move fast",
        },
        {
          partOfSpeech: "verb",
          definition: null,
          examples: null,
          synonyms: "not an array",
          antonyms: [null, "walk"],
        },
      ],
    });
    mount();
    void act(() => void openDictionaryLookup("run"));
    await flush();
    const senses = [...document.querySelectorAll("[data-testid='dictionary-sense']")];
    expect(senses).toHaveLength(2);
    expect(senses[0]!.textContent).toContain("move fast");
    expect(senses[0]!.textContent).toContain("Source: Test Pack");
    expect(senses[0]!.querySelector(".dictionary-examples")).toBeNull();
    const groups = [...document.querySelectorAll("[data-testid='dictionary-sense-group']")];
    expect(groups).toHaveLength(2);
    expect(groups[1]!.querySelector(".dictionary-pos")?.textContent).toBe("verb");
    expect(senses[1]!.textContent).toContain("walk");
    expect(document.querySelector("[role='alert']")).toBeNull();
  });

  it("shows each sense on its own row under its part of speech", async () => {
    rpc.lookup.mockResolvedValue({
      word: "visit",
      found: true,
      senses: [
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "verb",
          definition:
            "(transitive) To habitually go to (someone in distress, sickness etc.) to comfort them.",
          examples: [],
          synonyms: [],
          antonyms: [],
        },
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "verb",
          definition:
            "(transitive, intransitive) To go and meet (a person) as an act of friendliness or sociability.",
          examples: [],
          synonyms: [],
          antonyms: [],
        },
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "noun",
          definition: "A single act of visiting.",
          examples: [],
          synonyms: [],
          antonyms: [],
        },
      ],
    });
    mount();
    void act(() => void openDictionaryLookup("visit"));
    await flush();
    const groups = [...document.querySelectorAll("[data-testid='dictionary-sense-group']")];
    expect(groups).toHaveLength(2);
    expect(groups[0]!.querySelector(".dictionary-pos")?.textContent).toBe("verb");
    const verbSenses = [...groups[0]!.querySelectorAll("[data-testid='dictionary-sense']")];
    expect(verbSenses).toHaveLength(2);
    expect(verbSenses[0]!.textContent).toContain("(transitive) To habitually go");
    expect(verbSenses[1]!.textContent).toContain("(transitive, intransitive) To go and meet");
    expect(groups[1]!.querySelector(".dictionary-pos")?.textContent).toBe("noun");
    expect(groups[1]!.querySelector("[data-testid='dictionary-sense']")?.textContent).toContain(
      "A single act of visiting.",
    );
  });

  it("renders the visit entry with italic parts of speech, numbered list items, and separated groups", async () => {
    rpc.lookup.mockResolvedValue({
      word: "visit",
      found: true,
      senses: [
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "verb",
          definition:
            "(transitive) To habitually go to (someone in distress, sickness etc.) to comfort them. (Now generally merged into later senses, below.)",
          definitionHtml:
            "(transitive) To habitually go to (someone in distress, sickness etc.) to comfort them. (Now generally merged into later senses, below.)",
          examples: [],
          synonyms: [],
          antonyms: [],
        },
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "verb",
          definition:
            "(transitive, intransitive) To go and meet (a person) as an act of friendliness or sociability.",
          definitionHtml:
            "(transitive, intransitive) To go and meet (a person) as an act of friendliness or sociability.",
          examples: [],
          synonyms: [],
          antonyms: [],
        },
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "noun",
          definition: "A single act of visiting.",
          definitionHtml: "A single act of visiting.",
          examples: [],
          synonyms: [],
          antonyms: [],
        },
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "noun",
          definition:
            "(medicine, insurance) A meeting with a doctor at their surgery or the doctor's at one's home.",
          definitionHtml:
            "(medicine, insurance) A meeting with a doctor at their surgery or the doctor's at one's home.",
          examples: [],
          synonyms: [],
          antonyms: [],
        },
      ],
    });
    mount();
    void act(() => void openDictionaryLookup("visit"));
    await flush();
    const groups = [...document.querySelectorAll("[data-testid='dictionary-sense-group']")];
    expect(groups).toHaveLength(2);
    expect(groups[0]!.querySelector(".dictionary-pos em")?.textContent).toBe("verb");
    expect(groups[1]!.querySelector(".dictionary-pos em")?.textContent).toBe("noun");
    const verbList = groups[0]!.querySelector("ol.dictionary-sense-list");
    expect(verbList).not.toBeNull();
    const verbItems = [...verbList!.querySelectorAll(":scope > li")];
    expect(verbItems).toHaveLength(2);
    expect(verbItems[0]!.textContent).toContain("(transitive) To habitually go");
    expect(verbItems[1]!.textContent).toContain("(transitive, intransitive) To go and meet");
    const nounList = groups[1]!.querySelector("ol.dictionary-sense-list");
    expect(nounList).not.toBeNull();
    const nounItems = [...nounList!.querySelectorAll(":scope > li")];
    expect(nounItems).toHaveLength(2);
    expect(nounItems[0]!.textContent).toContain("A single act of visiting.");
    expect(nounItems[1]!.textContent).toContain("(medicine, insurance)");
  });

  it("renders blockquotes, coloured labels, numbered senses and entities safely", async () => {
    rpc.lookup.mockResolvedValue({
      word: "glimmer",
      found: true,
      senses: [
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "adjective",
          definition: "1 soft glow: A made-up 'shine' with informal use.",
          definitionHtml:
            '<b>1</b> <i>soft glow</i>: A made-up &apos;shine&apos; with <c c="navy"><i>informal</i></c> use.',
          examples: [],
          synonyms: [],
          antonyms: [],
        },
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "adjective",
          definition: "Opposites",
          definitionHtml: '<c c="red" onclick="evil()">Opposites</c>',
          examples: [],
          synonyms: [],
          antonyms: [],
        },
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "adjective",
          definition: "gloom, shade deep tone unsafe colour",
          definitionHtml:
            '<blockquote><c c="darkred">gloom</c>, shade</blockquote><blockquote><c c="#1a2b3c">deep tone</c></blockquote><c c="url(javascript:alert(1))">unsafe colour</c><script>alert("bad")</script>',
          examples: [],
          synonyms: [],
          antonyms: [],
        },
      ],
    });
    mount();
    void act(() => void openDictionaryLookup("glimmer"));
    await flush();
    const groups = [...document.querySelectorAll("[data-testid='dictionary-sense-group']")];
    expect(groups).toHaveLength(1);
    expect(groups[0]!.querySelector(".dictionary-pos em")?.textContent).toBe("adjective");
    const list = groups[0]!.querySelector(".dictionary-sense-list");
    expect(list?.tagName).toBe("DIV");
    expect(list?.className).toContain("dictionary-sense-list-blocks");
    const senses = [...document.querySelectorAll("[data-testid='dictionary-sense']")];
    expect(senses).toHaveLength(3);
    const first = senses[0]!;
    expect(first.querySelector("b")?.textContent).toBe("1");
    expect(first.querySelector("i")?.textContent).toBe("soft glow");
    expect(first.textContent).toContain("'shine'");
    const register = [...first.querySelectorAll("span")].find(
      (span) => span.textContent === "informal",
    );
    expect(register?.style.color).not.toBe("");
    const opposite = [...senses[1]!.querySelectorAll("span")].find(
      (span) => span.textContent === "Opposites",
    );
    expect(opposite?.style.color).not.toBe("");
    expect(senses[1]!.querySelector("[onclick]")).toBeNull();
    const third = senses[2]!;
    const blocks = [...third.querySelectorAll("blockquote")];
    expect(blocks).toHaveLength(2);
    expect(blocks[0]!.textContent).toContain("gloom, shade");
    expect(blocks[0]!.querySelector("span")?.style.color).not.toBe("");
    expect(blocks[1]!.textContent).toContain("deep tone");
    expect(blocks[1]!.querySelector("span")?.style.color).not.toBe("");
    expect(third.textContent).toContain("unsafe colour");
    expect(third.querySelector("script")).toBeNull();
    expect(third.querySelector("[onclick]")).toBeNull();
    expect(
      [...third.querySelectorAll("span")].some((span) => {
        return span.textContent === "unsafe colour";
      }),
    ).toBe(false);
    expect(third.innerHTML.toLowerCase()).not.toContain("javascript");
    expect(third.innerHTML.toLowerCase()).not.toContain("alert");
  });

  it("renders nested blockquote sense lines as text blocks with their own numbers", async () => {
    rpc.lookup.mockResolvedValue({
      word: "stud",
      found: true,
      senses: [
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "noun",
          definition: "1》 a large-headed piece of metal.",
          definitionHtml: "<blockquote><b>1》</b> a large-headed piece of metal.</blockquote>",
          fromBlockquote: true,
          examples: [],
          synonyms: [],
          antonyms: [],
        },
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "noun",
          definition: "↘Brit. a small projection fixed to a shoe.",
          definitionHtml:
            '<blockquote>↘<c c="slateblue">Brit.</c> a small projection fixed to a shoe.</blockquote>',
          fromBlockquote: true,
          examples: [],
          synonyms: [],
          antonyms: [],
        },
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "noun",
          definition: "2》 a small piece of jewellery.",
          definitionHtml: "<blockquote>2》 a small piece of jewellery.</blockquote>",
          fromBlockquote: true,
          examples: [],
          synonyms: [],
          antonyms: [],
        },
      ],
    });
    mount();
    void act(() => void openDictionaryLookup("stud"));
    await flush();
    const group = document.querySelector("[data-testid='dictionary-sense-group']")!;
    expect(group.querySelector("ol")).toBeNull();
    expect(group.querySelector("ul")).toBeNull();
    const list = group.querySelector(".dictionary-sense-list")!;
    expect(list.tagName).toBe("DIV");
    expect(list.className).toContain("dictionary-sense-list-blocks");
    const senses = [...group.querySelectorAll("[data-testid='dictionary-sense']")];
    expect(senses).toHaveLength(3);
    expect(senses.every((sense) => sense.tagName === "DIV")).toBe(true);
    expect((group.textContent?.match(/1》/g) ?? []).length).toBe(1);
    expect(senses[0]!.textContent).toContain("1》 a large-headed piece of metal.");
    expect(senses[0]!.querySelector("b")?.textContent).toBe("1》");
    expect(senses[1]!.textContent).toContain("↘Brit. a small projection fixed to a shoe.");
    expect(senses[1]!.querySelector("span")?.textContent).toBe("Brit.");
    expect(senses[1]!.querySelector("span")?.style.color).not.toBe("");
    expect(senses[2]!.textContent).toContain("2》 a small piece of jewellery.");
  });

  it("turns kref cross references into clickable lookups", async () => {
    rpc.lookup
      .mockResolvedValueOnce({
        word: "glimmer",
        found: true,
        senses: [
          {
            dictionaryId: PACK.id,
            dictionaryName: PACK.name,
            partOfSpeech: "noun",
            definition: "See lantern. A made-up glow.",
            definitionHtml:
              'See <kref onclick="evil()">lantern</kref>. A made-up glow.<script>alert("bad")</script>',
            examples: [],
            synonyms: [],
            antonyms: [],
          },
        ],
      })
      .mockResolvedValue({
        word: "lantern",
        found: true,
        senses: [
          {
            dictionaryId: PACK.id,
            dictionaryName: PACK.name,
            definition: "A made-up light.",
            definitionHtml: "A made-up light.",
            examples: [],
            synonyms: [],
            antonyms: [],
          },
          {
            dictionaryId: WORDNET.id,
            dictionaryName: WORDNET.name,
            definition: "A made-up lamp.",
            definitionHtml: "A made-up lamp.",
            examples: [],
            synonyms: [],
            antonyms: [],
          },
        ],
      });
    mount();
    void act(() => void openDictionaryLookup("glimmer"));
    await flush();
    const refs = [...document.querySelectorAll<HTMLButtonElement>("button.dictionary-kref")];
    expect(refs).toHaveLength(1);
    expect(refs[0]!.textContent).toBe("lantern");
    expect(document.querySelector(".dictionary-definition")?.textContent).toBe(
      "See lantern. A made-up glow.",
    );
    expect(refs[0]!.getAttribute("type")).toBe("button");
    expect(refs[0]!.hasAttribute("onclick")).toBe(false);
    expect(document.querySelector("kref")).toBeNull();
    expect(document.querySelector("script")).toBeNull();
    expect(document.body.textContent).not.toContain("alert");
    await act(async () => {
      refs[0]!.click();
      await Promise.resolve();
    });
    await flush();
    expect(rpc.lookup).toHaveBeenLastCalledWith("lantern");
    expect(document.querySelector<HTMLInputElement>(".dictionary-search-input")?.value).toBe(
      "lantern",
    );
    const senses = [...document.querySelectorAll("[data-testid='dictionary-sense']")];
    expect(senses).toHaveLength(2);
    expect(senses[0]!.textContent).toContain("A made-up light.");
    expect(senses[1]!.textContent).toContain("A made-up lamp.");
  });

  it("keeps kref inline without extra spaces around the word", async () => {
    rpc.lookup.mockResolvedValueOnce({
      word: "glimmer",
      found: true,
      senses: [
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          definition: "See also voice.",
          definitionHtml: "See also <kref> voice </kref>.",
          examples: [],
          synonyms: [],
          antonyms: [],
        },
      ],
    });
    mount();
    void act(() => void openDictionaryLookup("glimmer"));
    await flush();
    const definition = document.querySelector(".dictionary-definition")!;
    const ref = definition.querySelector<HTMLButtonElement>("button.dictionary-kref")!;
    expect(ref.textContent).toBe("voice");
    expect(ref.previousSibling?.textContent).toBe("See also ");
    expect(ref.nextSibling?.textContent).toBe(".");
    expect(definition.textContent).toBe("See also voice.");
  });

  it("shows the not-found state when a kref word is missing", async () => {
    rpc.lookup
      .mockResolvedValueOnce({
        word: "glimmer",
        found: true,
        senses: [
          {
            dictionaryId: PACK.id,
            dictionaryName: PACK.name,
            definition: "See nowhere.",
            definitionHtml: "See <kref>nowhere</kref>.",
            examples: [],
            synonyms: [],
            antonyms: [],
          },
        ],
      })
      .mockResolvedValueOnce({ word: "nowhere", found: false, senses: [] });
    mount();
    void act(() => void openDictionaryLookup("glimmer"));
    await flush();
    const ref = document.querySelector<HTMLButtonElement>("button.dictionary-kref")!;
    await act(async () => {
      ref.click();
      await Promise.resolve();
    });
    await flush();
    expect(rpc.lookup).toHaveBeenLastCalledWith("nowhere");
    expect(document.querySelector(".dictionary-empty")?.textContent).toBe(
      "No definitions found for “nowhere”.",
    );
  });

  it("adjusts pack colours for dark mode and reacts to theme changes", async () => {
    const root = document.documentElement;
    root.dataset.mode = "dark";
    root.style.setProperty("--surface-2", "#1e1e1e");
    rpc.lookup.mockResolvedValue({
      word: "glimmer",
      found: true,
      senses: [
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "adjective",
          definition: "informal",
          definitionHtml: '<c c="navy">informal</c>',
          examples: [],
          synonyms: [],
          antonyms: [],
        },
      ],
    });
    mount();
    void act(() => void openDictionaryLookup("glimmer"));
    await flush();
    const probe = document.createElement("span");
    const expectedDark = readableColor("navy", currentPanelBackground())!;
    probe.style.color = expectedDark;
    const firstSpan = document.querySelector<HTMLSpanElement>(
      "[data-testid='dictionary-sense'] span",
    )!;
    const darkCss = firstSpan.style.color;
    expect(darkCss).toBe(probe.style.color);

    await act(async () => {
      root.dataset.mode = "light";
      root.style.setProperty("--surface-2", "#ffffff");
      await Promise.resolve();
    });
    await flush();
    const lightSpan = document.querySelector<HTMLSpanElement>(
      "[data-testid='dictionary-sense'] span",
    )!;
    const expectedLight = readableColor("navy", currentPanelBackground())!;
    probe.style.color = expectedLight;
    expect(lightSpan.style.color).toBe(probe.style.color);
    expect(lightSpan.style.color).not.toBe(darkCss);

    await act(async () => {
      root.style.removeProperty("--surface-2");
      delete root.dataset.mode;
      await Promise.resolve();
    });
  });

  it("renders safe formatted HTML and strips unsafe tags and attributes", async () => {
    rpc.lookup.mockResolvedValue({
      word: "visit",
      found: true,
      senses: [
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "verb",
          definition: "(transitive) To visit a place. nested step detail second step",
          definitionHtml:
            "<b>(transitive)</b> To <i>visit</i> a place.<ol><li>nested <b>step</b><ul><li>detail</li></ul></li><li>second step</li></ol>",
          examples: [],
          synonyms: [],
          antonyms: [],
        },
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          partOfSpeech: "noun",
          definition: "An act of visiting. link text",
          definitionHtml:
            'An <em>act</em> of visiting. <a href="https://evil.test" onclick="alert(1)">link text</a><script>alert("bad")</script><img src="x" onerror="alert(1)"><span>kept</span>',
          examples: [],
          synonyms: [],
          antonyms: [],
        },
      ],
    });
    mount();
    void act(() => void openDictionaryLookup("visit"));
    await flush();
    const groups = [...document.querySelectorAll("[data-testid='dictionary-sense-group']")];
    expect(groups).toHaveLength(2);
    expect(groups[0]!.querySelector(".dictionary-pos")?.textContent).toBe("verb");
    const senses = [...document.querySelectorAll("[data-testid='dictionary-sense']")];
    expect(senses).toHaveLength(2);
    const first = senses[0]!;
    expect(first.querySelector("b")?.textContent).toBe("(transitive)");
    expect(first.querySelector("i")?.textContent).toBe("visit");
    const ordered = first.querySelector("ol");
    expect(ordered).not.toBeNull();
    expect(ordered!.querySelectorAll(":scope > li")).toHaveLength(2);
    const nested = ordered!.querySelector("li ul");
    expect(nested).not.toBeNull();
    expect(nested!.querySelector(":scope > li")?.textContent).toBe("detail");
    const second = senses[1]!;
    expect(second.querySelector("em")?.textContent).toBe("act");
    expect(second.textContent).toContain("link text");
    expect(second.textContent).toContain("kept");
    expect(second.querySelector("a")).toBeNull();
    expect(second.querySelector("img")).toBeNull();
    expect(second.querySelector("script")).toBeNull();
    expect(second.querySelector("[onclick]")).toBeNull();
    expect(second.querySelector("[onerror]")).toBeNull();
    expect(second.textContent).not.toContain("alert");
    expect(groups[1]!.querySelector(".dictionary-pos")?.textContent).toBe("noun");
  });

  it("shows a clear message when lookup fails", async () => {
    rpc.lookup.mockRejectedValue(new Error("The stored dictionary could not be read."));
    mount();
    void act(() => void openDictionaryLookup("run"));
    await flush();
    expect(document.querySelector("[role='alert']")?.textContent).toContain(
      "The stored dictionary could not be read.",
    );
  });

  it("opens Tools lookup for the selected editor text", async () => {
    const command = getCommand("tools.lookUpWord")!;
    expect(command.title).toBe("Look up a word…");
    expect(command.menu).toBe("Tools");

    const ed = makeEditor("Run home");
    registerEditor(ed, { kind: "page", id: "p1", title: "Aria" });
    ed.view.dispatch(ed.state.tr.setSelection(TextSelection.create(ed.state.doc, 1, 4)));
    rpc.lookup.mockResolvedValue({
      word: "Run",
      found: true,
      senses: [
        {
          dictionaryId: PACK.id,
          dictionaryName: PACK.name,
          definition: "move fast",
          examples: [],
          synonyms: [],
          antonyms: [],
        },
      ],
    });
    mount();

    act(() => {
      void command.run();
    });
    await flush();
    expect(rpc.lookup).toHaveBeenCalledWith("Run");
    expect(document.querySelector("[data-testid='dictionary-sense']")?.textContent).toContain(
      "move fast",
    );
  });

  it("keeps symbols in words such as C++ and C# when looking up", async () => {
    rpc.lookup.mockResolvedValue({ word: "C++", found: false, senses: [] });
    mount();
    void act(() => void openDictionaryLookup('"C++"'));
    await flush();
    expect(rpc.lookup).toHaveBeenLastCalledWith("C++");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    await flush();
    rpc.lookup.mockResolvedValue({ word: "C#", found: false, senses: [] });
    void act(() => void openDictionaryLookup("C#"));
    await flush();
    expect(rpc.lookup).toHaveBeenLastCalledWith("C#");
  });
});

describe("dictionary settings", () => {
  it("lists installed dictionaries with source, license and credits", async () => {
    mount(<DictionariesSettings />);
    await flush();
    expect(rpc.list).toHaveBeenCalled();
    expect(document.body.textContent).toContain("Open English WordNet 2026");
    expect(document.body.textContent).toContain("Source: Test Author (https://example.test)");
    expect(document.body.textContent).toContain("License: Test license text");
    expect(document.body.textContent).toContain("CC BY 4.0");
    expect([...document.querySelectorAll(".dictionary-credit")]).toHaveLength(2);
  });

  it("toggles a dictionary on and off from its listing", async () => {
    rpc.setEnabled.mockImplementation(async (id: string, enabled: boolean) =>
      id === PACK.id ? { ...PACK, enabled } : { ...WORDNET, enabled },
    );
    mount(<DictionariesSettings />);
    await flush();
    const item = [...document.querySelectorAll<HTMLLIElement>(".dictionary-installed-item")].find(
      (li) => li.textContent?.includes(PACK.name),
    )!;
    const checkbox = () => item.querySelector<HTMLInputElement>("input[type='checkbox']")!;
    expect(checkbox().checked).toBe(true);
    await act(async () => {
      checkbox().click();
      await Promise.resolve();
    });
    expect(rpc.setEnabled).toHaveBeenLastCalledWith(PACK.id, false);
    expect(checkbox().checked).toBe(false);
    await act(async () => {
      checkbox().click();
      await Promise.resolve();
    });
    expect(rpc.setEnabled).toHaveBeenLastCalledWith(PACK.id, true);
    expect(checkbox().checked).toBe(true);
    const other = [...document.querySelectorAll<HTMLLIElement>(".dictionary-installed-item")].find(
      (li) => li.textContent?.includes(WORDNET.name),
    )!;
    expect(other.querySelector<HTMLInputElement>("input[type='checkbox']")!.checked).toBe(true);
  });

  it("imports a StarDict pack from a chosen file and reports the result", async () => {
    rpc.pickOpen.mockResolvedValue(["/tmp/pack/test.ifo"]);
    rpc.importStarDict.mockResolvedValue(PACK);
    rpc.list.mockResolvedValueOnce([]).mockResolvedValueOnce([PACK]);
    mount(<DictionariesSettings />);
    await flush();

    const add = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent?.includes("Add StarDict pack"),
    )!;
    await act(async () => {
      add.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(rpc.pickOpen).toHaveBeenCalled();
    expect(rpc.importStarDict).toHaveBeenCalledWith("/tmp/pack/test.ifo");
    expect(document.body.textContent).toContain("Added Test Pack.");
  });

  it("imports a StarDict pack from a .tar.gz, .tgz, .tar.bz2 or .tbz2 archive", async () => {
    rpc.pickOpen.mockResolvedValue(["/tmp/pack/test-pack.tar.gz"]);
    rpc.importStarDict.mockResolvedValue(PACK);
    rpc.list.mockResolvedValueOnce([]).mockResolvedValueOnce([PACK]);
    mount(<DictionariesSettings />);
    await flush();

    const add = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent?.includes("Add StarDict archive"),
    )!;
    await act(async () => {
      add.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(rpc.pickOpen).toHaveBeenCalledWith({
      title: "Choose a StarDict archive",
      filters: [{ name: "StarDict archive", extensions: ["tar.gz", "tgz", "tar.bz2", "tbz2"] }],
    });
    expect(rpc.importStarDict).toHaveBeenCalledWith("/tmp/pack/test-pack.tar.gz");
    expect(document.body.textContent).toContain("Added Test Pack.");

    rpc.pickOpen.mockResolvedValueOnce(["/tmp/pack/empty.tgz"]);
    rpc.importStarDict.mockRejectedValueOnce(
      new Error("The archive does not contain a StarDict pack."),
    );
    await act(async () => {
      add.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(document.querySelector("[role='alert']")?.textContent).toBe(
      "Could not add the StarDict archive: The archive does not contain a StarDict pack.",
    );
  });

  it("downloads Open English WordNet, shows progress and reports failure clearly", async () => {
    let resolveDownload!: (value: typeof WORDNET) => void;
    rpc.downloadWordNet.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDownload = resolve;
        }),
    );
    mount(<DictionariesSettings />);
    await flush();
    const download = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent?.includes("Download Open English WordNet"),
    )!;
    act(() => download.click());
    await flush();
    const listener = eventListeners.get("dictionaries://progress");
    expect(listener).toBeDefined();
    act(() =>
      listener!({
        payload: { phase: "downloading", received: 50, total: 100 },
      }),
    );
    expect(document.querySelector(".dictionary-progress")?.textContent).toContain(
      "Downloading… 50%",
    );
    await act(async () => {
      resolveDownload(WORDNET);
      await Promise.resolve();
    });
    await flush();
    expect(document.body.textContent).toContain("Installed Open English WordNet 2026.");

    rpc.downloadWordNet.mockRejectedValueOnce(
      new Error("Could not reach en-word.net. Check your internet connection and try again."),
    );
    const again = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent?.includes("Download Open English WordNet"),
    )!;
    await act(async () => {
      again.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(document.querySelector("[role='alert']")?.textContent).toContain(
      "Could not reach en-word.net.",
    );
  });

  it("removes an installed dictionary after confirmation", async () => {
    rpc.remove.mockResolvedValue(true);
    rpc.list.mockResolvedValueOnce([PACK]).mockResolvedValueOnce([]);
    mount(
      <>
        <DialogHost />
        <DictionariesSettings />
      </>,
    );
    await flush();
    const remove = document.querySelector<HTMLButtonElement>(
      ".dictionary-installed-actions .btn-danger",
    )!;
    act(() => remove.click());
    await flush();
    const confirmButton = [
      ...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button'),
    ].find((button) => button.textContent === "Remove")!;
    await act(async () => {
      confirmButton.click();
      await Promise.resolve();
    });
    await flush();
    expect(rpc.remove).toHaveBeenCalledWith(PACK.id);
    expect(document.body.textContent).toContain("No dictionaries are installed.");
  });
});
