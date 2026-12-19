/**
 * Picks character names from the most common names by country.
 */

import {
  FANTASY,
  FANTASY_BY_PLACE,
  fantasyData,
  fantasyHasGiven,
  fantasyHasSurname,
  pickFantasyName,
  pickFantasyPart,
  type FantasyStyleData,
} from "./fantasy";
import raw from "./names.json";

export { namePartTokens } from "./fantasy";

export type NameGender = "any" | "f" | "m";

export interface NameEntry {
  name: string;
  local?: string;
}

interface CountryData {
  name: string;
  region: string;
  given: { F?: NameEntry[]; M?: NameEntry[] };
  surnames?: NameEntry[];
}

interface RawCountry {
  name: string;
  region: number;
  given?: { F?: number[]; M?: number[] };
  surnames?: number[];
  local?: {
    F?: Record<string, string>;
    M?: Record<string, string>;
    surnames?: Record<string, string>;
  };
}

interface NamesFile {
  source: string;
  regions: string[];
  pool: string[];
  countries: Record<string, RawCountry>;
}

interface NamesData {
  source: string;
  regions: string[];
  countries: Record<string, CountryData>;
}

function entriesFromIndices(
  pool: readonly string[],
  indices: readonly number[] | undefined,
  local: Record<string, string> | undefined,
): NameEntry[] {
  return (indices ?? []).map((index, at) => {
    const name = pool[index];
    if (name === undefined) throw new Error(`Unknown name index ${index}`);
    const spelling = local?.[String(at)];
    return spelling ? { name, local: spelling } : { name };
  });
}

function loadCountry(file: NamesFile, data: RawCountry): CountryData {
  const region = file.regions[data.region];
  if (region === undefined) throw new Error(`Unknown region index ${data.region}`);
  return {
    name: data.name,
    region,
    given: {
      F: entriesFromIndices(file.pool, data.given?.F, data.local?.F),
      M: entriesFromIndices(file.pool, data.given?.M, data.local?.M),
    },
    surnames: entriesFromIndices(file.pool, data.surnames, data.local?.surnames),
  };
}

const FILE = raw as unknown as NamesFile;
const DATA: NamesData = {
  source: FILE.source,
  regions: FILE.regions,
  countries: Object.fromEntries(
    Object.entries(FILE.countries).map(([code, country]) => [code, loadCountry(FILE, country)]),
  ),
};

export interface NamePick {
  given?: string;
  surname?: string;
  full: string;
  country: string;
  givenCountry?: string;
  surnameCountry?: string;
}

export interface PickNameOptions {
  place?: string;
  places?: readonly string[];
  gender?: NameGender;
  local?: boolean;
  random?: () => number;
  avoid?: string;
  avoidGiven?: string;
  avoidSurname?: string;
  avoidParts?: readonly string[];
}

export interface NameCountry {
  code: string;
  name: string;
  region: string;
}

export interface NameFantasyStyle {
  value: string;
  name: string;
}

export interface PlaceMatch {
  kind: "country" | "region" | "fantasy";
  value: string;
  name: string;
  region?: string;
  score: number;
}

export const NAME_REGIONS: readonly string[] = DATA.regions;

export const NAME_COUNTRIES: readonly NameCountry[] = Object.entries(DATA.countries)
  .map(([code, country]) => ({ code, name: country.name, region: country.region }))
  .sort((a, b) => a.name.localeCompare(b.name));

export const NAME_FANTASY: readonly NameFantasyStyle[] = FANTASY.map((style) => ({
  value: style.place,
  name: style.name,
}));

const countryData = (country: string): CountryData | undefined =>
  DATA.countries[country.trim().toUpperCase()];

export function isNameCountry(code: string): boolean {
  return countryData(code) !== undefined;
}

export function isNameRegion(region: string): boolean {
  return DATA.regions.includes(region);
}

export function isNameFantasy(place: string): boolean {
  return fantasyData(place) !== undefined;
}

export function resolvePlace(place: string): string | null {
  const trimmed = place.trim();
  const fantasy = fantasyData(trimmed);
  if (fantasy) return fantasy.place;
  const code = trimmed.toUpperCase();
  if (DATA.countries[code]) return code;
  return DATA.regions.find((region) => region === trimmed) ?? null;
}

export function isNamePlace(place: string): boolean {
  return resolvePlace(place) !== null;
}

export function countryName(code: string): string {
  return fantasyData(code)?.name ?? countryData(code)?.name ?? code.trim().toUpperCase();
}

