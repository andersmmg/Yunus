import { describe, expect, it } from "vitest";

import {
  DEFAULT_SETTINGS,
  DEFAULT_THEME_OVERRIDES,
  fontStack,
  LINE_SPACING,
  PAGE_WIDTH,
  resolveThemeOverrides,
  ROUNDING,
  THEMES,
  withDefaults,
  WRITING_FONTS,
  writingStyle,
} from "./settings";

describe("writing style", () => {
  it("leaves the font to the theme until one is chosen", () => {
    expect(writingStyle(DEFAULT_SETTINGS.editor)).toEqual({
      font: null,
      lineHeight: String(LINE_SPACING.standard),
      pageWidth: `${PAGE_WIDTH.standard}em`,
      paragraphs: "spaced",
    });
  });

  it("turns choices into CSS values", () => {
    expect(
      writingStyle({
        writingFont: "opendyslexic",
        lineSpacing: 2.2,
        pageWidth: 36,
        paragraphStyle: "indented",
      }),
    ).toEqual({
      font: "'OpenDyslexic', 'Comic Sans MS', sans-serif",
      lineHeight: "2.2",
      pageWidth: "36em",
      paragraphs: "indented",
    });
    expect(writingStyle({ paragraphStyle: "both" }).paragraphs).toBe("both");
  });

  it("copes with anything a hand-edited settings file could hold", () => {
    expect(
      writingStyle({
        writingFont: "no such font",
        lineSpacing: "wide",
        pageWidth: null,
        paragraphStyle: "zigzag",
      }),
    ).toEqual({
      font: null,
      lineHeight: String(LINE_SPACING.standard),
      pageWidth: `${PAGE_WIDTH.standard}em`,
      paragraphs: "spaced",
    });
    expect(writingStyle({ lineSpacing: 99, pageWidth: -5 })).toMatchObject({
      lineHeight: String(LINE_SPACING.max),
      pageWidth: `${PAGE_WIDTH.min}em`,
    });
    expect(writingStyle({ lineSpacing: Number.NaN }).lineHeight).toBe(
      String(LINE_SPACING.standard),
    );
  });

  it("lists each font once, ending in a generic family for when one is missing", () => {
    expect(new Set(WRITING_FONTS.map((f) => f.id)).size).toBe(WRITING_FONTS.length);
    for (const font of WRITING_FONTS) expect(font.stack).toMatch(/(serif|sans-serif|monospace)$/);
    const bundled = WRITING_FONTS.filter((f) => f.source === "bundled").map((f) => f.id);
    expect(bundled).toContain("opendyslexic");
    expect(bundled).toContain("atkinson");
  });
});

describe("settings from an older version", () => {
  it("gain the new fields, and keep what was set", () => {
    const stored = { editor: { spellcheck: false }, appearance: { theme: "parchment" } };
    const settings = withDefaults(stored, DEFAULT_SETTINGS);
    expect(settings.editor.spellcheck).toBe(false);
    expect(settings.editor.lineSpacing).toBe(LINE_SPACING.standard);
    expect(settings.editor.writingFont).toBe("");
    expect(settings.editor.paragraphStyle).toBe("spaced");
    expect(settings.screenplay.autoContd).toBe(true);
    expect(settings.screenplay.autoNameScenes).toBe(true);
    expect(settings.screenplay.includeIntExt).toBe(false);
    expect(settings.screenplay.capitalizeSentences).toBe(true);
    expect(settings.screenplay.useWritingFont).toBe(false);
    expect(settings.screenplay.keys.enter.action).toBe("action");
    expect(settings.screenplay.keys.tab.action).toBe("character");
    expect(settings.help.guideSeen).toBe(false);
    expect(settings.ai.enabled).toBe(true);
    expect(settings.appearance.theme).toBe("parchment");
    expect(settings.appearance.overrides).toEqual({
      wikiFont: "",
      headingFont: "",
      accentColor: "",
      surfaceColor: "",
      rounding: "",
      uiFont: "",
    });
  });

  it("offer a high contrast theme", () => {
    expect(THEMES.map((t) => t.id)).toContain("contrast");
  });
});

describe("theme overrides", () => {
  it("turns valid font and color choices into CSS values", () => {
    const appearance = {
      ...DEFAULT_SETTINGS.appearance,
      overrides: {
        wikiFont: "georgia",
        headingFont: "eb-garamond",
        accentColor: "#3366cc",
        surfaceColor: "#1e293b",
        rounding: 1.5,
        uiFont: "inter",
      },
    };
    expect(resolveThemeOverrides(appearance, DEFAULT_SETTINGS.editor)).toEqual({
      wikiFont: "Georgia, serif",
      headingFont: "'EB Garamond', Georgia, serif",
      accent: expect.objectContaining({ accent: "#3366cc", text: "#ffffff" }),
      surface: "#1e293b",
      rounding: 1.5,
      uiFont: "'Inter', 'Segoe UI', sans-serif",
    });
    expect(fontStack("no such font")).toBeNull();
  });

  it("ignores unknown stored values and follows the theme", () => {
    const appearance = {
      ...DEFAULT_SETTINGS.appearance,
      overrides: {
        wikiFont: "no such font",
        headingFont: "no such font",
        accentColor: "warning",
        surfaceColor: "warning",
        rounding: Number.NaN,
        uiFont: "no such font",
      },
    };
    expect(resolveThemeOverrides(appearance, DEFAULT_SETTINGS.editor)).toEqual({
      wikiFont: null,
      headingFont: null,
      accent: null,
      surface: null,
      rounding: null,
      uiFont: null,
    });
  });

  it("keeps corner rounding in range and follows the theme when it is empty", () => {
    const appearance = (rounding: number | "") => ({
      ...DEFAULT_SETTINGS.appearance,
      overrides: { ...DEFAULT_THEME_OVERRIDES, rounding },
    });
    expect(resolveThemeOverrides(appearance(""), DEFAULT_SETTINGS.editor).rounding).toBeNull();
    expect(resolveThemeOverrides(appearance(0), DEFAULT_SETTINGS.editor).rounding).toBe(0);
    expect(resolveThemeOverrides(appearance(2), DEFAULT_SETTINGS.editor).rounding).toBe(2);
    expect(resolveThemeOverrides(appearance(99), DEFAULT_SETTINGS.editor).rounding).toBe(
      ROUNDING.max,
    );
    expect(resolveThemeOverrides(appearance(-5), DEFAULT_SETTINGS.editor).rounding).toBe(
      ROUNDING.min,
    );
  });

  it("uses the old wiki font choice until a wiki override is picked", () => {
    const appearance = { ...DEFAULT_SETTINGS.appearance };
    const editor = { ...DEFAULT_SETTINGS.editor, writingFont: "georgia", writingFontInWiki: true };
    expect(resolveThemeOverrides(appearance, editor).wikiFont).toBe("Georgia, serif");
    expect(
      resolveThemeOverrides(
        { ...appearance, overrides: { ...appearance.overrides, wikiFont: "inter" } },
        editor,
      ).wikiFont,
    ).toBe("'Inter', 'Segoe UI', sans-serif");
  });
});
