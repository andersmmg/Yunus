import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  app: { setTheme: vi.fn(async () => true) },
  settings: { update: vi.fn(async () => ({})) },
  themes: {
    list: vi.fn(async () => ({ folder: "", files: [] as { file: string; text: string }[] })),
    openFolder: vi.fn(async () => true),
  },
}));

vi.mock("../lib/api", () => api);
vi.mock("@floating-ui/dom", () => ({
  autoUpdate: () => () => {},
  computePosition: () => Promise.resolve({ x: 0, y: 0 }),
  offset: () => ({}),
  flip: () => ({}),
  shift: () => ({}),
  size: () => ({}),
}));

import { DEFAULT_SETTINGS } from "../lib/settings";
import { parseCustomTheme, THEME_TOKENS } from "../lib/themes";
import { useSettings } from "../state/settings";
import { useThemes } from "../state/themes";
import { DialogHost } from "../shell/dialogs";
import { ToastHost } from "../shell/toasts";
import { AppearanceSettings } from "./AppearanceSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("AppearanceSettings", () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    api.settings.update.mockReset();
    api.themes.list.mockReset();
    api.themes.list.mockResolvedValue({ folder: "", files: [] });
    api.themes.openFolder.mockReset();
    api.themes.openFolder.mockResolvedValue(true);
    useThemes.setState({ custom: [], loaded: false });
    useSettings.setState({ settings: DEFAULT_SETTINGS });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() =>
      root.render(
        <>
          <AppearanceSettings />
          <DialogHost />
          <ToastHost />
        </>,
      ),
    );
  });

  afterEach(() => {
    act(() => {
      host.querySelectorAll<HTMLButtonElement>(".toast-close").forEach((button) => button.click());
      root.unmount();
    });
    host.remove();
    const style = document.documentElement.style;
    for (const name of [
      ...THEME_TOKENS,
      "--article-font",
      "--font-heading",
      "--font-ui",
      "--font-body",
      "--font-prose",
      "--font-mono",
      "--font-chrome",
      "--writing-font",
      "--writing-line-height",
      "--writing-page-width",
      "--ui-scale",
      "--content-scale",
      "--radius-scale",
      "--accent-control",
      "--checkbox-tick",
    ]) {
      style.removeProperty(name);
    }
    delete document.documentElement.dataset.accent;
    delete document.documentElement.dataset.themeKind;
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.mode;
    delete document.documentElement.dataset.paragraphs;
    useThemes.setState({ custom: [], loaded: false });
  });

  const fontButton = (label: string) =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

  const chooseFont = async (label: string, option: string) => {
    act(() => fontButton(label).click());
    const choice = [...document.querySelectorAll<HTMLButtonElement>(".font-select-option")].find(
      (button) => button.textContent?.includes(option),
    )!;
    await act(async () => choice.click());
  };

  const setColor = async (testId: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(
      `[data-testid="${testId}"] .color-picker-hex`,
    )!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  const setAccent = (value: string) => setColor("theme-accent-color", value);
  const setSurface = (value: string) => setColor("theme-surface-color", value);

  const setRange = async (label: string, value: string) => {
    const range = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(range, value);
      range.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      range.dispatchEvent(new Event("pointerup", { bubbles: true }));
    });
  };

  const pageButton = (label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>("[data-testid='page-settings'] button")].find(
      (button) => button.textContent === label,
    )!;

  it("shows the theme, layout and overrides groups, then the page preview", () => {
    const sections = [...host.querySelectorAll<HTMLElement>(".settings-group")];
    expect(
      sections.map(
        (section) =>
          section
            .querySelector("legend")
            ?.textContent?.replace("Reload themes", "")
            .replace("Open themes folder", "") ?? null,
      ),
    ).toEqual(["Theme", "Layout", "Theme overrides", null]);

    const theme = sections[0]!;
    expect(theme.querySelector(".theme-reload")?.textContent).toBe("Reload themes");
    expect(theme.querySelector(".theme-open-folder")?.textContent).toBe("Open themes folder");
    expect(
      [...theme.querySelectorAll<HTMLButtonElement>(".settings-legend-actions .btn")].map(
        (button) => button.textContent,
      ),
    ).toEqual(["Reload themes", "Open themes folder"]);
    const themeFields = [...theme.querySelectorAll<HTMLElement>(".theme-mode-row > .field")];
    expect(themeFields).toHaveLength(3);
    expect(themeFields[0]!.textContent).toContain("Mode");
    expect(themeFields[1]!.textContent).toContain("Accent color");
    expect(themeFields[1]!.querySelector('[data-testid="theme-accent-color"]')).not.toBeNull();
    expect(themeFields[1]!.textContent).toContain("Use theme");
    expect(themeFields[2]!.textContent).toContain("Surface color");
    expect(themeFields[2]!.querySelector('[data-testid="theme-surface-color"]')).not.toBeNull();
    expect(theme.textContent).not.toContain("Use the theme's color");

    const layout = sections[1]!;
    const labels = [...layout.querySelectorAll<HTMLInputElement>("input[type='range']")].map(
      (input) => input.getAttribute("aria-label"),
    );
    expect(labels).toEqual([
      "Writing text size",
      "Interface size",
      "Writing page width",
      "Corner rounding",
    ]);
    expect(layout.textContent).toContain("Corner rounding: 100%");
    expect(layout.textContent).not.toContain("Line spacing");
    expect(layout.querySelectorAll(".settings-layout-grid > .field")).toHaveLength(4);

    const overrides = sections[2]!;
    expect(
      [...overrides.querySelectorAll(".settings-grid > .field > .field-label")].map(
        (label) => label.textContent,
      ),
    ).toEqual(["Wiki font", "Heading font", "Writing font", "UI font"]);
    expect(overrides.querySelector(".color-picker")).toBeNull();

    const page = sections[3]!;
    expect(page.textContent).not.toContain("The manuscript page");
    expect(page.querySelector('[data-testid="writing-preview"]')).not.toBeNull();
    expect(page.querySelector(".writing-preview-layout")).not.toBeNull();
    const controls = page.querySelector<HTMLElement>(".writing-page-controls")!;
    const children = [...controls.children];
    expect(children[0]!.textContent).toContain("Paragraphs");
    expect(children[1]!.querySelector('input[aria-label="Line spacing"]')).not.toBeNull();
    expect(children[1]!.textContent).toContain(
      "The space from one line to the next, as a multiple of the text size.",
    );
    expect(children[2]!.textContent).toBe("Reset page");
    expect(pageButton("Reset page")).toBeTruthy();
  });

  it("previews the theme font in each picker's category font", async () => {
    const closedFont = (label: string) =>
      fontButton(label).querySelector<HTMLElement>(".truncate")!;
    expect(closedFont("UI font").style.fontFamily).toContain("Inter");
    expect(closedFont("Heading font").style.fontFamily).toContain("Libertinus Serif");
    expect(closedFont("Heading font").style.fontWeight).toBe("400");
    expect(closedFont("Writing font").style.fontFamily).toContain("Source Serif 4");
    expect(closedFont("Wiki font").style.fontFamily).toContain("Inter");
    expect(closedFont("Wiki font").style.fontFamily).not.toContain("Source Serif 4");
    expect(fontButton("Heading font").textContent).toContain("The theme font");

    act(() => fontButton("Heading font").click());
    const ownOption = () => {
      const options = [...document.querySelectorAll<HTMLElement>(".font-select-option")];
      return options.find((option) => option.textContent?.includes("The theme font"))!;
    };
    expect(ownOption().style.fontFamily).toContain("Libertinus Serif");
    expect(ownOption().style.fontWeight).toBe("400");
    const georgia = [...document.querySelectorAll<HTMLButtonElement>(".font-select-option")].find(
      (option) => option.textContent?.includes("Georgia"),
    )!;
    expect(georgia.style.fontFamily).toContain("Georgia");
    await act(async () => georgia.click());

    expect(closedFont("UI font").style.fontFamily).toContain("Inter");
    expect(closedFont("Wiki font").style.fontFamily).toContain("Inter");
    expect(closedFont("Writing font").style.fontFamily).toContain("Source Serif 4");

    act(() => fontButton("Heading font").click());
    expect(ownOption().style.fontFamily).toContain("Libertinus Serif");
  });

  it("saves the manuscript controls and resets the page after confirmation", async () => {
    act(() => {
      useSettings.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          appearance: { ...DEFAULT_SETTINGS.appearance, theme: "parchment" },
        },
      });
    });
    await setRange("Writing text size", "1.2");
    await setRange("Interface size", "1.1");
    await chooseFont("Writing font", "Georgia");
    await setRange("Line spacing", "2.2");
    await setRange("Writing page width", "36");
    await setRange("Corner rounding", "1.5");
    await setAccent("#3366cc");
    await chooseFont("Heading font", "Garamond");
    const indents = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "First-line indents",
    )!;
    await act(async () => indents.click());

    let editor = useSettings.getState().settings.editor;
    expect(editor.writingFont).toBe("georgia");
    expect(editor.lineSpacing).toBe(2.2);
    expect(editor.pageWidth).toBe(36);
    expect(editor.paragraphStyle).toBe("indented");
    const both = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "Both",
    )!;
    await act(async () => both.click());
    editor = useSettings.getState().settings.editor;
    expect(editor.paragraphStyle).toBe("both");
    expect(host.textContent).toContain("Line spacing: 2.20");
    expect(host.textContent).toContain("Writing page width: 36 em");
    expect(useSettings.getState().settings.appearance.overrides.rounding).toBe(1.5);
    expect(host.textContent).toContain("Corner rounding: 150%");

    await act(async () => pageButton("Reset page").click());
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
    expect(dialog.querySelector(".dialog-title")?.textContent).toBe("Reset page?");
    expect(dialog.textContent).toContain(
      "This resets the accent color, surface color, corner rounding, font overrides, line spacing, paragraph style and writing page width.",
    );
    await act(async () =>
      [...dialog.querySelectorAll<HTMLButtonElement>("button")]
        .find((button) => button.textContent === "Cancel")!
        .click(),
    );
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    editor = useSettings.getState().settings.editor;
    expect(editor.writingFont).toBe("georgia");
    expect(editor.lineSpacing).toBe(2.2);
    expect(editor.pageWidth).toBe(36);
    expect(editor.paragraphStyle).toBe("both");
    expect(useSettings.getState().settings.appearance.overrides.accentColor).toBe("#3366cc");

    await act(async () => pageButton("Reset page").click());
    const open = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
    await act(async () =>
      [...open.querySelectorAll<HTMLButtonElement>("button")]
        .find((button) => button.textContent === "Reset page")!
        .click(),
    );
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    const settings = useSettings.getState().settings;
    expect(settings.appearance.overrides).toEqual({
      wikiFont: "",
      headingFont: "",
      accentColor: "",
      surfaceColor: "",
      rounding: "",
      uiFont: "",
    });
    expect(document.documentElement.style.getPropertyValue("--radius-scale")).toBe("1");
    expect(settings.editor.writingFont).toBe("");
    expect(settings.editor.writingFontInWiki).toBe(false);
    expect(settings.editor.paragraphStyle).toBe("spaced");
    expect(settings.editor.lineSpacing).toBe(1.75);
    expect(settings.editor.pageWidth).toBe(48);
    expect(settings.appearance.theme).toBe("parchment");
    expect(settings.appearance.mode).toBe(DEFAULT_SETTINGS.appearance.mode);
    expect(settings.appearance.contentScale).toBe(1.2);
    expect(settings.appearance.uiScale).toBe(1.1);
  });

  it("resets every appearance slider to its default on right-click", async () => {
    await setRange("Writing text size", "1.2");
    await setRange("Interface size", "1.1");
    await setRange("Line spacing", "2.2");
    await setRange("Writing page width", "36");
    await setRange("Corner rounding", "1.8");
    const contextMenu = (label: string) => {
      const slider = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      act(() => slider.dispatchEvent(event));
      expect(event.defaultPrevented).toBe(true);
    };

    contextMenu("Writing text size");
    contextMenu("Interface size");
    contextMenu("Line spacing");
    contextMenu("Writing page width");
    contextMenu("Corner rounding");

    const settings = useSettings.getState().settings;
    expect(settings.appearance.contentScale).toBe(1);
    expect(settings.appearance.uiScale).toBe(1);
    expect(settings.editor.lineSpacing).toBe(1.75);
    expect(settings.editor.pageWidth).toBe(48);
    expect(settings.appearance.overrides.rounding).toBe("");
    expect(document.documentElement.style.getPropertyValue("--radius-scale")).toBe("1");
    expect(host.textContent).toContain("Writing text size: 100%");
    expect(host.textContent).toContain("Interface size: 100%");
    expect(host.textContent).toContain("Line spacing: 1.75");
    expect(host.textContent).toContain("Writing page width: 48 em");
    expect(host.textContent).toContain("Corner rounding: 100%");
  });

  it("applies theme rounding and returns to it when the slider is reset", async () => {
    const custom = parseCustomTheme(
      "rounded.toml",
      `name = "Rounded"\ndescription = "Rounded theme"\nrounding = 1.5\n[dark]\naccent = "#3366cc"\nsurface = "#1a1f25"\n`,
    )!;
    act(() => {
      useThemes.setState({ custom: [custom], loaded: true });
      useSettings.getState().hydrate({ appearance: { theme: "custom:rounded" } });
    });
    const root = document.documentElement;
    expect(root.style.getPropertyValue("--radius-scale")).toBe("1.5");
    expect(host.textContent).toContain("Corner rounding: 150%");

    await setRange("Corner rounding", "0");
    expect(useSettings.getState().settings.appearance.overrides.rounding).toBe(0);
    expect(root.style.getPropertyValue("--radius-scale")).toBe("0");
    expect(host.textContent).toContain("Corner rounding: 0%");

    await setRange("Corner rounding", "2");
    expect(useSettings.getState().settings.appearance.overrides.rounding).toBe(2);
    expect(root.style.getPropertyValue("--radius-scale")).toBe("2");
    expect(host.textContent).toContain("Corner rounding: 200%");

    const slider = host.querySelector<HTMLInputElement>('input[aria-label="Corner rounding"]')!;
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    act(() => slider.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(useSettings.getState().settings.appearance.overrides.rounding).toBe("");
    expect(root.style.getPropertyValue("--radius-scale")).toBe("1.5");
    expect(host.textContent).toContain("Corner rounding: 150%");
  });

  it("saves each font override and applies it to the root", async () => {
    await chooseFont("Wiki font", "OpenDyslexic");
    await chooseFont("Heading font", "EB Garamond");
    await chooseFont("UI font", "Georgia");

    const overrides = useSettings.getState().settings.appearance.overrides;
    expect(overrides).toEqual({
      wikiFont: "opendyslexic",
      headingFont: "eb-garamond",
      accentColor: "",
      surfaceColor: "",
      rounding: "",
      uiFont: "georgia",
    });
    const style = document.documentElement.style;
    expect(style.getPropertyValue("--article-font")).toContain("OpenDyslexic");
    expect(style.getPropertyValue("--font-heading")).toContain("EB Garamond");
    expect(style.getPropertyValue("--font-ui")).toContain("Georgia");
    expect(api.settings.update).toHaveBeenCalledWith({
      appearance: { overrides: { uiFont: "georgia" } },
    });
  });

  it("saves the accent color and resets it and the other overrides", async () => {
    await setAccent("#3366cc");
    expect(useSettings.getState().settings.appearance.overrides.accentColor).toBe("#3366cc");
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe("#3366cc");
    expect(document.documentElement.style.getPropertyValue("--link")).toMatch(/^#[0-9a-f]{6}$/);
    expect(document.documentElement.style.getPropertyValue("--link-hover")).toMatch(
      /^#[0-9a-f]{6}$/,
    );
    expect(document.documentElement.style.getPropertyValue("--selection")).toMatch(
      /^#[0-9a-f]{6}$/,
    );
    expect(document.documentElement.style.getPropertyValue("--accent-control")).toMatch(
      /^#[0-9a-f]{6}$/,
    );
    expect(document.documentElement.style.getPropertyValue("--checkbox-tick")).toContain(
      "data:image/svg+xml",
    );
    expect(document.documentElement.dataset.accent).toBe("custom");

    const resetColor = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "Use theme",
    )!;
    expect(resetColor.disabled).toBe(false);
    await act(async () => resetColor.click());
    expect(useSettings.getState().settings.appearance.overrides.accentColor).toBe("");
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe("#6d8fe0");
    expect(document.documentElement.style.getPropertyValue("--link")).toBe("#88a3e8");
    expect(document.documentElement.style.getPropertyValue("--link-hover")).toBe("#b0c3f2");
    expect(document.documentElement.style.getPropertyValue("--selection")).toBe("#2f4a80");
    expect(document.documentElement.style.getPropertyValue("--accent-control")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--checkbox-tick")).toBe("");
    expect(document.documentElement.dataset.accent).toBeUndefined();
    expect(resetColor.disabled).toBe(true);

    await setRange("Corner rounding", "2");
    expect(useSettings.getState().settings.appearance.overrides.rounding).toBe(2);
    expect(document.documentElement.style.getPropertyValue("--radius-scale")).toBe("2");

    await chooseFont("Heading font", "Georgia");
    const resetAll = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "Reset theme overrides",
    )!;
    await act(async () => resetAll.click());
    expect(useSettings.getState().settings.appearance.overrides).toEqual({
      wikiFont: "",
      headingFont: "",
      accentColor: "",
      surfaceColor: "",
      rounding: "",
      uiFont: "",
    });
    expect(document.documentElement.style.getPropertyValue("--font-heading")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--radius-scale")).toBe("1");
  });

  it("saves the surface color and resets it", async () => {
    await setSurface("#ff0000");
    expect(useSettings.getState().settings.appearance.overrides.surfaceColor).toBe("#ff0000");
    expect(document.documentElement.style.getPropertyValue("--surface")).not.toBe("#1a1f25");
    const resetSurface = [...host.querySelectorAll<HTMLButtonElement>("button")].filter(
      (button) => button.textContent === "Use theme",
    )[1]!;
    expect(resetSurface.disabled).toBe(false);
    await act(async () => resetSurface.click());
    expect(useSettings.getState().settings.appearance.overrides.surfaceColor).toBe("");
    expect(document.documentElement.style.getPropertyValue("--surface")).toBe("#1a1f25");
  });

  it("shows the active theme surface until a surface override is picked", async () => {
    const trigger = () =>
      host.querySelector<HTMLButtonElement>(
        '[data-testid="theme-surface-color"] .color-picker-trigger',
      )!;
    expect(trigger().style.background).toBe("rgb(26, 31, 37)");

    await setAccent("#ff0000");
    expect(trigger().style.background).toBe("rgb(26, 31, 37)");

    await setSurface("#00ff00");
    expect(trigger().style.background).toBe("rgb(0, 255, 0)");

    const resetSurface = [...host.querySelectorAll<HTMLButtonElement>("button")].filter(
      (button) => button.textContent === "Use theme",
    )[1]!;
    await act(async () => resetSurface.click());
    expect(trigger().style.background).toBe("rgb(26, 31, 37)");

    const light = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "Light",
    )!;
    await act(async () => light.click());
    expect(trigger().style.background).toBe("rgb(248, 249, 250)");
  });

  it("starts theme card names and descriptions at the top of every card", () => {
    const base = readFileSync(resolve(process.cwd(), "src/styles/base.scss"), "utf8");
    const card = /\.theme-card\s*\{([^}]*)\}/.exec(base)?.[1] ?? "";
    expect(card).toMatch(/align-content:\s*start/);
    expect(card).toMatch(/align-items:\s*start/);
  });

  it("keeps Settings headings and text independent of the writing text size", () => {
    const base = readFileSync(resolve(process.cwd(), "src/styles/base.scss"), "utf8");
    expect(base).not.toContain("--content-scale");
    const title = /\.view-title\s*\{([^}]*)\}/.exec(base)?.[1] ?? "";
    expect(title).toMatch(/font-size:\s*1\.875rem/);
    const prose = readFileSync(resolve(process.cwd(), "src/styles/prose.scss"), "utf8");
    expect(prose).toContain("calc(16px * var(--content-scale))");
    const write = readFileSync(resolve(process.cwd(), "src/styles/write.scss"), "utf8");
    expect(write).toContain("calc(18px * var(--content-scale))");
  });

  it("shows custom themes and disables bad ones with a reason", async () => {
    const good = parseCustomTheme(
      "good.toml",
      'name = "Good"\ndescription = "Good theme"\n[dark]\naccent = "#3366cc"\nsurface = "#1a1f25"\n',
    )!;
    const bad = parseCustomTheme(
      "bad.toml",
      'name = "Bad"\ndescription = "Bad theme"\n[dark]\naccent = "red"\n',
    )!;
    act(() => useThemes.setState({ custom: [good, bad], loaded: true }));
    expect(host.textContent).toContain("Custom");
    const goodButton = [...host.querySelectorAll<HTMLButtonElement>(".theme-card")].find((button) =>
      button.textContent?.includes("Good"),
    )!;
    expect(goodButton.disabled).toBe(false);
    await act(async () => goodButton.click());
    expect(useSettings.getState().settings.appearance.theme).toBe("custom:good");
    const badButton = [...host.querySelectorAll<HTMLButtonElement>(".theme-card")].find((button) =>
      button.textContent?.includes("Bad"),
    )!;
    expect(badButton.disabled).toBe(true);
    expect(badButton.textContent).toContain("Invalid color: accent");
  });

  it("reloads the themes folder from the Theme heading button", async () => {
    api.themes.list.mockResolvedValue({
      folder: "/tmp/themes",
      files: [
        {
          file: "reloaded.toml",
          text: 'name = "Reloaded"\ndescription = "Reloaded theme"\n[dark]\naccent = "#3366cc"\nsurface = "#1a1f25"\n',
        },
      ],
    });
    const reload = host.querySelector<HTMLButtonElement>(".theme-reload")!;
    await act(async () => reload.click());
    expect(api.themes.list).toHaveBeenCalled();
    expect(useThemes.getState().custom.map((theme) => theme.name)).toEqual(["Reloaded"]);
    expect(host.textContent).toContain("Reloaded");
  });

  it("opens the themes folder from the Theme heading button", async () => {
    const open = host.querySelector<HTMLButtonElement>(".theme-open-folder")!;
    expect(open.title).toBe("Open themes folder");
    expect(open.querySelector("svg")).not.toBeNull();
    expect(open.parentElement?.querySelector(".theme-reload")).not.toBeNull();
    await act(async () => open.click());
    expect(api.themes.openFolder).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".toast-error")).toBeNull();
  });

  it("shows a short message when the themes folder cannot be opened", async () => {
    api.themes.openFolder.mockRejectedValueOnce(new Error("No file browser is available."));
    const open = host.querySelector<HTMLButtonElement>(".theme-open-folder")!;
    await act(async () => open.click());
    const message = host.querySelector<HTMLElement>(".toast-error");
    expect(message?.textContent).toContain("Could not open the themes folder.");
    expect(message?.textContent).not.toContain("No file browser");
  });
});
