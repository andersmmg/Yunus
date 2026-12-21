import type { Node as ProseNode } from "@tiptap/pm/model";

import * as api from "../lib/api";
import { cleanKind } from "./model";

export const SCENE_PREFIXES = ["INT.", "EXT.", "INT./EXT.", "I/E."] as const;

export const SCENE_TIMES = [
  "DAY",
  "NIGHT",
  "CONTINUOUS",
  "LATER",
  "MORNING",
  "EVENING",
  "AFTERNOON",
  "DAWN",
  "DUSK",
] as const;

export const MAX_SCENE_OPTIONS = 7;

export type SceneHeadingPhase = "prefix" | "location" | "time";

const HEADING_PREFIX = /^(?:int\.\s*\/\s*ext\.|int\.|ext\.|i\/e\.?)\s+(.+)$/i;
const SEPARATOR = /\s*[-–—]\s*/;

function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function parseSceneHeading(text: string): { location: string; time: string } | null {
  const match = HEADING_PREFIX.exec(tidy(text));
  if (!match) return null;
  const rest = match[1]!;
  const separator = SEPARATOR.exec(rest);
  const location = tidy(separator ? rest.slice(0, separator.index) : rest).toUpperCase();
  const time = separator
    ? tidy(rest.slice(separator.index + separator[0].length)).toUpperCase()
    : "";
  if (!location) return null;
  return { location, time };
}

export function sceneHeadingsBefore(doc: ProseNode, blockPos: number): string[] {
  const headings: string[] = [];
  doc.forEach((node, offset) => {
    if (offset >= blockPos) return;
    if (node.type.name !== "screenplayLine" || cleanKind(node.attrs.kind) !== "sceneHeading")
      return;
    const heading = tidy(node.textContent).toUpperCase();
    if (heading) headings.push(heading);
  });
  return headings;
}

export function earlierSceneHeadings(
  doc: ProseNode,
  blockPos: number,
  stored: readonly string[],
): string[] {
  return [...stored, ...sceneHeadingsBefore(doc, blockPos)];
}

function uniqueUpper(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const clean = tidy(value).toUpperCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function sceneHeadingParts(headings: readonly string[]): {
  locations: string[];
  times: string[];
} {
  const locations: string[] = [];
  const times: string[] = [];
  for (const heading of headings) {
    const parts = parseSceneHeading(heading);
    if (!parts) continue;
    locations.push(parts.location);
    if (parts.time) times.push(parts.time);
  }
  return {
    locations: uniqueUpper(locations),
    times: uniqueUpper([...times, ...SCENE_TIMES]),
  };
}

function matchingOptions(
  query: string,
  options: readonly string[],
  allowIncludes: boolean,
): string[] {
  const q = tidy(query).toUpperCase();
  const names = uniqueUpper(options);
  if (!q) return names.slice(0, MAX_SCENE_OPTIONS);
  if (!allowIncludes && names.includes(q)) return [];
  return names
    .map((name, index) => ({
      name,
      index,
      score:
        name === q ? null : name.startsWith(q) ? 0 : allowIncludes && name.includes(q) ? 1 : null,
    }))
    .filter((item): item is typeof item & { score: number } => item.score !== null)
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .slice(0, MAX_SCENE_OPTIONS)
    .map((item) => item.name);
}

export function sceneHeadingSuggestions(
  phase: SceneHeadingPhase,
  query: string,
  headings: readonly string[],
): string[] {
  if (phase === "prefix") return matchingOptions(query, SCENE_PREFIXES, false);
  const parts = sceneHeadingParts(headings);
  return matchingOptions(query, phase === "location" ? parts.locations : parts.times, true);
}

const stored = new Map<string, string[]>();
const loading = new Map<string, Promise<string[]>>();

function cacheKey(bookId: string, sceneId: string | null | undefined): string {
  return `${bookId}\u0000${sceneId ?? ""}`;
}

export function cachedSceneHeadings(
  bookId: string | null | undefined,
  sceneId: string | null | undefined,
): string[] {
  return bookId ? (stored.get(cacheKey(bookId, sceneId)) ?? []) : [];
}

export function loadSceneHeadings(
  bookId: string,
  sceneId: string | null | undefined,
  onLoaded?: () => void,
): Promise<string[]> {
  const key = cacheKey(bookId, sceneId);
  const pending = loading.get(key);
  if (pending) return pending;
  const work = api.nodes
    .sceneHeadings(bookId, sceneId ?? undefined)
    .then(
      (headings) => {
        const clean = Array.isArray(headings)
          ? headings.map((heading) => tidy(heading).toUpperCase()).filter(Boolean)
          : [];
        stored.set(key, clean);
        return clean;
      },
      () => stored.get(key) ?? [],
    )
    .finally(() => {
      if (loading.get(key) === work) loading.delete(key);
    });
  loading.set(key, work);
  void work.then(
    () => onLoaded?.(),
    () => onLoaded?.(),
  );
  return work;
}
