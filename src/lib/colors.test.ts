import { describe, expect, it } from "vitest";

import {
  accentColors,
  checkboxTick,
  COVER_COLORS,
  coverColorValue,
  coverPalette,
  hexToHsv,
  hsvToHex,
  isHexColor,
  LINK_BACKGROUNDS,
  linkColors,
  normalizeHex,
  SELECTION_LUMINANCE,
  selectionColor,
} from "./colors";
import { builtinThemes } from "./themes";
import { contrast, luminance } from "./themeContrast";

describe("hex colors", () => {
  it("accepts six digits with or without the hash", () => {
    expect(normalizeHex("#3366CC")).toBe("#3366cc");
    expect(normalizeHex("3366cc")).toBe("#3366cc");
  });

  it("rejects anything that is not a color", () => {
    expect(normalizeHex("red")).toBeNull();
    expect(normalizeHex("#abc")).toBeNull();
    expect(normalizeHex("#12345")).toBeNull();
    expect(normalizeHex("url(evil)")).toBeNull();
    expect(isHexColor("#3366cc")).toBe(true);
    expect(isHexColor("#abc")).toBe(false);
  });

  it("keeps only real colors for a cover", () => {
    expect(coverColorValue("#abc")).toBeUndefined();
    expect(coverColorValue("warning")).toBeUndefined();
    expect(coverColorValue("")).toBeUndefined();
  });

  it("offers seven distinct cover presets across the color range", () => {
    expect(COVER_COLORS).toHaveLength(7);
    expect(new Set(COVER_COLORS).size).toBe(7);
    for (const color of COVER_COLORS) expect(isHexColor(color)).toBe(true);
    const hues = COVER_COLORS.map((color) => hexToHsv(color).h);
    expect(Math.min(...hues)).toBeLessThan(20);
    expect(Math.max(...hues) - Math.min(...hues)).toBeGreaterThan(240);
  });

  it("puts the accent color ahead of the seven presets", () => {
    const palette = coverPalette();
    expect(palette).toHaveLength(8);
    expect(palette.slice(1)).toEqual([...COVER_COLORS]);
  });
});

describe("accent colors", () => {
  it("returns nothing for an empty or invalid override", () => {
    expect(accentColors("")).toBeNull();
    expect(accentColors("red")).toBeNull();
    expect(accentColors("#abc")).toBeNull();
    expect(accentColors(null)).toBeNull();
  });

  it("gives a hover shade and text that reads on the accent", () => {
    const dark = accentColors("3366CC")!;
    expect(dark.accent).toBe("#3366cc");
    expect(dark.hover).toMatch(/^#[0-9a-f]{6}$/);
    expect(dark.hover).not.toBe(dark.accent);
    expect(dark.text).toBe("#ffffff");
    expect(accentColors("#ffe14d")!.text).toBe("#000000");
  });

  it("draws the checkbox tick in the accent text color", () => {
    expect(checkboxTick("#ffffff")).toContain("stroke='%23ffffff'");
    expect(checkboxTick("#000000")).toContain("stroke='%23000000'");
    expect(checkboxTick("not a color")).toContain("stroke='%23ffffff'");
  });

  it("keeps accent text and hover contrast readable for dark and bright accents", () => {
    for (const accent of ["#000000", "#1e293b", "#3366cc", "#c026d3", "#ffe14d", "#ffffff"]) {
      const colors = accentColors(accent)!;
      expect(contrast(colors.text, colors.accent), `${accent} text`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colors.text, colors.hover), `${accent} hover`).toBeGreaterThanOrEqual(4.5);
      expect(colors.hover).not.toBe(colors.accent);
    }
  });
});

