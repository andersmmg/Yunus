import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  app: { setTheme: vi.fn(async () => true) },
  settings: { update: vi.fn(async () => ({})) },
  themes: { list: vi.fn(async () => ({ folder: "", files: [] })) },
  project: { getMeta: vi.fn(async () => null), setMeta: vi.fn(async () => true) },
  pages: { titles: vi.fn(async () => []) },
}));

vi.mock("../lib/api", () => api);

import { ICONS } from "../editor/figure/icons";
import { DEFAULT_SETTINGS } from "../lib/settings";
import { emptyQuestionnaire, useQuestionnaire } from "../questionnaire/store";
import { QuestionnaireView } from "../questionnaire/QuestionnaireView";
import { getCommand } from "../shell/commands";
import { DialogHost } from "../shell/dialogs";
import { useProject } from "../state/project";
import { useSettings } from "../state/settings";
import { openNameGenerator, type NameGeneratorOptions } from "./NameGeneratorDialog";
import { NAME_COUNTRIES, type NamePick } from "./generator";
import { registerNames, runNameGeneratorCommand } from "./register";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function mount(node: ReactNode) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<>{node}</>));
}

afterEach(() => {
  for (let i = 0; i < 10 && document.querySelector("[role='dialog']"); i += 1) {
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
  }
  if (root) act(() => root!.unmount());
  root = null;
  host?.remove();
  host = null;
  Reflect.deleteProperty(navigator, "clipboard");
  vi.restoreAllMocks();
});

beforeEach(() => {
  api.settings.update.mockClear();
  useSettings.setState({ settings: DEFAULT_SETTINGS });
  useProject.setState({ status: { open: true, name: "World", path: null, dirty: false } });
  useQuestionnaire.setState({ loaded: true, state: emptyQuestionnaire() });
});

function open(options?: NameGeneratorOptions): Promise<NamePick | null> {
  let result: Promise<NamePick | null> | undefined;
  act(() => {
    result = openNameGenerator(options);
  });
  return result!;
}

function partValue(part: "given" | "surname"): string {
  return document.querySelector<HTMLInputElement>(`.name-preview-input[data-part="${part}"]`)!
    .value;
}

function lockButton(part: "given" | "surname"): HTMLButtonElement {
  return document.querySelector<HTMLButtonElement>(`.name-preview-lock[data-lock="${part}"]`)!;
}

function preview(): string {
  return [partValue("given"), partValue("surname")].filter(Boolean).join(" ");
}

function button(label: string): HTMLButtonElement {
  return [...document.querySelectorAll<HTMLButtonElement>("[role='dialog'] button")].find(
    (item) => item.textContent === label,
  )!;
}

function hasButton(label: string): boolean {
  return [...document.querySelectorAll<HTMLButtonElement>("[role='dialog'] button")].some(
    (item) => item.textContent === label,
  );
}

function toggleOption(label: string): HTMLButtonElement {
  return [
    ...document.querySelectorAll<HTMLButtonElement>(".name-generator .toggle-group-option"),
  ].find((item) => item.textContent === label)!;
}

function activeToggles(): string[] {
  return [...document.querySelectorAll<HTMLButtonElement>(".name-generator .toggle-group-option")]
    .filter((item) => item.getAttribute("aria-pressed") === "true")
    .map((item) => item.textContent);
}

const scriptGroup = () =>
  document.querySelector('.name-generator .toggle-group[aria-label="Script"]');

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  act(() => input.dispatchEvent(new Event("input", { bubbles: true })));
}

function searchBox(): HTMLInputElement {
  return document.querySelector<HTMLInputElement>('.name-generator input[type="search"]')!;
}

const options = () => [...document.querySelectorAll<HTMLButtonElement>(".name-places-item")];
const regionOptions = () => [
  ...document.querySelectorAll<HTMLButtonElement>(".name-places-region-option"),
];

function selectedRegionOption(region: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(".name-places-region-title")].find(
    (item) => item.textContent === region,
  );
}

function placeOption(label: string): HTMLButtonElement {
  return [...document.querySelectorAll<HTMLButtonElement>(".name-places [role='option']")].find(
    (item) => item.textContent === label,
  )!;
}

function clickPlace(label: string, init: MouseEventInit = {}) {
  const option = placeOption(label);
  act(() =>
    option.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })),
  );
}

