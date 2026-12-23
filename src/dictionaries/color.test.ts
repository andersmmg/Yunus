import { describe, expect, it } from "vitest";

import { contrast, luminance } from "../lib/themeContrast";
import { readableColor, safeColorToHex } from "./color";

describe("dictionary colours", () => {
  it("lightens a dark colour against a dark panel", () => {
    const color = readableColor("navy", "#1e1e1e")!;
    expect(contrast(color, "#1e1e1e")).toBeGreaterThanOrEqual(4.5);
    expect(luminance(color)).toBeGreaterThan(luminance("#000080"));
  });

  it("keeps safe light-theme colours readable", () => {
    const navy = readableColor("navy", "#ffffff")!;
    expect(contrast(navy, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(navy).toBe("#000080");
    const pale = readableColor("lightyellow", "#ffffff")!;
    expect(contrast(pale, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(luminance(pale)).toBeLessThan(luminance("#ffffe0"));
  });

  it("drops unsafe colour values", () => {
    expect(readableColor("url(javascript:alert(1))", "#1e1e1e")).toBeNull();
    expect(readableColor("red; background:url(x)", "#1e1e1e")).toBeNull();
    expect(safeColorToHex("#zzzzzz")).toBeNull();
    expect(safeColorToHex("darkred")).toBe("#8b0000");
  });
});