export function countriesInPlace(place: string): NameCountry[] {
  const resolved = resolvePlace(place);
  if (!resolved) return [];
  if (fantasyData(resolved)) return [];
  if (isNameRegion(resolved)) {
    return NAME_COUNTRIES.filter((country) => country.region === resolved);
  }
  return NAME_COUNTRIES.filter((country) => country.code === resolved);
}

export function hasSurnames(place: string): boolean {
  const fantasy = fantasyData(place);
  if (fantasy) return fantasyHasSurname(fantasy);
  return countriesInPlace(place).some(
    (country) => (countryData(country.code)?.surnames?.length ?? 0) > 0,
  );
}

export function hasGivenNames(place: string): boolean {
  const fantasy = fantasyData(place);
  if (fantasy) return fantasyHasGiven(fantasy);
  return countriesInPlace(place).some(
    (country) => givenEntries(countryData(country.code)!, "any").length > 0,
  );
}

function givenEntries(data: CountryData, gender: NameGender): NameEntry[] {
  const f = data.given.F ?? [];
  const m = data.given.M ?? [];
  if (gender === "f") return f.length > 0 ? f : m;
  if (gender === "m") return m.length > 0 ? m : f;
  const seen = new Set<string>();
  const merged: NameEntry[] = [];
  for (const entry of [...f, ...m]) {
    if (seen.has(entry.name)) continue;
    seen.add(entry.name);
    merged.push(entry);
  }
  return merged;
}

function pickIndex(length: number, random: () => number): number {
  return Math.min(length - 1, Math.max(0, Math.floor(random() * length)));
}

function weightedIndex(length: number, random: () => number): number {
  const value = Math.min(1, Math.max(0, random()));
  return Math.min(length - 1, Math.floor(value * value * length));
}

function pickEntry(list: NameEntry[], random: () => number): NameEntry {
  return list[weightedIndex(list.length, random)]!;
}

function spelled(entry: NameEntry, local: boolean): string {
  return local && entry.local ? entry.local : entry.name;
}

function fantasySources(places: readonly string[]): string[] {
  const sources: string[] = [];
  const seen = new Set<string>();
  const add = (value: string) => {
    if (seen.has(value)) return;
    seen.add(value);
    sources.push(value);
  };
  for (const place of places) {
    if (FANTASY_BY_PLACE.has(place)) {
      add(place);
    } else if (isNameRegion(place)) {
      for (const country of countriesInPlace(place)) add(country.code);
    } else {
      add(place);
    }
  }
  return sources;
}

function fantasyCandidates(
  sources: readonly string[],
  part: NamePart,
  gender: NameGender,
): string[] {
  const candidates: string[] = [];
  for (const source of sources) {
    const style = FANTASY_BY_PLACE.get(source);
    if (style) {
      if (part === "given" ? fantasyHasGiven(style) : fantasyHasSurname(style)) {
        candidates.push(source);
      }
    } else if (entriesForCountry(source, part, gender).length > 0) {
      candidates.push(source);
    }
  }
  return candidates;
}

interface FantasyPartPick extends NamePartPick {
  parts: string[];
}

function pickFantasyPartFromSources(
  candidates: readonly string[],
  part: NamePart,
  settings: PartSettings,
  avoid?: string,
  used: ReadonlySet<string> = new Set(),
): FantasyPartPick | null {
  if (candidates.length === 0) return null;
  const source =
    candidates.length === 1
      ? candidates[0]!
      : candidates[pickIndex(candidates.length, settings.random)]!;
  const style = FANTASY_BY_PLACE.get(source);
  if (style) {
    const word = pickFantasyPart(style, part, settings, avoid, used);
    return word ? { name: word.word, country: source, parts: word.parts } : null;
  }
  const entries = entriesForCountry(source, part, settings.gender);
  if (entries.length === 0) return null;
  const tries = avoid ? 6 : 1;
  let entry = pickEntry(entries, settings.random);
  for (let i = 1; i < tries && spelled(entry, settings.local) === avoid; i += 1) {
    entry = pickEntry(entries, settings.random);
  }
  return { name: spelled(entry, settings.local), country: source, parts: [] };
}