function mockPlaceListGeometry(list: HTMLDivElement, rowHeight = 20, viewHeight = 100) {
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  Object.defineProperty(list, "clientHeight", { configurable: true, value: viewHeight });
  Object.defineProperty(list, "scrollHeight", {
    configurable: true,
    get: () => list.querySelectorAll('[role="option"]').length * rowHeight,
  });
  list.getBoundingClientRect = () =>
    ({
      top: 0,
      bottom: viewHeight,
      height: viewHeight,
      left: 0,
      right: 0,
      width: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const options = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
    const index = options.indexOf(this);
    if (index < 0) return originalRect.call(this);
    const top = index * rowHeight - list.scrollTop;
    return {
      top,
      bottom: top + rowHeight,
      height: rowHeight,
      left: 0,
      right: 0,
      width: 0,
      x: 0,
      y: top,
      toJSON: () => ({}),
    } as DOMRect;
  };
  return () => {
    HTMLElement.prototype.getBoundingClientRect = originalRect;
    Reflect.deleteProperty(list, "clientHeight");
    Reflect.deleteProperty(list, "scrollHeight");
  };
}

function centeredScrollTop(
  firstIndex: number,
  lastIndex: number,
  totalRows: number,
  rowHeight = 20,
  viewHeight = 100,
): number {
  const top = firstIndex * rowHeight;
  const bottom = (lastIndex + 1) * rowHeight;
  const desired = (top + bottom) / 2 - viewHeight / 2;
  const maxScroll = Math.max(0, totalRows * rowHeight - viewHeight);
  return Math.max(0, Math.min(maxScroll, desired));
}

function selectedPlaceLabels(): string[] {
  return [
    ...document.querySelectorAll<HTMLButtonElement>(".name-places-item[aria-selected='true']"),
  ].map((item) => item.textContent);
}

function selectedOptionLabels(): string[] {
  return [
    ...document.querySelectorAll<HTMLButtonElement>(
      ".name-places [role='option'][aria-selected='true']",
    ),
  ].map((item) => item.textContent);
}

describe("name generator dialog", () => {
  it("opens on the writing language's country with a suggestion ready", async () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    const result = open();
    expect(document.querySelector(".dialog-title")!.textContent).toBe("Name generator");
    expect(preview()).toBe("Mary Smith");
    expect(partValue("given")).toBe("Mary");
    expect(partValue("surname")).toBe("Smith");
    const fields = [
      ...document.querySelectorAll<HTMLInputElement>(".name-preview .name-preview-input"),
    ];
    expect(fields).toHaveLength(2);
    expect(fields[0]!.getAttribute("aria-label")).toBe("First name");
    expect(fields[0]!.getAttribute("data-part")).toBe("given");
    expect(fields[1]!.getAttribute("aria-label")).toBe("Last name");
    expect(fields[1]!.getAttribute("data-part")).toBe("surname");
    expect(document.querySelector(".name-preview .field-label")).toBeNull();
    expect(document.querySelector(".name-generator-places .field-label")).toBeNull();
    expect(searchBox().getAttribute("aria-label")).toBe("Search places");
    expect(document.querySelectorAll(".name-preview > *")).toHaveLength(6);
    expect(document.querySelectorAll(".name-preview .name-preview-lock")).toHaveLength(2);
    expect(lockButton("given").getAttribute("aria-label")).toBe("Lock first name");
    expect(lockButton("given").getAttribute("aria-pressed")).toBe("false");
    expect(lockButton("surname").getAttribute("aria-label")).toBe("Lock last name");
    expect(lockButton("surname").getAttribute("aria-pressed")).toBe("false");
    const previewButtons = [
      ...document.querySelectorAll<HTMLButtonElement>(".name-preview .name-preview-button"),
    ];
    expect(previewButtons.map((item) => item.textContent)).toEqual([
      "New first name",
      "New last name",
    ]);
    expect(button("New first name").disabled).toBe(false);
    expect(button("New last name").disabled).toBe(false);
    expect(button("Regenerate").disabled).toBe(false);
    expect(document.querySelector(".name-generator-actions")!.textContent).not.toContain(
      "New first name",
    );
    expect(document.querySelector(".name-generator-actions")!.textContent).not.toContain(
      "New last name",
    );
    expect(document.querySelector(".name-preview-place")).toBeNull();
    expect(document.querySelector('.name-places-item[aria-selected="true"]')!.textContent).toBe(
      "United States",
    );
    expect(selectedRegionOption("North America")).toBeTruthy();
    expect(button("Use name")).toBeTruthy();
    expect(button("Regenerate")).toBeTruthy();
    expect(hasButton("Another")).toBe(false);
    act(() => button("Use name").click());
    await expect(result).resolves.toEqual({
      given: "Mary",
      surname: "Smith",
      full: "Mary Smith",
      country: "US",
    });
    expect(document.querySelector(".name-generator")).toBeNull();
  });

  it("picks another name without repeating the one shown", () => {
    mount(<DialogHost />);
    const rng = vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    expect(preview()).toBe("Mary Smith");
    rng.mockReturnValue(0.5);
    act(() => button("Regenerate").click());
    expect(preview()).not.toBe("Mary Smith");
    expect(preview()).toBeTruthy();
  });

  it("regenerates the first and last names separately", () => {
    mount(<DialogHost />);
    const rng = vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    expect(preview()).toBe("Mary Smith");

    rng.mockReturnValue(0.5);
    act(() => button("New first name").click());
    const afterFirst = preview();
    expect(afterFirst.endsWith(" Smith")).toBe(true);
    expect(afterFirst).not.toBe("Mary Smith");
    const given = afterFirst.slice(0, afterFirst.length - " Smith".length);

    act(() => button("New last name").click());
    const afterLast = preview();
    expect(afterLast.startsWith(`${given} `)).toBe(true);
    const surname = afterLast.slice(given.length + 1);
    expect(surname).not.toBe("Smith");

    rng.mockReturnValue(0);
    act(() => button("Regenerate").click());
    expect(preview()).not.toBe(afterLast);
  });

  it("keeps a locked first name while the last name changes", () => {
    mount(<DialogHost />);
    const rng = vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    expect(preview()).toBe("Mary Smith");
    act(() => lockButton("given").click());
    expect(lockButton("given").getAttribute("aria-pressed")).toBe("true");
    expect(lockButton("given").getAttribute("aria-label")).toBe("Unlock first name");
    expect(lockButton("given").classList.contains("is-locked")).toBe(true);
    expect(button("New first name").disabled).toBe(true);
    expect(button("New last name").disabled).toBe(false);
    expect(button("Regenerate").disabled).toBe(false);

    rng.mockReturnValue(0.5);
    act(() => button("Regenerate").click());
    expect(partValue("given")).toBe("Mary");
    expect(partValue("surname")).not.toBe("Smith");

    const afterRegenerate = preview();
    act(() => button("New first name").click());
    expect(preview()).toBe(afterRegenerate);
    rng.mockReturnValue(0);
    act(() => button("New last name").click());
    expect(partValue("given")).toBe("Mary");
    expect(preview()).not.toBe(afterRegenerate);

    clickPlace("Canada");
    expect(partValue("given")).toBe("Mary");
    expect(partValue("surname")).toBeTruthy();
    act(() => toggleOption("Female").click());
    expect(partValue("given")).toBe("Mary");
    expect(activeToggles()).toEqual(["Female"]);

    act(() => lockButton("given").click());
    expect(lockButton("given").getAttribute("aria-pressed")).toBe("false");
    expect(lockButton("given").getAttribute("aria-label")).toBe("Lock first name");
    expect(lockButton("given").classList.contains("is-locked")).toBe(false);
    expect(button("New first name").disabled).toBe(false);
    rng.mockReturnValue(0.5);
    act(() => button("New first name").click());
    expect(partValue("given")).not.toBe("Mary");
  });

  it("keeps a locked last name, locks both names and resets locks when used", async () => {
    mount(<DialogHost />);
    const rng = vi.spyOn(Math, "random").mockReturnValue(0);
    const result = open();
    expect(preview()).toBe("Mary Smith");
    act(() => lockButton("surname").click());
    expect(lockButton("surname").getAttribute("aria-label")).toBe("Unlock last name");
    expect(button("New last name").disabled).toBe(true);
    expect(button("New first name").disabled).toBe(false);
    expect(button("Regenerate").disabled).toBe(false);
    rng.mockReturnValue(0.5);
    act(() => button("Regenerate").click());
    expect(partValue("surname")).toBe("Smith");
    expect(partValue("given")).not.toBe("Mary");
    act(() => button("New last name").click());
    expect(partValue("surname")).toBe("Smith");
    const beforeFirst = preview();
    rng.mockReturnValue(0);
    act(() => button("New first name").click());
    expect(partValue("surname")).toBe("Smith");
    expect(preview()).not.toBe(beforeFirst);

    act(() => lockButton("given").click());
    expect(lockButton("given").getAttribute("aria-pressed")).toBe("true");
    expect(button("New first name").disabled).toBe(true);
    expect(button("New last name").disabled).toBe(true);
    expect(button("Regenerate").disabled).toBe(true);
    const bothLocked = preview();
    act(() => button("Regenerate").click());
    expect(preview()).toBe(bothLocked);
    act(() => button("New first name").click());
    act(() => button("New last name").click());
    expect(preview()).toBe(bothLocked);
    rng.mockReturnValue(0);
    clickPlace("Canada");
    expect(preview()).toBe(bothLocked);
    expect(useSettings.getState().settings.nameGenerator.places).toEqual(["CA"]);

    act(() => button("Use name").click());
    const picked = await result;
    expect(picked?.full).toBe(bothLocked);
    open();
    expect(lockButton("given").getAttribute("aria-pressed")).toBe("false");
    expect(lockButton("surname").getAttribute("aria-pressed")).toBe("false");
    expect(button("Regenerate").disabled).toBe(false);
  });

  it("uses the shared lock and unlock icons", () => {
    expect(ICONS.lock).toContain('stroke-width="1.4"');
    expect(ICONS.unlock).toContain('stroke-width="1.4"');
    expect(ICONS.lock).not.toBe(ICONS.unlock);
    const shackle = (svg: string) => svg.match(/<path d="([^"]+)"/)![1];

    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    expect(lockButton("given").querySelector("svg")?.getAttribute("stroke-width")).toBe("1.4");
    expect(lockButton("given").querySelector("path")?.getAttribute("d")).toBe(
      shackle(ICONS.unlock),
    );
    expect(lockButton("surname").querySelector("path")?.getAttribute("d")).toBe(
      shackle(ICONS.unlock),
    );
    act(() => lockButton("given").click());
    expect(lockButton("given").querySelector("path")?.getAttribute("d")).toBe(shackle(ICONS.lock));
    expect(lockButton("surname").querySelector("path")?.getAttribute("d")).toBe(
      shackle(ICONS.unlock),
    );
  });

  it("uses the settings selector control for gender and script", () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    expect(document.querySelectorAll(".name-generator .toggle-group")).toHaveLength(1);
    expect(scriptGroup()).toBeNull();
    expect(activeToggles()).toEqual(["Any"]);

    type(searchBox(), "japan");
    act(() => options()[0]!.click());
    expect(scriptGroup()).not.toBeNull();
    expect(activeToggles()).toEqual(["Any", "Latin letters"]);

    act(() => toggleOption("Local script").click());
    expect(activeToggles()).toEqual(["Any", "Local script"]);
    expect(preview()).toBe("陽葵 佐藤");

    act(() => toggleOption("Female").click());
    expect(activeToggles()).toEqual(["Female", "Local script"]);
    expect(useSettings.getState().settings.nameGenerator).toEqual({
      places: ["JP"],
      gender: "f",
      local: true,
    });
    expect(api.settings.update).toHaveBeenCalledWith({
      nameGenerator: { places: ["JP"], gender: "f", local: true },
    });
  });

  it("offers local script only where it exists and remembers the choices", async () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    const result = open();
    expect(scriptGroup()).toBeNull();

    type(searchBox(), "japan");
    expect(options().map((option) => option.textContent)).toEqual(["Japan"]);
    act(() => options()[0]!.click());
    expect(preview()).toBe("Himari Satō");
    expect(scriptGroup()).not.toBeNull();

    act(() => toggleOption("Local script").click());
    expect(preview()).toBe("陽葵 佐藤");
    act(() => toggleOption("Female").click());
    expect(useSettings.getState().settings.nameGenerator).toEqual({
      places: ["JP"],
      gender: "f",
      local: true,
    });
    expect(api.settings.update).toHaveBeenCalledWith({
      nameGenerator: { places: ["JP"], gender: "f", local: true },
    });

    act(() => button("Use name").click());
    await result;

    open();
    expect(preview()).toBe("陽葵 佐藤");
    expect(document.querySelector('.name-places-item[aria-selected="true"]')!.textContent).toBe(
      "Japan",
    );
    expect(activeToggles()).toEqual(["Female", "Local script"]);

    type(searchBox(), "united states");
    const usa = options();
    expect(usa.map((option) => option.textContent)).toEqual(["United States"]);
    act(() => usa[0]!.click());
    expect(scriptGroup()).toBeNull();
    expect(preview()).toBe("Mary Smith");
    expect(useSettings.getState().settings.nameGenerator).toEqual({
      places: ["US"],
      gender: "f",
      local: false,
    });
  });

  it("searches country names only and shows region headers only when they match", () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();

    type(searchBox(), "america");
    expect(options()).toHaveLength(0);
    expect(document.querySelectorAll(".name-places-region")).toHaveLength(0);
    expect(regionOptions().map((item) => item.textContent)).toEqual([
      "North America",
      "South America",
      "Central America and the Caribbean",
    ]);

    type(searchBox(), "japan");
    expect(options().map((item) => item.textContent)).toEqual(["Japan"]);
    expect(regionOptions()).toHaveLength(0);
  });

  it("lets a region header be selected and makes a name from a place in it", async () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    const result = open();
    const header = selectedRegionOption("Western Europe")!;
    act(() => header.click());
    expect(selectedRegionOption("Western Europe")!.getAttribute("aria-selected")).toBe("true");
    expect(document.querySelectorAll('.name-places-item[aria-selected="true"]')).toHaveLength(0);
    expect(useSettings.getState().settings.nameGenerator.places).toEqual(["Western Europe"]);
    expect(preview()).toBeTruthy();

    act(() => button("Use name").click());
    const pick = await result;
    expect(NAME_COUNTRIES.find((country) => country.code === pick!.country)?.region).toBe(
      "Western Europe",
    );
  });

  it("can select a region from the search results", () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    type(searchBox(), "america");
    act(() =>
      regionOptions()
        .find((item) => item.textContent === "North America")!
        .click(),
    );
    expect(useSettings.getState().settings.nameGenerator.places).toEqual(["North America"]);
    expect(
      regionOptions()
        .find((item) => item.textContent === "North America")!
        .getAttribute("aria-selected"),
    ).toBe("true");

    type(searchBox(), "");
    expect(document.querySelectorAll(".name-places-region").length).toBeGreaterThan(0);
    expect(selectedRegionOption("North America")!.getAttribute("aria-selected")).toBe("true");
    expect(document.querySelectorAll('.name-places-item[aria-selected="true"]')).toHaveLength(0);
  });

  it("toggles places with Ctrl or Cmd click and regenerates from different selected places", () => {
    mount(<DialogHost />);
    const rng = vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    clickPlace("Aruba");
    expect(partValue("given")).toBe("Alysha");
    expect(partValue("surname")).toBe("");

    clickPlace("Cuba", { ctrlKey: true });
    expect(selectedPlaceLabels()).toEqual(["Aruba", "Cuba"]);
    expect(useSettings.getState().settings.nameGenerator.places).toEqual(["AW", "CU"]);
    expect(partValue("given")).toBe("Alysha");
    expect(partValue("surname")).toBe("Rodríguez");
    expect(preview()).toBe("Alysha Rodríguez");

    rng.mockReturnValue(0.5);
    act(() => button("New last name").click());
    expect(partValue("given")).toBe("Alysha");
    expect(partValue("surname")).not.toBe("Rodríguez");
    expect(partValue("surname")).toBeTruthy();
    act(() => button("New first name").click());
    expect(partValue("given")).not.toBe("Alysha");
    expect(partValue("given")).toBeTruthy();
    expect(partValue("surname")).toBeTruthy();

    clickPlace("Aruba", { metaKey: true });
    expect(selectedPlaceLabels()).toEqual(["Cuba"]);
    expect(useSettings.getState().settings.nameGenerator.places).toEqual(["CU"]);
    clickPlace("Cuba", { ctrlKey: true });
    expect(useSettings.getState().settings.nameGenerator.places).toEqual(["CU"]);
    clickPlace("Aruba");
    expect(selectedPlaceLabels()).toEqual(["Aruba"]);
    expect(useSettings.getState().settings.nameGenerator.places).toEqual(["AW"]);
  });

  it("selects a range of places in visible order with Shift click", () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    clickPlace("Canada");
    clickPlace("United States", { shiftKey: true });
    expect(selectedPlaceLabels()).toEqual(["Canada", "United States"]);
    expect(useSettings.getState().settings.nameGenerator.places).toEqual(["CA", "US"]);

    const west = [
      ...document.querySelectorAll<HTMLButtonElement>(
        ".name-places-region[aria-label='Western Europe'] .name-places-item",
      ),
    ];
    expect(west.length).toBeGreaterThan(2);
    const westLabels = west.slice(0, 3).map((item) => item.textContent!);
    clickPlace(westLabels[0]!);
    clickPlace(westLabels[2]!, { shiftKey: true });
    expect(selectedPlaceLabels()).toEqual(westLabels);
    expect(useSettings.getState().settings.nameGenerator.places).toHaveLength(3);

    type(searchBox(), "south");
    const searchOrder = [
      ...document.querySelectorAll<HTMLButtonElement>(".name-places [role='option']"),
    ].map((item) => item.textContent!);
    expect(searchOrder.length).toBeGreaterThan(2);
    clickPlace(searchOrder[0]!);
    clickPlace(searchOrder[2]!, { shiftKey: true });
    expect(selectedOptionLabels()).toEqual(searchOrder.slice(0, 3));
  });

  it("keeps the place list scroll position when selection changes", () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    const list = document.querySelector<HTMLDivElement>(".name-places")!;
    const scrollIntoView = vi.fn();
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: scrollIntoView,
    });
    try {
      list.scrollTop = 420;
      clickPlace("Canada");
      expect(list.scrollTop).toBe(420);
      clickPlace("United States", { metaKey: true });
      expect(list.scrollTop).toBe(420);
      clickPlace("Mexico", { shiftKey: true });
      expect(list.scrollTop).toBe(420);
      clickPlace("United Kingdom", { ctrlKey: true });
      expect(list.scrollTop).toBe(420);
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(document.querySelector(".name-places")).toBe(list);
      expect(list.style.height).toBe("");

      type(searchBox(), "south");
      list.scrollTop = 90;
      const searchOrder = [
        ...document.querySelectorAll<HTMLButtonElement>(".name-places [role='option']"),
      ].map((item) => item.textContent!);
      expect(searchOrder.length).toBeGreaterThan(3);
      clickPlace(searchOrder[1]!);
      expect(list.scrollTop).toBe(90);
      clickPlace(searchOrder[2]!, { shiftKey: true });
      expect(list.scrollTop).toBe(90);
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      if (descriptor) {
        Object.defineProperty(Element.prototype, "scrollIntoView", descriptor);
      } else {
        Reflect.deleteProperty(Element.prototype, "scrollIntoView");
      }
    }
  });

  it("scrolls the selected place into view when the search is cleared", () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    const list = document.querySelector<HTMLDivElement>(".name-places")!;
    const restore = mockPlaceListGeometry(list);
    try {
      type(searchBox(), "japan");
      act(() => options()[0]!.click());
      expect(selectedOptionLabels()).toEqual(["Japan"]);
      type(searchBox(), "");
      const fullOptions = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
      const index = fullOptions.findIndex((item) => item.textContent === "Japan");
      expect(index).toBeGreaterThanOrEqual(0);
      expect(list.scrollTop).toBe(centeredScrollTop(index, index, fullOptions.length));
      expect(list.scrollTop + 50).toBe((index + 0.5) * 20);
    } finally {
      restore();
    }
  });

  it("scrolls to a connected group of selected places when the search is cleared", () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    const list = document.querySelector<HTMLDivElement>(".name-places")!;
    const restore = mockPlaceListGeometry(list);
    try {
      const fullOptions = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
      const region = fullOptions.findIndex((item) => item.textContent === "North America");
      const country = fullOptions[region + 1]!;
      act(() => placeOption("North America").click());
      clickPlace(country.textContent!, { ctrlKey: true });
      expect(list.scrollTop).toBe(0);
      expect(selectedOptionLabels()).toHaveLength(2);

      type(searchBox(), "japan");
      expect(list.scrollTop).toBe(0);
      type(searchBox(), "");

      const optionsAfter = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
      const indices = optionsAfter
        .map((item, index) => (item.getAttribute("aria-selected") === "true" ? index : -1))
        .filter((index) => index >= 0);
      expect(indices).toHaveLength(2);
      expect(indices[1]).toBe(indices[0]! + 1);
      expect(list.scrollTop).toBe(centeredScrollTop(indices[0]!, indices[1]!, optionsAfter.length));
      expect(list.scrollTop + 50).toBe((indices[0]! + 1) * 20);
    } finally {
      restore();
    }
  });

  it("scrolls to one selected place when the selected places are apart", () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    const list = document.querySelector<HTMLDivElement>(".name-places")!;
    const restore = mockPlaceListGeometry(list);
    try {
      clickPlace("Japan");
      clickPlace("Germany", { ctrlKey: true });
      expect(list.scrollTop).toBe(0);
      expect(selectedOptionLabels()).toHaveLength(2);

      type(searchBox(), "france");
      type(searchBox(), "");

      const optionsAfter = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
      const indices = optionsAfter
        .map((item, index) => (item.getAttribute("aria-selected") === "true" ? index : -1))
        .filter((index) => index >= 0);
      expect(indices).toHaveLength(2);
      expect(indices[1]).toBeGreaterThan(indices[0]! + 1);
      expect(list.scrollTop).toBe(centeredScrollTop(indices[0]!, indices[0]!, optionsAfter.length));
      const top = indices[0]! * 20;
      expect(top >= list.scrollTop && top + 20 <= list.scrollTop + 100).toBe(true);
    } finally {
      restore();
    }
  });

  it("centers the close pair instead of a far selected place", () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    const list = document.querySelector<HTMLDivElement>(".name-places")!;
    const restore = mockPlaceListGeometry(list);
    try {
      const fullOptions = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
      const close = fullOptions.findIndex((item) => item.textContent === "North America");
      const closeLabel = fullOptions[close]!.textContent!;
      const nextLabel = fullOptions[close + 1]!.textContent!;
      const farLabel = fullOptions[fullOptions.length - 1]!.textContent!;
      act(() => placeOption(closeLabel).click());
      clickPlace(nextLabel, { ctrlKey: true });
      clickPlace(farLabel, { ctrlKey: true });
      expect(selectedOptionLabels()).toHaveLength(3);

      type(searchBox(), "japan");
      expect(list.scrollTop).toBe(0);
      type(searchBox(), "");

      const optionsAfter = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
      const indices = optionsAfter
        .map((item, index) => (item.getAttribute("aria-selected") === "true" ? index : -1))
        .filter((index) => index >= 0);
      expect(indices).toHaveLength(3);
      expect(indices[1]).toBe(indices[0]! + 1);
      expect(indices[2]).toBeGreaterThan(indices[1]! + 4);
      expect(list.scrollTop).toBe(centeredScrollTop(indices[0]!, indices[1]!, optionsAfter.length));
      expect(list.scrollTop + 50).toBe((indices[0]! + 1) * 20);
      const farTop = indices[2]! * 20;
      expect(farTop >= list.scrollTop + 100 || farTop + 20 <= list.scrollTop).toBe(true);
    } finally {
      restore();
    }
  });

  it("centers one selected place when three selected places are spread out", () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    const list = document.querySelector<HTMLDivElement>(".name-places")!;
    const restore = mockPlaceListGeometry(list);
    try {
      const fullOptions = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
      const picks = [5, 70, 135].map((index) => fullOptions[index]!.textContent!);
      clickPlace(picks[0]!);
      clickPlace(picks[1]!, { ctrlKey: true });
      clickPlace(picks[2]!, { ctrlKey: true });
      expect(selectedOptionLabels()).toHaveLength(3);

      type(searchBox(), "japan");
      expect(list.scrollTop).toBe(0);
      type(searchBox(), "");

      const optionsAfter = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
      const indices = optionsAfter
        .map((item, index) => (item.getAttribute("aria-selected") === "true" ? index : -1))
        .filter((index) => index >= 0);
      expect(indices).toEqual([5, 70, 135]);
      expect(list.scrollTop).toBe(centeredScrollTop(indices[0]!, indices[0]!, optionsAfter.length));
      const visible = indices.filter((index) => {
        const top = index * 20;
        return top >= list.scrollTop && top + 20 <= list.scrollTop + 100;
      });
      expect(visible).toEqual([indices[0]]);
    } finally {
      restore();
    }
  });

  it("clamps the centered scroll near the top and bottom of the list", () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    const list = document.querySelector<HTMLDivElement>(".name-places")!;
    const restore = mockPlaceListGeometry(list);
    try {
      clickPlace("Elven");
      expect(list.scrollTop).toBe(0);
      type(searchBox(), "japan");
      type(searchBox(), "");
      expect(list.scrollTop).toBe(0);

      const fullOptions = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
      const last = fullOptions[fullOptions.length - 1]!;
      clickPlace(last.textContent!);
      type(searchBox(), "japan");
      type(searchBox(), "");
      expect(list.scrollTop).toBe(fullOptions.length * 20 - 100);
    } finally {
      restore();
    }
  });

  it("measures the content box when the list has padding and a border", () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    const list = document.querySelector<HTMLDivElement>(".name-places")!;
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    list.style.paddingTop = "6px";
    list.style.paddingBottom = "6px";
    const borderTop = 1;
    const paddingTop = 6;
    const paddingBottom = 6;
    const rowHeight = 20;
    const contentHeight = 100;
    const clientHeight = contentHeight + paddingTop + paddingBottom;
    const listTop = 50;
    const contentTop = listTop + borderTop + paddingTop;
    Object.defineProperty(list, "clientTop", { configurable: true, value: borderTop });
    Object.defineProperty(list, "clientHeight", { configurable: true, value: clientHeight });
    Object.defineProperty(list, "scrollHeight", {
      configurable: true,
      get: () =>
        paddingTop + list.querySelectorAll('[role="option"]').length * rowHeight + paddingBottom,
    });
    list.getBoundingClientRect = () =>
      ({
        top: listTop,
        bottom: listTop + clientHeight + borderTop * 2,
        height: clientHeight + borderTop * 2,
        left: 0,
        right: 0,
        width: 0,
        x: 0,
        y: listTop,
        toJSON: () => ({}),
      }) as DOMRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const items = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
      const index = items.indexOf(this);
      if (index < 0) return originalRect.call(this);
      const top = contentTop + index * rowHeight - list.scrollTop;
      return {
        top,
        bottom: top + rowHeight,
        height: rowHeight,
        left: 0,
        right: 0,
        width: 0,
        x: 0,
        y: top,
        toJSON: () => ({}),
      } as DOMRect;
    };
    try {
      type(searchBox(), "japan");
      act(() => options()[0]!.click());
      type(searchBox(), "");
      const fullOptions = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
      const index = fullOptions.findIndex((item) => item.textContent === "Japan");
      expect(index).toBeGreaterThanOrEqual(0);
      expect(list.scrollTop).toBe(
        centeredScrollTop(index, index, fullOptions.length, rowHeight, contentHeight),
      );
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalRect;
      list.style.paddingTop = "";
      list.style.paddingBottom = "";
      Reflect.deleteProperty(list, "clientTop");
      Reflect.deleteProperty(list, "clientHeight");
      Reflect.deleteProperty(list, "scrollHeight");
    }
  });

  it("chooses the best window when option geometry is unavailable", () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    const list = document.querySelector<HTMLDivElement>(".name-places")!;
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    Object.defineProperty(list, "clientHeight", { configurable: true, value: 100 });
    Object.defineProperty(list, "scrollHeight", {
      configurable: true,
      get: () => list.querySelectorAll('[role="option"]').length * 20,
    });
    list.getBoundingClientRect = () =>
      ({
        top: 0,
        bottom: 0,
        height: 0,
        left: 0,
        right: 0,
        width: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      if (this === list) return list.getBoundingClientRect();
      return {
        top: 0,
        bottom: 0,
        height: 0,
        left: 0,
        right: 0,
        width: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect;
    };
    try {
      const fullOptions = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
      const close = fullOptions.findIndex((item) => item.textContent === "North America");
      const closeLabel = fullOptions[close]!.textContent!;
      const nextLabel = fullOptions[close + 1]!.textContent!;
      const farLabel = fullOptions[fullOptions.length - 1]!.textContent!;
      act(() => placeOption(closeLabel).click());
      clickPlace(nextLabel, { ctrlKey: true });
      clickPlace(farLabel, { ctrlKey: true });
      type(searchBox(), "japan");
      type(searchBox(), "");
      const optionsAfter = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
      const indices = optionsAfter
        .map((item, index) => (item.getAttribute("aria-selected") === "true" ? index : -1))
        .filter((index) => index >= 0);
      expect(indices).toHaveLength(3);
      expect(indices[1]).toBe(indices[0]! + 1);
      expect(list.scrollTop).toBe(centeredScrollTop(indices[0]!, indices[1]!, optionsAfter.length));
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalRect;
      Reflect.deleteProperty(list, "clientHeight");
      Reflect.deleteProperty(list, "scrollHeight");
    }
  });

  it("centers the best consecutive selected group when no geometry exists at all", () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    const list = document.querySelector<HTMLDivElement>(".name-places")!;
    const calls: HTMLElement[] = [];
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value(this: HTMLElement) {
        calls.push(this);
      },
    });
    try {
      const fullOptions = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
      const farLabel = fullOptions[fullOptions.length - 1]!.textContent!;
      const close = fullOptions.findIndex((item) => item.textContent === "North America");
      const closeLabel = fullOptions[close]!.textContent!;
      const nextLabel = fullOptions[close + 1]!.textContent!;
      clickPlace(farLabel);
      clickPlace(nextLabel, { ctrlKey: true });
      clickPlace(closeLabel, { ctrlKey: true });
      type(searchBox(), "japan");
      type(searchBox(), "");
      expect(calls).toHaveLength(1);
      expect(calls[0]!.textContent).toBe(closeLabel);
    } finally {
      if (descriptor) {
        Object.defineProperty(Element.prototype, "scrollIntoView", descriptor);
      } else {
        Reflect.deleteProperty(Element.prototype, "scrollIntoView");
      }
    }
  });

  it("leaves a part blank when none of several selected places has it", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    useSettings.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        nameGenerator: { places: ["AW", "ML"], gender: "f", local: false },
      },
    });
    mount(<DialogHost />);
    const result = open();
    expect(partValue("given")).toBeTruthy();
    expect(partValue("surname")).toBe("");
    act(() => button("New last name").click());
    expect(partValue("surname")).toBe("");
    act(() => button("Use name").click());
    await expect(result).resolves.toBeTruthy();
  });

  it("reads an older stored single place", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const legacy = {
      place: "JP",
      gender: "f",
      local: true,
    } as unknown as typeof DEFAULT_SETTINGS.nameGenerator;
    useSettings.setState({
      settings: { ...DEFAULT_SETTINGS, nameGenerator: legacy },
    });
    mount(<DialogHost />);
    open();
    expect(document.querySelector('.name-places-item[aria-selected="true"]')!.textContent).toBe(
      "Japan",
    );
    expect(preview()).toBe("陽葵 佐藤");
  });

  it("says when no place matches the search", () => {
    mount(<DialogHost />);
    open();
    type(searchBox(), "zzzz");
    expect(document.querySelector(".name-places-empty")!.textContent).toBe("No places match.");
    expect(options()).toHaveLength(0);
    expect(regionOptions()).toHaveLength(0);
  });

  it("says Copy name in the command palette flow and Use name in a field flow", async () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    const result = open({ action: "copy" });
    expect(hasButton("Copy name")).toBe(true);
    expect(hasButton("Use name")).toBe(false);
    act(() => button("Copy name").click());
    await expect(result).resolves.toMatchObject({ full: "Mary Smith" });
    expect(hasButton("Copy name")).toBe(false);
  });

  it("shows the fantasy group and finds its styles in the search box", () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    open();
    const group = document.querySelector(".name-places-fantasy")!;
    expect(group.getAttribute("aria-label")).toBe("Fantasy");
    expect(
      [...group.querySelectorAll<HTMLButtonElement>("[role='option']")].map(
        (item) => item.textContent,
      ),
    ).toEqual([
      "Elven",
      "Dwarven",
      "Orcish",
      "Draconic",
      "Fae",
      "Halfling",
      "Gnome",
      "Goblin",
      "Tiefling",
      "Dragonborn",
      "Celestial",
      "Merfolk",
    ]);

    type(searchBox(), "elf");
    expect(options().map((item) => item.textContent)).toEqual(["Elven"]);
    type(searchBox(), "fantasy");
    expect(
      options()
        .map((item) => item.textContent)
        .sort(),
    ).toEqual([
      "Celestial",
      "Draconic",
      "Dragonborn",
      "Dwarven",
      "Elven",
      "Fae",
      "Gnome",
      "Goblin",
      "Halfling",
      "Merfolk",
      "Orcish",
      "Tiefling",
    ]);
  });

  it("selects a fantasy style and keeps multi-select working across styles", () => {
    mount(<DialogHost />);
    const rng = vi.spyOn(Math, "random").mockReturnValue(0.42);
    open();
    clickPlace("Elven");
    expect(selectedPlaceLabels()).toEqual(["Elven"]);
    expect(useSettings.getState().settings.nameGenerator.places).toEqual(["fantasy:elf"]);
    expect(preview()).toBeTruthy();
    expect(scriptGroup()).toBeNull();
    expect(activeToggles()).toEqual(["Any"]);

    const firstFantasy = preview();
    rng.mockReturnValue(0.17);
    act(() => button("Regenerate").click());
    expect(preview()).not.toBe(firstFantasy);
    expect(preview()).toBeTruthy();

    clickPlace("Dwarven", { ctrlKey: true });
    expect(selectedPlaceLabels()).toEqual(["Elven", "Dwarven"]);
    expect(useSettings.getState().settings.nameGenerator.places).toEqual([
      "fantasy:elf",
      "fantasy:dwarf",
    ]);
    expect(preview()).toBeTruthy();

    type(searchBox(), "fae");
    act(() => options()[0]!.click());
    expect(selectedPlaceLabels()).toEqual(["Fae"]);
    expect(useSettings.getState().settings.nameGenerator.places).toEqual(["fantasy:fae"]);
    expect(preview()).toBeTruthy();
  });

  it("leaves a missing part blank and fills it from the same region on demand", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);

    useSettings.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        nameGenerator: { places: ["AW"], gender: "f", local: false },
      },
    });
    mount(<DialogHost />);
    let result = open();
    expect(partValue("given")).toBe("Alysha");
    expect(partValue("surname")).toBe("");
    expect(hasButton("New first name")).toBe(true);
    expect(hasButton("New last name")).toBe(true);
    expect(button("New first name").disabled).toBe(false);
    expect(button("New last name").disabled).toBe(false);

    act(() => button("New last name").click());
    expect(partValue("given")).toBe("Alysha");
    expect(partValue("surname")).toBe("Hernández");
    expect(preview()).toBe("Alysha Hernández");
    act(() => button("Use name").click());
    await expect(result).resolves.toMatchObject({ full: "Alysha Hernández", country: "CR" });

    useSettings.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        nameGenerator: { places: ["VN"], gender: "any", local: true },
      },
    });
    result = open();
    expect(partValue("given")).toBe("");
    expect(partValue("surname")).toBe("阮");
    expect(toggleOption("Local script").getAttribute("aria-pressed")).toBe("true");
    expect(hasButton("New first name")).toBe(true);
    expect(button("New first name").disabled).toBe(false);

    act(() => button("New first name").click());
    expect(partValue("given")).toBe("Rina");
    expect(partValue("surname")).toBe("阮");
    expect(preview()).toBe("Rina 阮");
    act(() => button("Use name").click());
    await expect(result).resolves.toMatchObject({ full: "Rina 阮", country: "KH" });

    useSettings.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        nameGenerator: { places: ["BD"], gender: "f", local: false },
      },
    });
    result = open();
    expect(preview()).toBe("Nour Akter");
    expect(button("Use name").disabled).toBe(false);
    expect(hasButton("New first name")).toBe(true);
    expect(hasButton("New last name")).toBe(true);
    expect(button("Regenerate").disabled).toBe(false);
    act(() => button("Use name").click());
    void result;
  });

  it("fills a region's missing surname from the place in it that has one", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    useSettings.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        nameGenerator: { places: ["Sub-Saharan Africa"], gender: "f", local: false },
      },
    });
    mount(<DialogHost />);
    const result = open();
    expect(partValue("given")).toBeTruthy();
    expect(partValue("surname")).toBe("");
    expect(button("New last name").disabled).toBe(false);
    act(() => button("New last name").click());
    expect(partValue("given")).toBeTruthy();
    expect(partValue("surname")).toBe("Ndlovu");
    act(() => button("Use name").click());
    await expect(result).resolves.toBeTruthy();
  });
});

