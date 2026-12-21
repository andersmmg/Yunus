/**
 * Character cue suggestions: the book's character pages plus every character name
 * already used in the script. Names are compared ignoring case so uppercase cues find
 * pages such as "Maya".
 */

import type { Node as ProseNode } from "@tiptap/pm/model";

import { foldName, rankTitles } from "../editor/linkSuggest";
import * as api from "../lib/api";
import type { TitleEntry } from "../lib/types";
import { cleanKind } from "./model";

export const MAX_CHARACTER_OPTIONS = 7;
export const MAX_PARENTHETICAL_OPTIONS = 16;
export const COMMON_PARENTHETICALS = [
  "(V.O.)",
  "(O.S.)",
  "(CONT'D)",
  "(CONTINUED)",
  "(PRE-LAP)",
  "(OFF SCREEN)",
  "(ON SCREEN)",
  "(INTO PHONE)",
  "(FILTERED)",
] as const;
const CHARACTER_PAGE_TYPE = "character";

function isCharacterPage(entry: TitleEntry): boolean {
  return entry.pageType.toLowerCase() === CHARACTER_PAGE_TYPE;
}

function tidyName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** A cue name without its parenthetical extensions, like `(V.O.)` or `(CONT'D)`. */
function baseCueName(raw: string): string {
  const cut = raw.indexOf("(");
  return tidyName(cut >= 0 ? raw.slice(0, cut) : raw);
}

/** Character cue names in this document, leaving out the line at `excludePos`. */
export function scriptCharactersFromDoc(doc: ProseNode, excludePos?: number): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  doc.forEach((node, offset) => {
    if (offset === excludePos) return;
    if (node.type.name !== "screenplayLine" || cleanKind(node.attrs.kind) !== "character") return;
    const name = baseCueName(node.textContent);
    if (!name) return;
    const key = foldName(name);
    if (!key || seen.has(key)) return;
    seen.add(key);
    names.push(name);
  });
  return names;
}

/** The names a character cue has: its text and any page it links to. */
function cueNames(node: ProseNode): string[] {
  const names: string[] = [];
  const text = baseCueName(node.textContent);
  if (text) names.push(text);
  node.forEach((child) => {
    if (!child.isText) return;
    for (const mark of child.marks) {
      if (mark.type.name !== "wikiLink") continue;
      const target = tidyName(String(mark.attrs.target ?? ""));
      if (target) names.push(target);
    }
  });
  return names;
}

/**
 * Names of the character whose dialogue is the nearest non-empty line before the line at
 * `blockPos`.
 */
export function previousSpeakerNames(doc: ProseNode, blockPos: number): string[] {
  const lines: ProseNode[] = [];
  doc.forEach((node, offset) => {
    if (offset < blockPos) lines.push(node);
  });
  const nonEmpty = (node: ProseNode) => node.textContent.trim().length > 0;
  let i = lines.length - 1;
  while (i >= 0 && !nonEmpty(lines[i]!)) i -= 1;
  const previous = lines[i];
  if (
    !previous ||
    previous.type.name !== "screenplayLine" ||
    cleanKind(previous.attrs.kind) !== "dialogue"
  ) {
    return [];
  }
  i -= 1;
  while (i >= 0) {
    const node = lines[i]!;
    if (!nonEmpty(node)) {
      i -= 1;
      continue;
    }
    if (node.type.name !== "screenplayLine") return [];
    const kind = cleanKind(node.attrs.kind);
    if (kind === "parenthetical") {
      i -= 1;
      continue;
    }
    return kind === "character" ? cueNames(node) : [];
  }
  return [];
}

/**
 * Script names offered while editing a cue: other cues in the document plus stored names.
 */
export function scriptCharactersForCue(
  doc: ProseNode,
  blockPos: number,
  storedNames: readonly string[],
  query: string,
): string[] {
  const own = foldName(query.trim());
  const names = storedNames.map(baseCueName).filter((name) => foldName(name) !== own);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of [...names, ...scriptCharactersFromDoc(doc, blockPos)]) {
    const folded = foldName(tidyName(name));
    if (!folded || seen.has(folded)) continue;
    seen.add(folded);
    out.push(name);
  }
  return out;
}

const stored = new Map<string, string[]>();
const loading = new Map<string, Promise<string[]>>();

/** Character names last read from the stored scenes of this book. */
export function cachedScriptCharacters(bookId: string | null | undefined): string[] {
  return bookId ? (stored.get(bookId) ?? []) : [];
}

const storedParentheticals = new Map<string, string[]>();
const loadingParentheticals = new Map<string, Promise<string[]>>();

function cleanParenthetical(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const value = raw.replace(/\s+/g, " ").trim().toUpperCase();
  if (!value || value === "()") return "";
  return value.startsWith("(") && value.endsWith(")") ? value : `(${value})`;
}

/** Parentheticals last read from the stored scenes of this book. */
export function cachedScriptParentheticals(bookId: string | null | undefined): string[] {
  return bookId ? (storedParentheticals.get(bookId) ?? []) : [];
}