function pickFantasyMultiName(places: readonly string[], options: PickNameOptions): NamePick {
  const settings: PartSettings = {
    gender: options.gender ?? "any",
    local: options.local === true,
    random: options.random ?? Math.random,
  };
  const sources = fantasySources(places);
  const givenCandidates = fantasyCandidates(sources, "given", settings.gender);
  const surnameCandidates = fantasyCandidates(sources, "surname", settings.gender);
  const repeated = (pick: NamePick) =>
    (!!options.avoid && pick.full === options.avoid) ||
    (!!options.avoidGiven && pick.given === options.avoidGiven) ||
    (!!options.avoidSurname && pick.surname === options.avoidSurname);
  const tries = options.avoid || options.avoidGiven || options.avoidSurname ? 6 : 1;
  const makePick = (): NamePick => {
    const used = new Set((options.avoidParts ?? []).map((part) => part.toLowerCase()));
    const givenPick = pickFantasyPartFromSources(
      givenCandidates,
      "given",
      settings,
      undefined,
      used,
    );
    for (const part of givenPick?.parts ?? []) used.add(part);
    const surnamePick = pickFantasyPartFromSources(
      surnameCandidates,
      "surname",
      settings,
      givenPick?.name,
      used,
    );
    return {
      ...(givenPick ? { given: givenPick.name, givenCountry: givenPick.country } : {}),
      ...(surnamePick ? { surname: surnamePick.name, surnameCountry: surnamePick.country } : {}),
      full: [givenPick?.name, surnamePick?.name].filter(Boolean).join(" "),
      country: givenPick?.country ?? surnamePick?.country ?? sources[0] ?? places[0]!,
    };
  };
  let pick = makePick();
  for (let i = 1; i < tries && repeated(pick); i += 1) {
    pick = makePick();
  }
  return pick;
}

function pickFantasySinglePart(
  style: FantasyStyleData,
  options: PickNamePartOptions,
  settings: PartSettings,
): NamePartPick | null {
  const has = options.part === "given" ? fantasyHasGiven(style) : fantasyHasSurname(style);
  if (!has) return null;
  const tries = options.avoid ? 6 : 1;
  const used = new Set((options.avoidParts ?? []).map((part) => part.toLowerCase()));
  const picked = () => pickFantasyPart(style, options.part, settings, options.avoid, used);
  let word = picked();
  for (let i = 1; i < tries && word && word.word === options.avoid; i += 1) {
    word = picked();
  }
  return word ? { name: word.word, country: style.place } : null;
}

function pickFantasyMultiPart(
  places: readonly string[],
  part: NamePart,
  settings: PartSettings,
  avoid?: string,
  avoidParts?: readonly string[],
): NamePartPick | null {
  const sources = fantasySources(places);
  const candidates = fantasyCandidates(sources, part, settings.gender);
  if (candidates.length === 0) return null;
  const tries = avoid ? 6 : 1;
  const used = new Set((avoidParts ?? []).map((item) => item.toLowerCase()));
  let pick = pickFantasyPartFromSources(candidates, part, settings, avoid, used);
  for (let i = 1; i < tries && pick && pick.name === avoid; i += 1) {
    pick = pickFantasyPartFromSources(candidates, part, settings, avoid, used);
  }
  return pick;
}

function pickOnce(
  code: string,
  data: CountryData,
  options: { gender: NameGender; local: boolean; random: () => number },
): NamePick {
  const givenList = givenEntries(data, options.gender);
  const surnameList = data.surnames ?? [];
  const given =
    givenList.length > 0 ? spelled(pickEntry(givenList, options.random), options.local) : undefined;
  const surname =
    surnameList.length > 0
      ? spelled(pickEntry(surnameList, options.random), options.local)
      : undefined;
  const full = [given, surname].filter(Boolean).join(" ");
  return {
    ...(given ? { given } : {}),
    ...(surname ? { surname } : {}),
    full,
    country: code,
  };
}

export type NamePart = "given" | "surname";

export interface PickNamePartOptions {
  place?: string;
  places?: readonly string[];
  part: NamePart;
  country?: string;
  gender?: NameGender;
  local?: boolean;
  random?: () => number;
  avoid?: string;
  avoidParts?: readonly string[];
}

export interface NamePartPick {
  name: string;
  country: string;
}

interface PartSettings {
  gender: NameGender;
  local: boolean;
  random: () => number;
}

function resolvedPlaces(options: { place?: string; places?: readonly string[] }): string[] {
  const raw =
    options.places && options.places.length > 0
      ? options.places
      : options.place
        ? [options.place]
        : [];
  if (raw.length === 0) throw new Error("No place selected");
  const places: string[] = [];
  for (const item of raw) {
    const place = resolvePlace(item);
    if (!place) throw new Error(`Unknown place: ${item}`);
    if (!places.includes(place)) places.push(place);
  }
  return places;
}

