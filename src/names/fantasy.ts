/**
 * Fantasy name generation: style data, fit rules, Markov chains, compounds and syllables.
 */

import type { NameGender, NamePart, NamePick, PickNameOptions } from "./generator";
import raw from "./names.json";

interface RawFantasyGiven {
  F?: string[];
  M?: string[];
  any?: string[];
}

interface RawFantasyCompound {
  prefixes: string[];
  suffixes: string[];
}

interface RawFantasySyllables {
  starts: string[];
  middles: string[];
  ends: string[];
}

interface RawFantasyRules {
  require?: string[];
  ban?: string[];
  maxLength?: number;
}

interface RawFantasyStyle {
  id: string;
  name: string;
  aliases?: string[];
  given?: RawFantasyGiven;
  surnameCompound?: RawFantasyCompound;
  compound?: RawFantasyCompound;
  syllables?: RawFantasySyllables;
  rules?: RawFantasyRules;
}

interface FantasyFile {
  fantasy?: RawFantasyStyle[];
}

export interface MarkovModel {
  transitions: Map<string, string[]>;
  examples: Set<string>;
  fallback: string;
}

export interface CompoundModel {
  prefixes: string[];
  suffixes: string[];
}

export interface SyllableModel {
  starts: string[];
  middles: string[];
  ends: string[];
}

export interface StyleFitRules {
  require: RegExp[];
  ban: RegExp[];
  maxLength?: number;
}

export interface FantasyStyleData {
  place: string;
  id: string;
  name: string;
  aliases: string[];
  given: { F?: MarkovModel; M?: MarkovModel; any?: MarkovModel };
  compound?: CompoundModel;
  surnameCompound?: CompoundModel;
  syllables?: SyllableModel;
  rules: StyleFitRules;
  sourceNames: Set<string>;
}

export interface FantasyPartSettings {
  gender: NameGender;
  local: boolean;
  random: () => number;
}

export interface FantasyWord {
  word: string;
  parts: string[];
}

export interface FantasyDetailedPick {
  pick: NamePick;
  givenParts: string[];
  surnameParts: string[];
}

const FANTASY_PREFIX = "fantasy:";
const FANTASY_ORDER = 3;
const FANTASY_MIN_LENGTH = 4;
const FANTASY_MAX_LENGTH = 14;
const FANTASY_VOWELS = /[aeiouy]{3}/;
const FANTASY_CONSONANTS = /[^aeiouy]{4}/;
const FANTASY_DOUBLE_VOWEL = /([aeiou])\1/;
const FANTASY_PRIMARY_SHARE = 0.55;
const FANTASY_MIDDLE_CHANCE = 0.4;
const EMPTY_SOURCE: ReadonlySet<string> = new Set();

function pickIndex(length: number, random: () => number): number {
  return Math.min(length - 1, Math.max(0, Math.floor(random() * length)));
}

function uniqueNames(lists: readonly (readonly string[])[]): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const list of lists) {
    for (const name of list) {
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      names.push(name);
    }
  }
  return names;
}

function buildMarkov(names: readonly string[]): MarkovModel {
  const transitions = new Map<string, string[]>();
  const examples = new Set<string>();
  for (const rawName of names) {
    const name = rawName.toLowerCase();
    examples.add(name);
    const padded = `${"^".repeat(FANTASY_ORDER)}${name}$`;
    for (let i = FANTASY_ORDER; i < padded.length; i += 1) {
      const context = padded.slice(i - FANTASY_ORDER, i);
      const next = padded[i]!;
      const options = transitions.get(context);
      if (options) options.push(next);
      else transitions.set(context, [next]);
    }
  }
  return { transitions, examples, fallback: names[0]?.toLowerCase() ?? "" };
}

function loadCompound(raw: RawFantasyCompound | undefined): CompoundModel | undefined {
  if (!raw || raw.prefixes.length === 0 || raw.suffixes.length === 0) return undefined;
  return { prefixes: [...raw.prefixes], suffixes: [...raw.suffixes] };
}

function loadSyllables(raw: RawFantasySyllables | undefined): SyllableModel | undefined {
  if (!raw || raw.starts.length === 0 || raw.middles.length === 0 || raw.ends.length === 0) {
    return undefined;
  }
  return { starts: [...raw.starts], middles: [...raw.middles], ends: [...raw.ends] };
}

function loadRules(raw: RawFantasyRules | undefined): StyleFitRules {
  return {
    require: (raw?.require ?? []).map((pattern) => new RegExp(pattern)),
    ban: (raw?.ban ?? []).map((pattern) => new RegExp(pattern)),
    ...(raw?.maxLength !== undefined ? { maxLength: raw.maxLength } : {}),
  };
}