/** Reads the parentheticals used on cues across the book and keeps them for the editor. */
export function loadScriptParentheticals(bookId: string, onLoaded?: () => void): Promise<string[]> {
  const pending = loadingParentheticals.get(bookId);
  if (pending) return pending;
  const fetchParentheticals = api.nodes.characterParentheticals;
  if (typeof fetchParentheticals !== "function") {
    return Promise.resolve(storedParentheticals.get(bookId) ?? []);
  }
  const work = fetchParentheticals(bookId)
    .then(
      (values) => {
        const clean = Array.isArray(values)
          ? values.map(cleanParenthetical).filter((value) => value.length > 0)
          : [];
        storedParentheticals.set(bookId, clean);
        return clean;
      },
      () => storedParentheticals.get(bookId) ?? [],
    )
    .finally(() => {
      if (loadingParentheticals.get(bookId) === work) loadingParentheticals.delete(bookId);
    });
  loadingParentheticals.set(bookId, work);
  void work.then(
    () => onLoaded?.(),
    () => onLoaded?.(),
  );
  return work;
}

/** Reads the script's character names again and keeps them for the editor. */
export function loadScriptCharacters(bookId: string, onLoaded?: () => void): Promise<string[]> {
  const pending = loading.get(bookId);
  if (pending) return pending;
  const work = api.nodes
    .characterNames(bookId)
    .then(
      (names) => {
        const clean = Array.isArray(names)
          ? names.map(tidyName).filter((name) => name.length > 0)
          : [];
        stored.set(bookId, clean);
        return clean;
      },
      () => stored.get(bookId) ?? [],
    )
    .finally(() => {
      if (loading.get(bookId) === work) loading.delete(bookId);
    });
  loading.set(bookId, work);
  void work.then(
    () => onLoaded?.(),
    () => onLoaded?.(),
  );
  return work;
}

/**
 * Cues to offer for the typed text. A complete name gives no options, so Tab can move
 * on to the next line type. Names already used in the script come first, in the order
 * given, then character pages from the story's own name list. Names in `lastSpeaker`
 * go below all the others, since a character rarely speaks twice in a row.
 */
/** Parentheticals already used on character cues in this document. */
export function scriptParentheticalsFromDoc(doc: ProseNode): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  doc.forEach((node) => {
    if (node.type.name !== "screenplayLine" || cleanKind(node.attrs.kind) !== "character") return;
    for (const match of node.textContent.matchAll(/\([^()]*\)/g)) {
      const value = match[0].replace(/\s+/g, " ").trim().toUpperCase();
      if (value === "()" || seen.has(value)) continue;
      seen.add(value);
      out.push(value);
    }
  });
  return out;
}

/** Common parentheticals, with ones already used in the script first. */
export function parentheticalSuggestions(query: string, used: readonly string[]): string[] {
  const q = query.replace(/\s+/g, " ").trim().replace(/^\(+/, "").replace(/\)+$/, "").toUpperCase();
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const clean = raw.replace(/\s+/g, " ").trim().toUpperCase();
    if (!clean || clean === "()") return;
    const value = clean.startsWith("(") && clean.endsWith(")") ? clean : `(${clean})`;
    if (seen.has(value)) return;
    seen.add(value);
    out.push(value);
  };
  for (const value of used) add(value);
  for (const value of COMMON_PARENTHETICALS) add(value);
  const matches = q ? out.filter((value) => value.slice(1, -1).includes(q)) : out;
  return matches.slice(0, MAX_PARENTHETICAL_OPTIONS);
}

export function characterSuggestions(
  query: string,
  entries: readonly TitleEntry[],
  scriptNames: readonly string[],
  lastSpeaker: readonly string[] = [],
): string[] {
  const trimmed = query.trim();
  const q = foldName(trimmed);
  if (!q) return [];

  const pages = entries.filter(isCharacterPage);
  const pageNames: { name: string; folded: string }[] = [];
  const seenPages = new Set<string>();
  for (const entry of pages) {
    for (const raw of [entry.title, ...entry.aliases]) {
      const name = tidyName(raw);
      const folded = foldName(name);
      if (!folded || seenPages.has(folded)) continue;
      seenPages.add(folded);
      pageNames.push({ name: name.toUpperCase(), folded });
    }
  }

  const script: { name: string; folded: string }[] = [];
  const seenScript = new Set<string>();
  for (const raw of scriptNames) {
    const name = tidyName(raw);
    const folded = foldName(name);
    if (!folded || seenScript.has(folded)) continue;
    seenScript.add(folded);
    script.push({ name: name.toUpperCase(), folded });
  }

  if (pageNames.some((p) => p.folded === q) || script.some((s) => s.folded === q)) return [];

  const deprioritized = new Set(
    lastSpeaker.map((name) => foldName(tidyName(name))).filter(Boolean),
  );
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (name: string) => {
    const folded = foldName(name);
    if (seen.has(folded)) return;
    seen.add(folded);
    out.push(name);
  };

  const matches = script
    .map((item, index) => ({
      ...item,
      index,
      score:
        item.folded === q ? 0 : item.folded.startsWith(q) ? 1 : item.folded.includes(q) ? 2 : null,
    }))
    .filter(
      (item): item is typeof item & { score: number } =>
        item.score !== null && !seen.has(item.folded),
    )
    .sort((a, b) => a.score - b.score || a.index - b.index);
  for (const item of matches) add(item.name);

  for (const match of rankTitles(trimmed, pages, MAX_CHARACTER_OPTIONS * 2)) {
    add(tidyName(match.alias ?? match.entry.title).toUpperCase());
  }

  const ranked = out
    .map((name, index) => ({
      name,
      index,
      low: deprioritized.has(foldName(name)) ? 1 : 0,
    }))
    .sort((a, b) => a.low - b.low || a.index - b.index);
  return ranked.slice(0, MAX_CHARACTER_OPTIONS).map((item) => item.name);
}
