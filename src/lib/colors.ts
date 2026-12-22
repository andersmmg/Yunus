/**
 * Colors a book's cover can take, and the hex helpers the color picker shares.
 */

import { contrast, luminance } from "./themeContrast";

export const COVER_COLORS = [
  "#b91c1c",
  "#ea580c",
  "#ca8a04",
  "#16a34a",
  "#0d9488",
  "#2563eb",
  "#7c3aed",
] as const;

/** Whether this is a six-digit hex color, with the leading # */
export function isHexColor(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value);
}

/**
 * Normalize to a six-digit hex color
 */
export function normalizeHex(value: string): string | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  return match ? `#${match[1]!.toLowerCase()}` : null;
}

export interface HsvColor {
  /** Hue in degrees, 0 to 359 */
  h: number;
  /** Saturation, 0 to 1 */
  s: number;
  /** Brightness, 0 to 1 */
  v: number;
}

/** Hue, saturation and brightness for a hex color */
export function hexToHsv(hex: string): HsvColor {
  const value = normalizeHex(hex) ?? "#000000";
  const r = parseInt(value.slice(1, 3), 16) / 255;
  const g = parseInt(value.slice(3, 5), 16) / 255;
  const b = parseInt(value.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const span = max - min;
  let h = 0;
  if (span !== 0) {
    if (max === r) h = ((g - b) / span) % 6;
    else if (max === g) h = (b - r) / span + 2;
    else h = (r - g) / span + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : span / max, v: max };
}

/** The six-digit hex for an HSV color. Hue wraps, and saturation and brightness are clamped. */
export function hsvToHex(hsv: HsvColor): string {
  const h = ((hsv.h % 360) + 360) % 360;
  const s = Math.min(1, Math.max(0, hsv.s));
  const v = Math.min(1, Math.max(0, hsv.v));
  const chroma = v * s;
  const second = chroma * (1 - Math.abs(((h / 60) % 2) - 1));
  const offset = v - chroma;
  const sector = Math.floor(h / 60) % 6;
  const sectors: ReadonlyArray<readonly [number, number, number]> = [
    [chroma, second, 0],
    [second, chroma, 0],
    [0, chroma, second],
    [0, second, chroma],
    [second, 0, chroma],
    [chroma, 0, second],
  ];
  const [r, g, b] = sectors[sector]!;
  const part = (n: number) =>
    Math.round((n + offset) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

/** The hex a CSS color resolves to, for a theme token or any other CSS color. */
export function cssColorToHex(value: string): string {
  if (isHexColor(value)) return value;
  if (typeof document === "undefined") return "#3366cc";
  const probe = document.createElement("span");
  probe.style.display = "none";
  probe.style.color = value;
  document.body.appendChild(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  const parts = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
  if (!parts) return "#3366cc";
  return `#${parts
    .slice(1, 4)
    .map((part) => Number(part).toString(16).padStart(2, "0"))
    .join("")}`;
}

export interface AccentColors {
  accent: string;
  hover: string;
  text: string;
}

/** Mixes two hex colors in sRGB, like CSS color-mix. */
export function mixHex(from: string, to: string, share: number): string {
  return `#${[1, 3, 5]
    .map((start) => {
      const a = parseInt(from.slice(start, start + 2), 16);
      const b = parseInt(to.slice(start, start + 2), 16);
      return Math.round(a * (1 - share) + b * share)
        .toString(16)
        .padStart(2, "0");
    })
    .join("")}`;
}

/**
 * The hardest surface for links to read on in each mode: the lightest surface-2 in dark
 * themes, and the darkest surface-2 in light themes. themes.test.ts tests every surface.
 */
export const LINK_BACKGROUNDS = { dark: "#32291e", light: "#e9dbbc" } as const;

export interface LinkColors {
  link: string;
  linkHover: string;
}

/**
 * Derives readable link colors from a custom accent.
 */
export function linkColors(
  value: unknown,
  mode: "dark" | "light",
  minimum = 4.5,
  backgrounds?: readonly string[],
): LinkColors | null {
  const accent = typeof value === "string" ? normalizeHex(value) : null;
  if (!accent) return null;
  const toward = mode === "dark" ? "#ffffff" : "#000000";
  const surfaces = backgrounds && backgrounds.length > 0 ? backgrounds : [LINK_BACKGROUNDS[mode]];
  const readable = (candidate: string) =>
    surfaces.every((background) => contrast(candidate, background) >= minimum);
  let link = accent;
  for (let step = 0; step <= 200; step++) {
    const candidate = mixHex(accent, toward, step / 200);
    link = candidate;
    if (readable(candidate)) break;
  }
  let linkHover = mixHex(link, toward, 0.16);
  for (let step = 16; step <= 200; step++) {
    const candidate = mixHex(link, toward, step / 200);
    linkHover = candidate;
    if (readable(candidate)) break;
  }
  return { link, linkHover };
}

/**
 * The colors an accent override sets, or null when it is empty or not a color.
 */
export function accentColors(value: unknown): AccentColors | null {
  const accent = typeof value === "string" ? normalizeHex(value) : null;
  if (!accent) return null;
  const text = contrast(accent, "#000000") >= contrast(accent, "#ffffff") ? "#000000" : "#ffffff";
  const toward = text === "#000000" ? "#ffffff" : "#000000";
  let hover = mixHex(accent, toward, 0.14);
  if (hover === accent) {
    const other = mixHex(accent, text, 0.08);
    if (contrast(other, text) >= 4.5) hover = other;
  }
  return { accent, hover, text };
}

/**
 * The background that selected text and rows use, by mode.
 */
export const SELECTION_LUMINANCE = {
  dark: { min: 0.055, max: 0.12 },
  light: { min: 0.45, max: 0.65 },
} as const;

/** The checkbox tick image in the text color that reads on the accent. */
export function checkboxTick(textColor: string): string {
  const color = (normalizeHex(textColor) ?? "#ffffff").slice(1);
  return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3.6 8.5 6.6 11.4 12.4 4.9' fill='none' stroke='%23${color}' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`;
}

/**
 * A selection background derived from a custom accent. Dark mode keeps it deep enough for
 * light text, and light mode keeps it pale enough for dark text. Hue comes from the accent.
 */
export function selectionColor(
  value: unknown,
  mode: "dark" | "light",
  minimum = 4.5,
  text?: string,
): string | null {
  const accent = typeof value === "string" ? normalizeHex(value) : null;
  if (!accent) return null;
  const range = SELECTION_LUMINANCE[mode];
  const max = mode === "dark" && minimum >= 7 ? Math.min(range.max, 0.09) : range.max;
  const lum = luminance(accent);
  let selection = accent;
  if (lum < range.min || lum > max) {
    const darker = lum > max;
    const toward = darker ? "#000000" : "#ffffff";
    selection = toward;
    for (let step = 1; step <= 200; step++) {
      const candidate = mixHex(accent, toward, step / 200);
      const candidateLum = luminance(candidate);
      if (darker ? candidateLum <= max : candidateLum >= range.min) {
        selection = candidate;
        break;
      }
    }
  }
  if (text && contrast(selection, text) < minimum) {
    const toward = luminance(text) > 0.5 ? "#000000" : "#ffffff";
    for (let step = 1; step <= 200; step++) {
      const candidate = mixHex(selection, toward, step / 200);
      if (contrast(candidate, text) >= minimum) {
        selection = candidate;
        break;
      }
    }
  }
  return selection;
}

// Gets the theme accent to use as default color
export function accentColor(): string {
  return cssColorToHex("var(--accent)");
}

export function coverPalette(): string[] {
  return [accentColor(), ...COVER_COLORS];
}

export function coverColorValue(token: string | undefined): string | undefined {
  return token ? (normalizeHex(token) ?? undefined) : undefined;
}