function addCompoundSourceNames(compound: CompoundModel | undefined, into: Set<string>): void {
  if (!compound) return;
  for (const prefix of compound.prefixes) {
    into.add(prefix.toLowerCase());
    for (const suffix of compound.suffixes) into.add(`${prefix}${suffix}`.toLowerCase());
  }
  for (const suffix of compound.suffixes) into.add(suffix.toLowerCase());
}

function loadFantasyStyle(rawStyle: RawFantasyStyle): FantasyStyleData {
  const f = rawStyle.given?.F ?? [];
  const m = rawStyle.given?.M ?? [];
  const anyRaw = rawStyle.given?.any ?? [];
  const given: FantasyStyleData["given"] = {};
  if (f.length > 0) given.F = buildMarkov(f);
  if (m.length > 0) given.M = buildMarkov(m);
  const any = uniqueNames([f, m, anyRaw]);
  if (any.length > 0) given.any = buildMarkov(any);
  const compound = loadCompound(rawStyle.compound);
  const surnameCompound = loadCompound(rawStyle.surnameCompound);
  const sourceNames = new Set<string>();
  for (const name of any) sourceNames.add(name.toLowerCase());
  addCompoundSourceNames(compound, sourceNames);
  addCompoundSourceNames(surnameCompound, sourceNames);
  return {
    place: `${FANTASY_PREFIX}${rawStyle.id}`,
    id: rawStyle.id,
    name: rawStyle.name,
    aliases: rawStyle.aliases ?? [],
    given,
    compound,
    surnameCompound,
    syllables: loadSyllables(rawStyle.syllables),
    rules: loadRules(rawStyle.rules),
    sourceNames,
  };
}

const FILE = raw as unknown as FantasyFile;

export const FANTASY: readonly FantasyStyleData[] = (FILE.fantasy ?? []).map(loadFantasyStyle);
export const FANTASY_BY_PLACE = new Map(FANTASY.map((style) => [style.place, style]));

export function fantasyData(place: string): FantasyStyleData | undefined {
  const trimmed = place.trim();
  return FANTASY_BY_PLACE.get(trimmed) ?? FANTASY_BY_PLACE.get(trimmed.toLowerCase());
}

function fantasyWordTokens(style: FantasyStyleData, word: string): string[] {
  const lower = word.toLowerCase();
  const tokens = new Set<string>();
  const addCompound = (compound: CompoundModel | undefined) => {
    if (!compound) return;
    for (const prefix of compound.prefixes) {
      const lowerPrefix = prefix.toLowerCase();
      if (!lower.startsWith(lowerPrefix)) continue;
      const suffix = lower.slice(lowerPrefix.length);
      if (compound.suffixes.some((item) => item.toLowerCase() === suffix)) {
        tokens.add(lowerPrefix);
        tokens.add(suffix);
      }
    }
  };
  addCompound(style.compound);
  addCompound(style.surnameCompound);
  const syllables = style.syllables;
  if (syllables) {
    for (const start of syllables.starts) {
      const lowerStart = start.toLowerCase();
      if (!lower.startsWith(lowerStart)) continue;
      for (const end of syllables.ends) {
        const lowerEnd = end.toLowerCase();
        if (!lower.endsWith(lowerEnd)) continue;
        if (lowerStart.length + lowerEnd.length > lower.length) continue;
        const middle = lower.slice(lowerStart.length, lower.length - lowerEnd.length);
        if (middle === "") {
          if (lowerStart.length + lowerEnd.length === lower.length) {
            tokens.add(lowerStart);
            tokens.add(lowerEnd);
          }
        } else if (syllables.middles.some((item) => item.toLowerCase() === middle)) {
          tokens.add(lowerStart);
          tokens.add(middle);
          tokens.add(lowerEnd);
        }
      }
    }
  }
  return [...tokens];
}

export function namePartTokens(place: string, name: string): string[] {
  const style = fantasyData(place);
  if (!style || !name) return [];
  return fantasyWordTokens(style, name);
}

function fantasyGivenModel(style: FantasyStyleData, gender: NameGender): MarkovModel | undefined {
  if (gender === "f") return style.given.F ?? style.given.any ?? style.given.M;
  if (gender === "m") return style.given.M ?? style.given.any ?? style.given.F;
  return style.given.any ?? style.given.F ?? style.given.M;
}

export function fantasyHasGiven(style: FantasyStyleData): boolean {
  return !!style.compound || !!style.syllables || !!fantasyGivenModel(style, "any");
}

