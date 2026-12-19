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
    expect(document.querySelectorAll(".name-preview > *")).toHaveLength(4);
    const previewButtons = [
      ...document.querySelectorAll<HTMLButtonElement>(".name-preview .name-preview-button"),
    ];
    expect(previewButtons.map((item) => item.textContent)).toEqual([
      "New first name",
      "New last name",
    ]);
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