describe("selection colors for a custom accent", () => {
  it("returns nothing for an empty or invalid accent", () => {
    expect(selectionColor("", "dark")).toBeNull();
    expect(selectionColor("red", "light")).toBeNull();
    expect(selectionColor(null, "dark")).toBeNull();
  });

  it.each(["dark", "light"] as const)(
    "keeps selected text readable in %s mode for dark and bright accents",
    (mode) => {
      const text = mode === "dark" ? "#ece1cc" : "#202122";
      for (const accent of ["#000000", "#1e293b", "#3366cc", "#c026d3", "#ffe14d", "#ffffff"]) {
        const selection = selectionColor(accent, mode)!;
        expect(selection).toMatch(/^#[0-9a-f]{6}$/);
        expect(contrast(selection, text), `${accent} selection`).toBeGreaterThanOrEqual(4.5);
        const lum = luminance(selection);
        expect(lum).toBeGreaterThanOrEqual(SELECTION_LUMINANCE[mode].min);
        expect(lum).toBeLessThanOrEqual(SELECTION_LUMINANCE[mode].max);
      }
    },
  );

  it("reaches the high contrast target in both modes", () => {
    for (const accent of ["#000000", "#3366cc", "#ffe14d", "#ffffff"]) {
      expect(contrast(selectionColor(accent, "dark", 7)!, "#ffffff")).toBeGreaterThanOrEqual(7);
      expect(contrast(selectionColor(accent, "light", 7)!, "#000000")).toBeGreaterThanOrEqual(7);
    }
  });
});

describe("link colors for a custom accent", () => {
  it("returns nothing for an empty or invalid accent", () => {
    expect(linkColors("", "dark")).toBeNull();
    expect(linkColors("red", "light")).toBeNull();
    expect(linkColors(null, "dark")).toBeNull();
  });

  it.each(["dark", "light"] as const)(
    "keeps links readable in %s mode on every kind of surface",
    (mode) => {
      for (const accent of ["#3366cc", "#ffe14d", "#16a34a", "#b91c1c", "#000000", "#ffffff"]) {
        const links = linkColors(accent, mode)!;
        expect(links.link).toMatch(/^#[0-9a-f]{6}$/);
        expect(links.linkHover).toMatch(/^#[0-9a-f]{6}$/);
        expect(contrast(links.link, LINK_BACKGROUNDS[mode])).toBeGreaterThanOrEqual(4.5);
        expect(contrast(links.linkHover, LINK_BACKGROUNDS[mode])).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it("moves the link toward readable contrast and the hover further", () => {
    const dark = linkColors("#3366cc", "dark")!;
    expect(dark.link).not.toBe("#3366cc");
    expect(luminance(dark.link)).toBeGreaterThan(luminance("#3366cc"));
    expect(luminance(dark.linkHover)).toBeGreaterThan(luminance(dark.link));

    const light = linkColors("#3366cc", "light")!;
    expect(light.link).not.toBe("#3366cc");
    expect(luminance(light.link)).toBeLessThan(luminance("#3366cc"));
    expect(luminance(light.linkHover)).toBeLessThan(luminance(light.link));
  });

  it("meets each built-in theme's contrast rule on all its link surfaces", () => {
    let checked = 0;
    for (const theme of builtinThemes) {
      for (const mode of ["dark", "light"] as const) {
        const tokens = theme.tokens[mode];
        const minimum = theme.id === "contrast" ? 7 : 4.5;
        const surfaces = ["--bg", "--bg-sunken", "--surface", "--surface-2", "--infobox-bg"].map(
          (name) => tokens[name as keyof typeof tokens],
        );
        const links = linkColors(tokens["--accent"], mode, minimum, surfaces)!;
        for (const surface of surfaces) {
          expect(contrast(links.link, surface), `${theme.id} ${mode}: link`).toBeGreaterThanOrEqual(
            minimum,
          );
          expect(
            contrast(links.linkHover, surface),
            `${theme.id} ${mode}: hover`,
          ).toBeGreaterThanOrEqual(minimum);
        }
        checked += 1;
      }
    }
    expect(checked).toBe(14);
  });
});

describe("hsv colors", () => {
  it("turns a hex color into hue, saturation and brightness", () => {
    expect(hexToHsv("#ff0000")).toEqual({ h: 0, s: 1, v: 1 });
    expect(hexToHsv("#00ff00")).toEqual({ h: 120, s: 1, v: 1 });
    expect(hexToHsv("#0000ff")).toEqual({ h: 240, s: 1, v: 1 });
    expect(hexToHsv("#ffffff")).toEqual({ h: 0, s: 0, v: 1 });
    expect(hexToHsv("#000000")).toEqual({ h: 0, s: 0, v: 0 });
    expect(hexToHsv("not a color")).toEqual({ h: 0, s: 0, v: 0 });
    expect(hsvToHex({ h: 210, s: 0.75, v: 0.8 })).toBe("#3380cc");
  });

  it("round-trips the colors a picker emits", () => {
    for (const hex of ["#3366cc", "#abcdef", "#010203", "#ff00ff", "#808080"]) {
      expect(hsvToHex(hexToHsv(hex))).toBe(hex);
    }
  });

  it("wraps hue and keeps saturation and brightness in range", () => {
    expect(hsvToHex({ h: 360, s: 1, v: 1 })).toBe("#ff0000");
    expect(hsvToHex({ h: -120, s: 2, v: 1 })).toBe("#0000ff");
    expect(hsvToHex({ h: 0, s: -1, v: 2 })).toBe("#ffffff");
  });
});