function countryCodesForPlace(place: string): string[] {
  return isNameRegion(place) ? countriesInPlace(place).map((country) => country.code) : [place];
}

function countryCodesForPlaces(places: readonly string[]): string[] {
  const codes: string[] = [];
  const seen = new Set<string>();
  for (const place of places) {
    for (const code of countryCodesForPlace(place)) {
      if (seen.has(code)) continue;
      seen.add(code);
      codes.push(code);
    }
  }
  return codes;
}

function entriesForCountry(code: string, part: NamePart, gender: NameGender): NameEntry[] {
  const data = countryData(code);
  if (!data) return [];
  return part === "given" ? givenEntries(data, gender) : (data.surnames ?? []);
}

function pickPartFromCountries(
  codes: readonly string[],
  part: NamePart,
  settings: PartSettings,
): NamePartPick | null {
  if (codes.length === 0) return null;
  const code = codes.length === 1 ? codes[0]! : codes[pickIndex(codes.length, settings.random)]!;
  const entries = entriesForCountry(code, part, settings.gender);
  if (entries.length === 0) return null;
  const entry = pickEntry(entries, settings.random);
  return { name: spelled(entry, settings.local), country: code };
}

function pickSinglePart(
  place: string,
  options: PickNamePartOptions,
  settings: PartSettings,
): NamePartPick | null {
  const entriesFor = (code: string): NameEntry[] =>
    entriesForCountry(code, options.part, settings.gender);
  const selected = countryCodesForPlace(place);
  const preferred = options.country?.trim().toUpperCase();
  let candidates: string[];
  if (preferred && selected.includes(preferred) && entriesFor(preferred).length > 0) {
    candidates = [preferred];
  } else if (isNameRegion(place)) {
    candidates = selected.filter((code) => entriesFor(code).length > 0);
  } else {
    const region = countryData(place)?.region;
    candidates = NAME_COUNTRIES.filter(
      (country) => country.region === region && entriesFor(country.code).length > 0,
    ).map((country) => country.code);
  }
  if (candidates.length === 0) return null;
  const code =
    candidates.length === 1
      ? candidates[0]!
      : candidates[pickIndex(candidates.length, settings.random)]!;
  const entries = entriesFor(code);
  const tries = options.avoid ? 6 : 1;
  let entry = pickEntry(entries, settings.random);
  for (let i = 1; i < tries && spelled(entry, settings.local) === options.avoid; i += 1) {
    entry = pickEntry(entries, settings.random);
  }
  return { name: spelled(entry, settings.local), country: code };
}

function pickMultiPart(
  places: readonly string[],
  part: NamePart,
  settings: PartSettings,
  avoid?: string,
): NamePartPick | null {
  const candidates = countryCodesForPlaces(places).filter(
    (code) => entriesForCountry(code, part, settings.gender).length > 0,
  );
  if (candidates.length === 0) return null;
  const tries = avoid ? 6 : 1;
  let pick = pickPartFromCountries(candidates, part, settings)!;
  for (let i = 1; i < tries && pick.name === avoid; i += 1) {
    pick = pickPartFromCountries(candidates, part, settings)!;
  }
  return pick;
}

/**
 * Picks one part of a name. With one place, keeps the current country when it has that part.
 * Otherwise it looks in the selected region, or in the current country's region for a
 * country pick. With several places, picks from any selected place that has the part.
 * Returns null when none of them has the part.
 */
export function pickNamePart(options: PickNamePartOptions): NamePartPick | null {
  const places = resolvedPlaces(options);
  const settings: PartSettings = {
    gender: options.gender ?? "any",
    local: options.local === true,
    random: options.random ?? Math.random,
  };
  if (places.some((place) => FANTASY_BY_PLACE.has(place))) {
    if (places.length === 1) {
      return pickFantasySinglePart(FANTASY_BY_PLACE.get(places[0]!)!, options, settings);
    }
    return pickFantasyMultiPart(places, options.part, settings, options.avoid, options.avoidParts);
  }
  if (places.length === 1) return pickSinglePart(places[0]!, options, settings);
  return pickMultiPart(places, options.part, settings, options.avoid);
}

