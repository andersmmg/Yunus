export const IGNORED_PHRASES_META_KEY = "grammar.ignoredPhrases";

export function parseIgnoredPhrases(stored: string | null): string[] {
  if (!stored) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(stored);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const phrases: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || item.length === 0 || seen.has(item)) continue;
    seen.add(item);
    phrases.push(item);
  }
  return phrases;
}

export function serializeIgnoredPhrases(phrases: Iterable<string>): string {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const phrase of phrases) {
    if (phrase.length === 0 || seen.has(phrase)) continue;
    seen.add(phrase);
    list.push(phrase);
  }
  return JSON.stringify(list);
}
