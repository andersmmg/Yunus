export const SCREENPLAY_KINDS = [
  "sceneHeading",
  "action",
  "character",
  "parenthetical",
  "dialogue",
  "transition",
] as const;

export type ScreenplayKind = (typeof SCREENPLAY_KINDS)[number];

export const SCREENPLAY_LINE_KINDS = [...SCREENPLAY_KINDS, "centered", "pageBreak"] as const;

export type ScreenplayLineKind = (typeof SCREENPLAY_LINE_KINDS)[number];

export const DEFAULT_SCREENPLAY_KIND: ScreenplayKind = "action";

export const TAB_CYCLE = [
  "action",
  "character",
  "dialogue",
  "parenthetical",
  "transition",
] as const;

export type TabKind = (typeof TAB_CYCLE)[number];

export type ScreenplayKeyAction = "enter" | "tab" | "nextTab" | "prevTab";

export type AutoParens = "" | "open" | "close" | "both";

export function cleanAutoParens(value: unknown): AutoParens {
  return value === "open" || value === "close" || value === "both" ? value : "";
}

export interface ScreenplayKeys {
  enter: Record<ScreenplayKind, ScreenplayKind>;
  tab: Record<ScreenplayKind, ScreenplayKind>;
  nextTab: Record<ScreenplayKind, ScreenplayKind>;
  prevTab: Record<ScreenplayKind, ScreenplayKind>;
}

export interface ScreenplayKeysInput {
  enter?: Partial<Record<ScreenplayKind, ScreenplayKind>>;
  tab?: Partial<Record<ScreenplayKind, ScreenplayKind>>;
  nextTab?: Partial<Record<ScreenplayKind, ScreenplayKind>>;
  prevTab?: Partial<Record<ScreenplayKind, ScreenplayKind>>;
}

export const DEFAULT_ENTER_KIND: Record<ScreenplayKind, ScreenplayKind> = {
  sceneHeading: "action",
  action: "action",
  character: "dialogue",
  parenthetical: "dialogue",
  dialogue: "action",
  transition: "sceneHeading",
};

export const DEFAULT_TAB_KIND: Record<ScreenplayKind, ScreenplayKind> = {
  sceneHeading: "action",
  action: "character",
  character: "dialogue",
  dialogue: "parenthetical",
  parenthetical: "transition",
  transition: "action",
};

export const DEFAULT_NEXT_TAB_KIND: Record<ScreenplayKind, ScreenplayKind> = {
  ...DEFAULT_TAB_KIND,
};

export const DEFAULT_PREV_TAB_KIND: Record<ScreenplayKind, ScreenplayKind> = {
  sceneHeading: "action",
  action: "transition",
  character: "action",
  dialogue: "character",
  parenthetical: "dialogue",
  transition: "parenthetical",
};

export function defaultScreenplayKeys(): ScreenplayKeys {
  return {
    enter: { ...DEFAULT_ENTER_KIND },
    tab: { ...DEFAULT_TAB_KIND },
    nextTab: { ...DEFAULT_NEXT_TAB_KIND },
    prevTab: { ...DEFAULT_PREV_TAB_KIND },
  };
}

export const DEFAULT_SCREENPLAY_KEYS: ScreenplayKeys = defaultScreenplayKeys();

export function isScreenplayKind(value: unknown): value is ScreenplayKind {
  return typeof value === "string" && (SCREENPLAY_KINDS as readonly string[]).includes(value);
}

export function cleanKind(value: unknown): ScreenplayKind {
  return isScreenplayKind(value) ? value : DEFAULT_SCREENPLAY_KIND;
}

export function isScreenplayLineKind(value: unknown): value is ScreenplayLineKind {
  return typeof value === "string" && (SCREENPLAY_LINE_KINDS as readonly string[]).includes(value);
}

export function cleanLineKind(value: unknown): ScreenplayLineKind {
  return isScreenplayLineKind(value) ? value : DEFAULT_SCREENPLAY_KIND;
}

function cleanTargetMap(
  value: unknown,
  fallback: Record<ScreenplayKind, ScreenplayKind>,
): Record<ScreenplayKind, ScreenplayKind> {
  const source =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const out = { ...fallback };
  for (const kind of SCREENPLAY_KINDS) {
    const target = source[kind];
    if (isScreenplayKind(target)) out[kind] = target;
  }
  return out;
}

export function cleanScreenplayKeys(value: unknown): ScreenplayKeys {
  const raw =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  return {
    enter: cleanTargetMap(raw.enter, DEFAULT_ENTER_KIND),
    tab: cleanTargetMap(raw.tab, DEFAULT_TAB_KIND),
    nextTab: cleanTargetMap(raw.nextTab, DEFAULT_NEXT_TAB_KIND),
    prevTab: cleanTargetMap(raw.prevTab, DEFAULT_PREV_TAB_KIND),
  };
}