function pickSingleName(place: string, options: PickNameOptions): NamePick {
  const countries = countryCodesForPlace(place);
  const resolved: PartSettings = {
    gender: options.gender ?? "any",
    local: options.local === true,
    random: options.random ?? Math.random,
  };
  const repeated = (pick: NamePick) =>
    (!!options.avoid && pick.full === options.avoid) ||
    (!!options.avoidGiven && pick.given === options.avoidGiven) ||
    (!!options.avoidSurname && pick.surname === options.avoidSurname);
  const tries = options.avoid || options.avoidGiven || options.avoidSurname ? 6 : 1;
  const pickCountry = (): NamePick => {
    const code =
      countries.length === 1
        ? countries[0]!
        : countries[pickIndex(countries.length, resolved.random)]!;
    return pickOnce(code, DATA.countries[code]!, resolved);
  };
  let pick = pickCountry();
  for (let i = 1; i < tries && repeated(pick); i += 1) {
    pick = pickCountry();
  }
  return pick;
}

function pickMultiName(places: readonly string[], options: PickNameOptions): NamePick {
  const settings: PartSettings = {
    gender: options.gender ?? "any",
    local: options.local === true,
    random: options.random ?? Math.random,
  };
  const codes = countryCodesForPlaces(places);
  const givenCodes = codes.filter(
    (code) => entriesForCountry(code, "given", settings.gender).length > 0,
  );
  const surnameCodes = codes.filter(
    (code) => entriesForCountry(code, "surname", settings.gender).length > 0,
  );
  const repeated = (pick: NamePick) =>
    (!!options.avoid && pick.full === options.avoid) ||
    (!!options.avoidGiven && pick.given === options.avoidGiven) ||
    (!!options.avoidSurname && pick.surname === options.avoidSurname);
  const tries = options.avoid || options.avoidGiven || options.avoidSurname ? 6 : 1;
  const makePick = (): NamePick => {
    const givenPick = pickPartFromCountries(givenCodes, "given", settings);
    const surnamePick = pickPartFromCountries(surnameCodes, "surname", settings);
    return {
      ...(givenPick ? { given: givenPick.name, givenCountry: givenPick.country } : {}),
      ...(surnamePick ? { surname: surnamePick.name, surnameCountry: surnamePick.country } : {}),
      full: [givenPick?.name, surnamePick?.name].filter(Boolean).join(" "),
      country: givenPick?.country ?? surnamePick?.country ?? codes[0] ?? places[0]!,
    };
  };
  let pick = makePick();
  for (let i = 1; i < tries && repeated(pick); i += 1) {
    pick = makePick();
  }
  return pick;
}

export function pickName(options: PickNameOptions): NamePick {
  const places = resolvedPlaces(options);
  if (places.some((place) => FANTASY_BY_PLACE.has(place))) {
    if (places.length === 1) {
      return pickFantasyName(FANTASY_BY_PLACE.get(places[0]!)!, options);
    }
    return pickFantasyMultiName(places, options);
  }
  if (places.length === 1) return pickSingleName(places[0]!, options);
  return pickMultiName(places, options);
}

export function hasLocalSpellings(
  place: string | readonly string[],
  gender: NameGender = "any",
): boolean {
  const places = typeof place === "string" ? [place] : place;
  return places.some((item) =>
    countriesInPlace(item).some((country) => {
      const data = countryData(country.code);
      if (!data) return false;
      const entries = [...givenEntries(data, gender), ...(data.surnames ?? [])];
      return entries.some((entry) => !!entry.local);
    }),
  );
}

const LANGUAGE_COUNTRY: Record<string, string> = {
  en: "US",
  de: "DE",
  es: "ES",
  fr: "FR",
  pt: "PT",
  it: "IT",
  ru: "RU",
  zh: "CN",
  ja: "JP",
  ko: "KR",
  ar: "SA",
  he: "IL",
  th: "TH",
};

export function defaultCountry(language: string): string {
  const parts = language.replace("_", "-").split("-").filter(Boolean);
  const region = parts[1]?.toUpperCase();
  if (region && DATA.countries[region]) return region;
  const base = parts[0]?.toLowerCase() ?? "";
  const fromLanguage = LANGUAGE_COUNTRY[base];
  if (fromLanguage && DATA.countries[fromLanguage]) return fromLanguage;
  return DATA.countries.US ? "US" : (NAME_COUNTRIES[0]?.code ?? "US");
}

// ---------------------------------------------------------------------------
// Place search
// ---------------------------------------------------------------------------