describe("questionnaire name step", () => {
  it("fills the name field with the chosen suggestion", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    mount(
      <>
        <QuestionnaireView />
        <DialogHost />
      </>,
    );
    const suggest = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (item) => item.textContent === "Suggest a name",
    )!;
    expect(suggest).toBeTruthy();
    act(() => suggest.click());
    expect(preview()).toBe("Mary Smith");
    expect(hasButton("Use name")).toBe(true);
    expect(hasButton("Copy name")).toBe(false);
    act(() => button("Use name").click());
    await act(async () => {
      await Promise.resolve();
    });
    const field = document.querySelector<HTMLInputElement>(".questionnaire-name-row input")!;
    expect(field.value).toBe("Mary Smith");
    expect(document.querySelector(".name-generator")).toBeNull();
  });
});

describe("name generator command", () => {
  it("is offered in the command palette only while a project is open", () => {
    registerNames();
    const command = getCommand("names.open")!;
    expect(command.title).toBe("Name generator…");
    useProject.setState({ status: { open: true, name: "World", path: null, dirty: false } });
    expect(command.when?.()).toBe(true);
    useProject.setState({ status: { open: false, name: "", path: null, dirty: false } });
    expect(command.when?.()).toBe(false);
  });

  it("copies the chosen name to the clipboard", async () => {
    mount(<DialogHost />);
    vi.spyOn(Math, "random").mockReturnValue(0);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    let run: Promise<void> | undefined;
    act(() => {
      run = runNameGeneratorCommand();
    });
    expect(hasButton("Copy name")).toBe(true);
    expect(hasButton("Use name")).toBe(false);
    act(() => button("Copy name").click());
    await act(async () => {
      await run;
    });
    expect(writeText).toHaveBeenCalledWith("Mary Smith");
  });
});