export function fantasyHasSurname(style: FantasyStyleData): boolean {
  return (
    !!style.compound ||
    !!style.surnameCompound ||
    !!style.syllables ||
    !!fantasyGivenModel(style, "any")
  );
}

function capitalizeFantasy(word: string): string {
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
}

function fantasyFitsStyle(word: string, rules: StyleFitRules): boolean {
  if (rules.maxLength !== undefined && word.length > rules.maxLength) return false;
  if (rules.require.length > 0 && !rules.require.some((pattern) => pattern.test(word))) {
    return false;
  }
  if (rules.ban.some((pattern) => pattern.test(word))) return false;
  return true;
}

function validFantasyWord(
  word: string,
  source: ReadonlySet<string>,
  rules: StyleFitRules,
  avoid?: string,
): boolean {
  if (word.length < FANTASY_MIN_LENGTH || word.length > FANTASY_MAX_LENGTH) return false;
  if (!/^[a-z]+$/.test(word)) return false;
  if (source.has(word)) return false;
  if (avoid && word === avoid.toLowerCase()) return false;
  if (FANTASY_VOWELS.test(word) || FANTASY_CONSONANTS.test(word)) return false;
  if (FANTASY_DOUBLE_VOWEL.test(word)) return false;
  if (!fantasyFitsStyle(word, rules)) return false;
  return true;
}

export function fantasyMarkovWord(
  model: MarkovModel,
  rules: StyleFitRules,
  random: () => number,
  avoid?: string,
): string | null {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    let context = "^".repeat(FANTASY_ORDER);
    let word = "";
    for (let step = 0; step < 24; step += 1) {
      const options = model.transitions.get(context);
      if (!options) break;
      const next = options[pickIndex(options.length, random)]!;
      if (next === "$") break;
      word += next;
      if (word.length > FANTASY_MAX_LENGTH) break;
      context = `${context}${next}`.slice(-FANTASY_ORDER);
    }
    if (validFantasyWord(word, model.examples, rules, avoid)) return capitalizeFantasy(word);
  }
  for (const example of model.examples) {
    if (validFantasyWord(example, EMPTY_SOURCE, rules, avoid)) return capitalizeFantasy(example);
  }
  const fallback = (model.fallback || "Aerin").toLowerCase();
  if (validFantasyWord(fallback, EMPTY_SOURCE, rules, avoid)) return capitalizeFantasy(fallback);
  return null;
}

function partsUsable(parts: readonly string[], used: ReadonlySet<string>): boolean {
  const local = new Set<string>();
  for (const part of parts) {
    if (used.has(part) || local.has(part)) return false;
    local.add(part);
  }
  return true;
}

function fantasySyllableWord(
  style: FantasyStyleData,
  settings: FantasyPartSettings,
  avoid: string | undefined,
  used: ReadonlySet<string>,
): FantasyWord | null {
  const model = style.syllables;
  if (!model) return null;
  const make = (start: string, middle: string, end: string): FantasyWord | null => {
    const word = `${start}${middle}${end}`.toLowerCase();
    const parts = [start, middle, end].filter(Boolean).map((part) => part.toLowerCase());
    if (!partsUsable(parts, used)) return null;
    if (!validFantasyWord(word, style.sourceNames, style.rules, avoid)) return null;
    return { word: capitalizeFantasy(word), parts };
  };
  for (let attempt = 0; attempt < 160; attempt += 1) {
    const start = model.starts[pickIndex(model.starts.length, settings.random)]!;
    const middle =
      settings.random() < FANTASY_MIDDLE_CHANCE
        ? model.middles[pickIndex(model.middles.length, settings.random)]!
        : "";
    const end = model.ends[pickIndex(model.ends.length, settings.random)]!;
    const result = make(start, middle, end);
    if (result) return result;
  }
  for (const start of model.starts) {
    for (const end of model.ends) {
      const result = make(start, "", end);
      if (result) return result;
    }
  }
  for (const start of model.starts) {
    for (const middle of model.middles) {
      for (const end of model.ends) {
        const result = make(start, middle, end);
        if (result) return result;
      }
    }
  }
  return null;
}

function validFantasyCompound(word: string, style: FantasyStyleData, avoid?: string): boolean {
  const lower = word.toLowerCase();
  if (avoid && lower === avoid.toLowerCase()) return false;
  return fantasyFitsStyle(lower, style.rules);
}