function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function compactSearchText(value: string): string {
  return value.replace(/ /g, "");
}

/** Optimal string alignment distance, capped by `max`. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const table: number[][] = Array.from({ length: a.length + 1 }, () =>
    Array.from({ length: b.length + 1 }, () => 0),
  );
  for (let i = 0; i <= a.length; i += 1) table[i]![0] = i;
  for (let j = 0; j <= b.length; j += 1) table[0]![j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(
        table[i - 1]![j]! + 1,
        table[i]![j - 1]! + 1,
        table[i - 1]![j - 1]! + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, table[i - 2]![j - 2]! + 1);
      }
      table[i]![j] = best;
    }
  }
  return table[a.length]![b.length]!;
}

function subsequenceScore(query: string, text: string): number | null {
  let at = 0;
  let previous = -2;
  let score = 380;
  let gaps = 0;
  for (let i = 0; i < text.length && at < query.length; i += 1) {
    const char = text[i]!;
    if (char === " ") continue;
    if (char !== query[at]) continue;
    if (previous === i - 1) score += 10;
    if (i === 0 || text[i - 1] === " ") score += 18;
    if (previous >= 0 && i > previous + 1) gaps += i - previous - 1;
    previous = i;
    at += 1;
  }
  if (at < query.length) return null;
  const lengthGap = Math.max(0, compactSearchText(text).length - query.length);
  return Math.max(100, score - gaps * 2 - lengthGap);
}

function fuzzyScore(query: string, candidate: string): number | null {
  const q = normalizeSearchText(query);
  const text = normalizeSearchText(candidate);
  if (!q || !text) return null;
  const qCompact = compactSearchText(q);
  const textCompact = compactSearchText(text);
  if (text === q) return 1000;
  if (textCompact === qCompact) return 950;
  if (text.startsWith(q)) return 900 - Math.min(80, text.length - q.length);
  const words = text.split(" ");
  const wordAt = words.findIndex((word) => word.startsWith(qCompact));
  if (wordAt >= 0) {
    return 840 - wordAt * 4 - Math.min(60, textCompact.length - qCompact.length);
  }
  if (text.includes(q)) {
    return (
      760 - Math.min(80, text.indexOf(q) * 4) - Math.min(60, textCompact.length - qCompact.length)
    );
  }
  const queryWords = q.split(" ");
  if (
    queryWords.length > 1 &&
    queryWords.every((queryWord) =>
      words.some((word) => word.startsWith(queryWord) || word.includes(queryWord)),
    )
  ) {
    return 690 - Math.min(60, textCompact.length - qCompact.length);
  }
  const subsequence = subsequenceScore(qCompact, text);
  let typo: number | null = null;
  const allowed = qCompact.length >= 8 ? 2 : qCompact.length >= 5 ? 1 : 0;
  if (allowed > 0) {
    const distance = editDistance(qCompact, textCompact, allowed);
    if (distance <= allowed) typo = 480 - distance * 60;
  }
  if (subsequence === null) return typo;
  if (typo === null) return subsequence;
  return Math.max(subsequence, typo);
}

export function searchPlaces(
  query: string,
  regionLabel: (region: string) => string = (region) => region,
): PlaceMatch[] {
  const q = normalizeSearchText(query);
  if (!q) return [];
  const matches: PlaceMatch[] = [];
  for (const country of NAME_COUNTRIES) {
    const score = fuzzyScore(q, country.name);
    if (score !== null) {
      matches.push({
        kind: "country",
        value: country.code,
        name: country.name,
        region: country.region,
        score,
      });
    }
  }
  for (const region of NAME_REGIONS) {
    const label = regionLabel(region);
    const scores = [fuzzyScore(q, label), fuzzyScore(q, region)].filter(
      (score): score is number => score !== null,
    );
    if (scores.length > 0) {
      matches.push({
        kind: "region",
        value: region,
        name: label,
        score: Math.max(...scores),
      });
    }
  }
  for (const style of FANTASY) {
    const scores = ["fantasy", style.name, style.id, ...style.aliases]
      .map((label) => fuzzyScore(q, label))
      .filter((score): score is number => score !== null);
    if (scores.length > 0) {
      matches.push({
        kind: "fantasy",
        value: style.place,
        name: style.name,
        score: Math.max(...scores),
      });
    }
  }
  return matches.sort(
    (a, b) => b.score - a.score || a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind),
  );
}
