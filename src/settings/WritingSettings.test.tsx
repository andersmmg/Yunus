import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  settings: { update: vi.fn(async () => ({})) },
  app: { setTheme: vi.fn(async () => true) },
}));

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    settings: { ...actual.settings, update: api.settings.update },
    app: { ...actual.app, setTheme: api.app.setTheme },
  };
});

import { DEFAULT_SETTINGS } from "../lib/settings";
import {
  DEFAULT_SCREENPLAY_KEYS,
  type ScreenplayKeyAction,
  type ScreenplayKind,
} from "../screenplay/model";
import { useSettings } from "../state/settings";
import { WritingSettings } from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("WritingSettings", () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(async () => {
    api.settings.update.mockClear();
    useSettings.setState({ settings: DEFAULT_SETTINGS });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root.render(<WritingSettings />);
      await Promise.resolve();
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("shows the While you write and Screenplays headings and keeps moved prose settings out", () => {
    const legends = [...host.querySelectorAll("legend")].map((legend) => {
      const title = legend.querySelector("span");
      return title ? title.textContent : legend.textContent?.trim();
    });
    expect(legends).toEqual(["While you write", "Screenplays"]);
    expect(host.textContent).toContain("Hemingway mode");
    expect(host.textContent).not.toContain("Next-word suggestions");
    expect(host.textContent).not.toContain("Suggest the next words while I write");
    for (const moved of [
      "The manuscript page",
      "Writing font",
      "Line spacing",
      "Writing page width",
      "Paragraphs",
      "Preview",
      "Go back to the standard page",
    ]) {
      expect(host.textContent).not.toContain(moved);
    }
  });

  it("turns automatic (CONT'D) off from the Screenplays heading", async () => {
    const input = [...host.querySelectorAll<HTMLInputElement>("label.checkbox input")].find(
      (box) => box.closest("label")?.textContent === "Auto (CONT'D)",
    )!;
    expect(input).toBeDefined();
    expect(input.checked).toBe(true);
    expect(host.textContent).toContain("Adds (CONT'D) when the same character speaks again.");
    await act(async () => input.click());
    expect(input.checked).toBe(false);
    expect(useSettings.getState().settings.screenplay.autoContd).toBe(false);
    expect(api.settings.update).toHaveBeenCalledWith({ screenplay: { autoContd: false } });
  });

  it("turns the writing font option on from the Screenplays heading", async () => {
    const input = [...host.querySelectorAll<HTMLInputElement>("label.checkbox input")].find(
      (box) => box.closest("label")?.textContent === "Use the writing font",
    )!;
    expect(input).toBeDefined();
    expect(input.checked).toBe(false);
    expect(host.textContent).toContain(
      "Screenplay lines use your writing font instead of Courier Prime.",
    );
    await act(async () => input.click());
    expect(input.checked).toBe(true);
    expect(useSettings.getState().settings.screenplay.useWritingFont).toBe(true);
    expect(api.settings.update).toHaveBeenCalledWith({ screenplay: { useWritingFont: true } });
  });

  it("shows one element at a time, saves each key action, and resets them", async () => {
    const element = host.querySelector<HTMLSelectElement>('select[aria-label="Element"]')!;
    expect(element.value).toBe("action");
    expect([...element.options].map((option) => option.textContent)).toEqual([
      "Action",
      "Character",
      "Dialogue",
      "Parenthetical",
      "Transition",
      "Scene heading",
    ]);
    expect(host.querySelectorAll(".screenplay-key-row")).toHaveLength(5);
    expect(host.querySelectorAll(".screenplay-key-divider")).toHaveLength(1);
    expect(host.querySelectorAll(".screenplay-key-row select")).toHaveLength(5);
    expect(
      [...host.querySelectorAll(".screenplay-key-row .field-label")].map(
        (label) => label.textContent,
      ),
    ).toEqual([
      "Element:",
      "Enter creates:",
      "Tab creates:",
      "Tab switches to:",
      "Shift+Tab switches to:",
    ]);
    expect(host.querySelector(".settings-legend-actions button")?.textContent).toBe("Reset keys");

    const enter = host.querySelector<HTMLSelectElement>('select[aria-label="Enter creates"]')!;
    const tab = host.querySelector<HTMLSelectElement>('select[aria-label="Tab creates"]')!;
    const next = host.querySelector<HTMLSelectElement>('select[aria-label="Tab switches to"]')!;
    const prev = host.querySelector<HTMLSelectElement>(
      'select[aria-label="Shift+Tab switches to"]',
    )!;
    expect(enter.value).toBe(DEFAULT_SCREENPLAY_KEYS.enter.action);
    expect(tab.value).toBe(DEFAULT_SCREENPLAY_KEYS.tab.action);
    expect(next.value).toBe(DEFAULT_SCREENPLAY_KEYS.nextTab.action);
    expect(prev.value).toBe(DEFAULT_SCREENPLAY_KEYS.prevTab.action);

    await act(async () => {
      element.value = "character";
      element.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });
    expect(enter.value).toBe(DEFAULT_SCREENPLAY_KEYS.enter.character);
    expect(tab.value).toBe(DEFAULT_SCREENPLAY_KEYS.tab.character);
    expect(next.value).toBe(DEFAULT_SCREENPLAY_KEYS.nextTab.character);
    expect(prev.value).toBe(DEFAULT_SCREENPLAY_KEYS.prevTab.character);

    const changes: [HTMLSelectElement, ScreenplayKeyAction, ScreenplayKind][] = [
      [enter, "enter", "parenthetical"],
      [tab, "tab", "transition"],
      [next, "nextTab", "action"],
      [prev, "prevTab", "sceneHeading"],
    ];
    for (const [select, action, value] of changes) {
      await act(async () => {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        await Promise.resolve();
      });
      expect(useSettings.getState().settings.screenplay.keys[action].character).toBe(value);
    }

    await act(async () => {
      element.value = "action";
      element.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });
    await act(async () => {
      element.value = "character";
      element.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });
    expect(enter.value).toBe("parenthetical");
    expect(tab.value).toBe("transition");
    expect(next.value).toBe("action");
    expect(prev.value).toBe("sceneHeading");

    const reset = host.querySelector<HTMLButtonElement>(".settings-legend-actions button")!;
    await act(async () => {
      reset.click();
      await Promise.resolve();
    });
    expect(useSettings.getState().settings.screenplay.keys).toEqual(DEFAULT_SCREENPLAY_KEYS);
    expect(enter.value).toBe(DEFAULT_SCREENPLAY_KEYS.enter.character);
    expect(tab.value).toBe(DEFAULT_SCREENPLAY_KEYS.tab.character);
    expect(next.value).toBe(DEFAULT_SCREENPLAY_KEYS.nextTab.character);
    expect(prev.value).toBe(DEFAULT_SCREENPLAY_KEYS.prevTab.character);
  });
});