export function enterKind(
  kind: ScreenplayLineKind,
  keys?: ScreenplayKeysInput,
): ScreenplayKind {
  if (kind === "centered" || kind === "pageBreak") return "action";
  const chosen = keys?.enter?.[kind];
  return isScreenplayKind(chosen) ? chosen : DEFAULT_ENTER_KIND[kind];
}

function standardTabKind(kind: ScreenplayKind, reverse: boolean): ScreenplayKind {
  if (kind === "sceneHeading") return "action";
  const at = TAB_CYCLE.indexOf(kind);
  const step = reverse ? -1 : 1;
  return TAB_CYCLE[(at + step + TAB_CYCLE.length) % TAB_CYCLE.length]!;
}

function previousInTabCycle(kind: ScreenplayKind): ScreenplayKind {
  if (kind === "sceneHeading") return "transition";
  const at = TAB_CYCLE.indexOf(kind);
  return TAB_CYCLE[(at - 1 + TAB_CYCLE.length) % TAB_CYCLE.length]!;
}

export function nextTabKind(
  kind: ScreenplayLineKind,
  reverse = false,
  keys?: ScreenplayKeysInput,
): ScreenplayKind {
  if (kind === "centered" || kind === "pageBreak") {
    return nextTabKind("action", reverse, keys);
  }
  if (reverse) {
    const chosen = keys?.prevTab?.[kind];
    if (isScreenplayKind(chosen) && chosen !== DEFAULT_PREV_TAB_KIND[kind]) return chosen;
    const legacy = keys?.tab?.[kind];
    if (isScreenplayKind(legacy) && legacy !== DEFAULT_TAB_KIND[kind]) {
      return previousInTabCycle(legacy);
    }
    if (isScreenplayKind(chosen)) return chosen;
    return standardTabKind(kind, true);
  }
  const next = keys?.nextTab?.[kind];
  if (isScreenplayKind(next) && next !== DEFAULT_NEXT_TAB_KIND[kind]) return next;
  const legacy = keys?.tab?.[kind];
  if (isScreenplayKind(legacy)) return legacy;
  if (isScreenplayKind(next)) return next;
  return DEFAULT_TAB_KIND[kind];
}

export function keepsUppercase(kind: ScreenplayLineKind): boolean {
  return kind === "sceneHeading" || kind === "character" || kind === "transition";
}

export function uppercaseText(text: string): string {
  return text.toUpperCase();
}

export function missingParenthetical(text: string): { open: boolean; close: boolean } | null {
  if (!text) return null;
  const open = text.startsWith("(");
  const close = text.endsWith(")");
  if (open && close) return null;
  return { open: !open, close: !close };
}

export function ensureParenthetical(text: string): string {
  const missing = missingParenthetical(text);
  if (!missing) return text;
  return `${missing.open ? "(" : ""}${text}${missing.close ? ")" : ""}`;
}

export const SCENE_HEADING_PREFIX = /^(?:int\.\s*\/\s*ext\.|int\.|ext\.|i\/e\.?)/i;

export function sceneHeadingPrefix(text: string): string | null {
  return text.match(SCENE_HEADING_PREFIX)?.[0] ?? null;
}

export function hasSceneHeadingPrefix(text: string): boolean {
  return sceneHeadingPrefix(text) !== null;
}

export function uppercaseSceneHeadingPrefix(text: string): string {
  const prefix = sceneHeadingPrefix(text);
  if (!prefix) return text;
  return uppercaseText(prefix) + text.slice(prefix.length);
}

const TRANSITION_PHRASE = /^(?:[a-z]+ to:|fade in:|fade out:)$/i;

export function isTransitionPhrase(text: string): boolean {
  return TRANSITION_PHRASE.test(text.trim());
}

export interface SpacedLine {
  kind: ScreenplayLineKind;
  spaced?: boolean;
}

function dialogueKind(kind: ScreenplayLineKind): boolean {
  return kind === "parenthetical" || kind === "dialogue";
}

export function legacyTightPair(lines: readonly SpacedLine[], index: number): boolean {
  const previous = lines[index];
  const next = lines[index + 1];
  if (!previous || !next) return false;
  if (previous.kind === "character" && dialogueKind(next.kind)) return true;
  if (!dialogueKind(previous.kind) || !dialogueKind(next.kind)) return false;
  let start = index;
  while (start >= 0 && dialogueKind(lines[start]!.kind)) start -= 1;
  return start >= 0 && lines[start]!.kind === "character";
}

export function spacedAfter(lines: readonly SpacedLine[], index: number): boolean {
  const line = lines[index];
  if (!line) return false;
  if (line.spaced !== undefined) return line.spaced;
  return !legacyTightPair(lines, index);
}