export function fantasyCompoundWord(
  style: FantasyStyleData,
  model: CompoundModel,
  random: () => number,
  avoid: string | undefined,
  used: ReadonlySet<string>,
): FantasyWord | null {
  const prefixAt = pickIndex(model.prefixes.length, random);
  const suffixAt = pickIndex(model.suffixes.length, random);
  const shifts = Math.max(model.prefixes.length, model.suffixes.length);
  const make = (prefix: string, suffix: string): FantasyWord | null => {
    const word = `${prefix}${suffix.toLowerCase()}`;
    const parts = [prefix.toLowerCase(), suffix.toLowerCase()];
    if (!partsUsable(parts, used)) return null;
    if (!validFantasyCompound(word, style, avoid)) return null;
    return { word, parts };
  };
  for (let shift = 0; shift < shifts; shift += 1) {
    const prefix = model.prefixes[(prefixAt + shift) % model.prefixes.length]!;
    const suffix = model.suffixes[(suffixAt + shift) % model.suffixes.length]!;
    const result = make(prefix, suffix);
    if (result) return result;
  }
  for (let attempt = 0; attempt < 160; attempt += 1) {
    const prefix = model.prefixes[pickIndex(model.prefixes.length, random)]!;
    const suffix = model.suffixes[pickIndex(model.suffixes.length, random)]!;
    const result = make(prefix, suffix);
    if (result) return result;
  }
  for (const prefix of model.prefixes) {
    for (const suffix of model.suffixes) {
      const result = make(prefix, suffix);
      if (result) return result;
    }
  }
  return null;
}

export function pickFantasyPart(
  style: FantasyStyleData,
  part: NamePart,
  settings: FantasyPartSettings,
  avoid: string | undefined,
  used: ReadonlySet<string>,
): FantasyWord | null {
  if (style.syllables && settings.random() >= FANTASY_PRIMARY_SHARE) {
    const word = fantasySyllableWord(style, settings, avoid, used);
    if (word) return word;
  }
  if (part === "given") {
    if (style.compound) {
      return fantasyCompoundWord(style, style.compound, settings.random, avoid, used);
    }
    const model = fantasyGivenModel(style, settings.gender);
    if (!model) return null;
    const word = fantasyMarkovWord(model, style.rules, settings.random, avoid);
    return word ? { word, parts: [] } : null;
  }
  if (style.compound) {
    return fantasyCompoundWord(style, style.compound, settings.random, avoid, used);
  }
  if (style.surnameCompound) {
    return fantasyCompoundWord(style, style.surnameCompound, settings.random, avoid, used);
  }
  const model = fantasyGivenModel(style, settings.gender);
  if (!model) return null;
  const word = fantasyMarkovWord(model, style.rules, settings.random, avoid);
  return word ? { word, parts: [] } : null;
}

export function fantasyOnceWithParts(
  style: FantasyStyleData,
  settings: FantasyPartSettings,
  avoidGiven?: string,
  avoidSurname?: string,
  avoidParts?: readonly string[],
): FantasyDetailedPick {
  const used = new Set((avoidParts ?? []).map((part) => part.toLowerCase()));
  const givenPick = pickFantasyPart(style, "given", settings, avoidGiven, used);
  const givenParts = givenPick?.parts ?? [];
  for (const part of givenParts) used.add(part);
  const given = givenPick?.word;
  const surnamePick = pickFantasyPart(style, "surname", settings, avoidSurname ?? given, used);
  const surname = surnamePick?.word;
  const full = [given, surname].filter(Boolean).join(" ");
  return {
    pick: {
      ...(given ? { given } : {}),
      ...(surname ? { surname } : {}),
      full,
      country: style.place,
    },
    givenParts: [...givenParts],
    surnameParts: surnamePick?.parts ?? [],
  };
}

export function pickFantasyName(style: FantasyStyleData, options: PickNameOptions): NamePick {
  const settings: FantasyPartSettings = {
    gender: options.gender ?? "any",
    local: false,
    random: options.random ?? Math.random,
  };
  const repeated = (pick: NamePick) =>
    (!!options.avoid && pick.full === options.avoid) ||
    (!!options.avoidGiven && pick.given === options.avoidGiven) ||
    (!!options.avoidSurname && pick.surname === options.avoidSurname);
  const tries = options.avoid || options.avoidGiven || options.avoidSurname ? 6 : 1;
  let detail = fantasyOnceWithParts(
    style,
    settings,
    options.avoidGiven,
    options.avoidSurname,
    options.avoidParts,
  );
  for (let i = 1; i < tries && repeated(detail.pick); i += 1) {
    detail = fantasyOnceWithParts(
      style,
      settings,
      options.avoidGiven,
      options.avoidSurname,
      options.avoidParts,
    );
  }
  return detail.pick;
}
