/**
 * In-world dates are free text, because every world has its own calendar. To put
 * them in order we derive a number from the common shapes, and return null when
 * we cannot, rather than guess.
 *
 * Understood: "312", "312-04-15", "312/4", "Year 312", "312 AE", "-40", "40 BE",
 * "Third Age 312". Eras come from project settings, as `{ name, offset, negative }`.
 * Read them with `getEras()` wherever dates are put in order.
 *
 * A project can also name its months, as `{ months: [{ name, days }] }`. Then "15 Frostmoot
 * 312", "Frostmoot 15th 312", "312 Frostmoot 15" and "15 Frostmoot 312 AE" are understood
 * too, and sort exactly where "312-04-15" would if Frostmoot is the fourth month. The parts
 * can come in any order, and a day can be plain digits, an ordinal with a suffix or a
 * spelled-out ordinal such as "thirteenth". Two plain numbers pick the larger for the year,
 * unless an era is attached to one. Read both with `getDateContext()`, or just use
 * `getEras()`: the list it returns brings the calendar along, so `parseStoryDate(text, await
 * getEras())` reads the project's months. Pass a calendar, or null, to say otherwise.
 *
 * A project without its own months uses the everyday ones, so "Thursday, October 13, 2022",
 * "13 Oct 2022" and "October 2022" sort exactly where "2022-10-13" would. A weekday in front
 * is left out, and the names can be English or the interface language's.
 */

import * as api from "./api";
import { currentLocale, t } from "./i18n";

export interface Era {
  /** As written in dates, for example "AE" or "Third Age". Case-insensitive. */
  name: string;
  /** Added to the year so that eras sort correctly against each other. */
  offset: number;
  /** Years count backwards in this era, like BC. */
  negative?: boolean;
}

export interface CalendarMonth {
  name: string;
  /** The month's length. A sort key holds two digits for the day, so 99 at most. */
  days: number;
}

/** A project's own months, in the order they fall in a year. */
export interface Calendar {
  months: CalendarMonth[];
}

/** What it takes to read the project's dates. */
export interface DateContext {
  eras: Era[];
  calendar?: Calendar | null;
}

/** A date taken apart. The year has its era applied. Zero means the month or day is not given. */
export interface StoryDateParts {
  year: number;
  month: number;
  day: number;
}

/** A sort key holds two digits each for the month and the day. */
export const MAX_MONTHS = 99;
export const MAX_MONTH_DAYS = 99;

const calendarsOfEras = new WeakMap<Era[], Calendar>();

// ---- Month and weekday names ---------------------------------------------------------

const EVERYDAY_MONTHS: CalendarMonth[] = (
  [
    ["January", 31],
    ["February", 29],
    ["March", 31],
    ["April", 30],
    ["May", 31],
    ["June", 30],
    ["July", 31],
    ["August", 31],
    ["September", 30],
    ["October", 31],
    ["November", 30],
    ["December", 31],
  ] as const
).map(([name, days]) => ({ name, days }));

/** Shortenings people write that `Intl` does not give. */
const EXTRA_MONTH_NAMES: [string, number][] = [["sept", 8]];
const EXTRA_WEEKDAY_NAMES = ["tues", "weds", "thur", "thurs"];

/** A name for a month, in lowercase, and which month it is, counting from 0. */
interface MonthName {
  name: string;
  index: number;
}

/** The months a date may name: the project's own, or the everyday ones. */
interface MonthNames {
  months: CalendarMonth[];
  names: MonthName[];
  everyday: boolean;
}

function tidyName(name: string): string {
  return name.replace(/\.$/, "").trim().toLowerCase();
}

/** The names `Intl` gives each month or weekday, long and short, in a language. */
function intlNames(
  locale: string,
  kind: "month" | "weekday",
  count: number,
  dateOf: (i: number) => number,
): string[][] {
  const out: string[][] = Array.from({ length: count }, () => []);
  const styles: Intl.DateTimeFormatOptions[] =
    kind === "month"
      ? [
          { month: "long" },
          { month: "short" },
          { month: "long", day: "numeric" },
          { month: "short", day: "numeric" },
        ]
      : [{ weekday: "long" }, { weekday: "short" }];
  try {
    for (const style of styles) {
      const format = new Intl.DateTimeFormat(locale, { ...style, timeZone: "UTC" });
      for (let i = 0; i < count; i += 1) {
        const part = format.formatToParts(dateOf(i)).find((p) => p.type === kind)?.value;
        if (part && /\p{L}/u.test(part)) out[i]!.push(tidyName(part));
      }
    }
  } catch {
    // A language Intl does not know adds no names.
  }
  return out;
}

function everydayLocales(): string[] {
  const locale = currentLocale();
  return locale && !/^en\b/i.test(locale) ? ["en", locale] : ["en"];
}

interface EverydayNames {
  months: MonthNames;
  /** Longest first, so "thursday" is tried before "thu". */
  weekdays: string[];
}

const everydayCache = new Map<string, EverydayNames>();

function everydayNames(): EverydayNames {
  const locales = everydayLocales();
  const key = locales.join("|");
  const cached = everydayCache.get(key);
  if (cached) return cached;
  const monthNames = new Map<string, number>();
  const weekdays = new Set<string>(EXTRA_WEEKDAY_NAMES);
  EVERYDAY_MONTHS.forEach((month, index) => monthNames.set(month.name.toLowerCase(), index));
  for (const [name, index] of EXTRA_MONTH_NAMES) monthNames.set(name, index);
  for (const locale of locales) {
    intlNames(locale, "month", 12, (i) => Date.UTC(2001, i, 15)).forEach((names, index) => {
      for (const name of names) if (!monthNames.has(name)) monthNames.set(name, index);
    });
    // 7 January 2001 was a Sunday.
    for (const names of intlNames(locale, "weekday", 7, (i) => Date.UTC(2001, 0, 7 + i))) {
      for (const name of names) weekdays.add(name);
    }
  }
  const result: EverydayNames = {
    months: {
      months: EVERYDAY_MONTHS,
      names: [...monthNames].map(([name, index]) => ({ name, index })),
      everyday: true,
    },
    weekdays: [...weekdays].sort((a, b) => b.length - a.length),
  };
  everydayCache.set(key, result);
  return result;
}

function monthNamesFor(calendar: Calendar | null): MonthNames {
  if (calendar?.months.length) {
    return {
      months: calendar.months,
      names: calendar.months.map((month, index) => ({
        name: month.name.replace(/\s+/g, " ").trim().toLowerCase(),
        index,
      })),
      everyday: false,
    };
  }
  return everydayNames().months;
}

/** The text without a weekday in front, as in "Thursday, 13 October 2022", or null if it has none. */
function withoutWeekday(text: string): string | null {
  const lower = text.toLowerCase();
  for (const name of everydayNames().weekdays) {
    if (!lower.startsWith(name)) continue;
    const gap = /^\.?,?\s+/.exec(text.slice(name.length));
    if (gap) return text.slice(name.length + gap[0].length).trim() || null;
  }
  return null;
}

/** The calendar to use: the one given, or the one that came with the eras from `getEras()`. */
export function calendarFor(eras: Era[], calendar?: Calendar | null): Calendar | null {
  return calendar === undefined ? (calendarsOfEras.get(eras) ?? null) : calendar;
}

interface EraSplit {
  era?: Era;
  rest: string;
}

function splitEra(text: string, eras: Era[]): EraSplit {
  const lower = text.toLowerCase();
  for (const candidate of [...eras].sort((a, b) => b.name.length - a.name.length)) {
    const name = candidate.name.toLowerCase();
    if (lower.startsWith(`${name} `))
      return { era: candidate, rest: text.slice(name.length).trim() };
    if (lower.endsWith(` ${name}`))
      return { era: candidate, rest: text.slice(0, -name.length).trim() };
  }
  return { rest: text };
}

function eraYear(year: number, era: Era | undefined): number {
  if (era?.negative) return era.offset - year;
  return (era?.offset ?? 0) + year;
}

function numericParts(text: string, era: Era | undefined): StoryDateParts | null {
  const match = /^(-?\d+)(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?$/.exec(
    text.replace(/^year\s+/i, ""),
  );
  if (!match) return null;
  return {
    year: eraYear(Number(match[1]), era),
    month: match[2] ? Number(match[2]) : 0,
    day: match[3] ? Number(match[3]) : 0,
  };
}

const DAY_FIRST = /^(?:the\s+)?(\d+)(?:st|nd|rd|th)?\s+(?:of\s+)?/i;
/** "15, 312", or "15 312" when a year follows, so that "Frostmoot 15 AE" is still the year 15. */
const DAY_AFTER_MONTH = /^(\d+)(?:st|nd|rd|th)?(?:\s*,\s*|\s+(?=-?\d))/i;

/** The month a text starts with. A longer name wins, so "Frostmoot" is not read as "Frost". */
function monthAtStart(lower: string, names: MonthName[]): MonthName | null {
  let best: MonthName | null = null;
  for (const candidate of names) {
    if (!lower.startsWith(candidate.name)) continue;
    const after = lower[candidate.name.length];
    if (after !== undefined && !/[\s,.]/.test(after)) continue;
    if (!best || candidate.name.length > best.name.length) best = candidate;
  }
  return best;
}

/** English number words used by spelled-out ordinals such as "thirteenth" and "one hundred third". */
const CARDINAL_ONES: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};
const CARDINAL_TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const ORDINAL_ONES: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
};
const ORDINAL_TENS: Record<string, number> = {
  twentieth: 20,
  thirtieth: 30,
  fortieth: 40,
  fiftieth: 50,
  sixtieth: 60,
  seventieth: 70,
  eightieth: 80,
  ninetieth: 90,
};

function parseOrdinalUnder100(words: string[]): number | null {
  if (words.length === 1) {
    const word = words[0]!;
    return ORDINAL_ONES[word] ?? ORDINAL_TENS[word] ?? null;
  }
  if (words.length === 2) {
    const tens = CARDINAL_TENS[words[0]!];
    const ones = ORDINAL_ONES[words[1]!];
    if (tens !== undefined && ones !== undefined) return tens + ones;
  }
  return null;
}

function parseOrdinalWords(words: string[]): number | null {
  if (words.length === 0) return null;
  const first = words[0]!;
  if (first === "hundredth" && words.length === 1) return 100;
  if (words.length >= 2 && (words[1] === "hundred" || words[1] === "hundredth")) {
    const multiplier = first === "a" ? 1 : CARDINAL_ONES[first];
    if (multiplier === undefined) return null;
    if (words[1] === "hundredth") return words.length === 2 ? multiplier * 100 : null;
    const rest = words[2] === "and" ? words.slice(3) : words.slice(2);
    if (rest.length === 0) return null;
    const tail = parseOrdinalUnder100(rest);
    return tail === null ? null : multiplier * 100 + tail;
  }
  return parseOrdinalUnder100(words);
}

/** Reads a spelled-out ordinal at a position, such as "tenth", "twenty-first" or "one hundred third". */
function ordinalWordsAt(text: string, pos: number): { value: number; end: number } | null {
  const words: string[] = [];
  const ends: number[] = [];
  let i = pos;
  const letter = /\p{L}/u;
  while (words.length < 6 && i < text.length && letter.test(text[i]!)) {
    const start = i;
    while (i < text.length && letter.test(text[i]!)) i += 1;
    words.push(text.slice(start, i));
    ends.push(i);
    if (i >= text.length) break;
    if (text[i] === "-") {
      i += 1;
      continue;
    }
    if (text[i] === " ") {
      let j = i;
      while (j < text.length && text[j] === " ") j += 1;
      if (j < text.length && letter.test(text[j]!)) {
        i = j;
        continue;
      }
    }
    break;
  }
  for (let count = words.length; count >= 1; count -= 1) {
    const value = parseOrdinalWords(words.slice(0, count));
    if (value !== null) return { value, end: ends[count - 1]! };
  }
  return null;
}

interface MonthMatch {
  name: string;
  index: number;
  month: CalendarMonth;
}

interface EraMatch {
  name: string;
  era: Era;
}

type NamedToken =
  | { kind: "month"; index: number; month: CalendarMonth; start: number; end: number }
  | { kind: "era"; era: Era }
  | { kind: "day"; value: number }
  | { kind: "number"; value: number };

function nameEnds(text: string, end: number): boolean {
  const after = text[end];
  return after === undefined || /[\s,.]/.test(after);
}

function monthAt(text: string, pos: number, names: MonthNames): MonthMatch | null {
  let best: MonthMatch | null = null;
  for (const candidate of names.names) {
    if (!text.startsWith(candidate.name, pos)) continue;
    const end = pos + candidate.name.length;
    if (!nameEnds(text, end)) continue;
    if (!best || candidate.name.length > best.name.length) {
      best = {
        name: candidate.name,
        index: candidate.index,
        month: names.months[candidate.index]!,
      };
    }
  }
  return best;
}

function eraAt(text: string, pos: number, eras: Era[]): EraMatch | null {
  let best: EraMatch | null = null;
  for (const era of eras) {
    const name = era.name.replace(/\s+/g, " ").trim().toLowerCase();
    if (!name || !text.startsWith(name, pos)) continue;
    if (!nameEnds(text, pos + name.length)) continue;
    if (!best || name.length > best.name.length) best = { name, era };
  }
  return best;
}

/** Splits a named date into tokens, in any order, or returns null for anything it cannot read. */
function tokensOfNamed(input: string, eras: Era[], names: MonthNames): NamedToken[] | null {
  const text = input.replace(/\s+/g, " ").trim().toLowerCase();
  if (!text) return null;
  const tokens: NamedToken[] = [];
  let pos = 0;
  while (pos < text.length) {
    const ch = text[pos]!;
    if (/[\s,.]/.test(ch)) {
      pos += 1;
      continue;
    }
    const month = monthAt(text, pos, names);
    const era = eraAt(text, pos, eras);
    if (month && (!era || month.name.length >= era.name.length)) {
      const end = pos + month.name.length;
      tokens.push({ kind: "month", index: month.index, month: month.month, start: pos, end });
      pos = end;
      continue;
    }
    if (era) {
      tokens.push({ kind: "era", era: era.era });
      pos += era.name.length;
      continue;
    }
    const ordinal = ordinalWordsAt(text, pos);
    if (ordinal) {
      tokens.push({ kind: "day", value: ordinal.value });
      pos = ordinal.end;
      continue;
    }
    const number = /^(-?)(\d+)(st|nd|rd|th)?/.exec(text.slice(pos));
    if (number) {
      const end = pos + number[0].length;
      const after = text[end];
      if (after === undefined || !/[\p{L}\p{N}]/u.test(after)) {
        if (number[3]) {
          if (number[1]) return null;
          tokens.push({ kind: "day", value: Number(number[2]) });
        } else {
          tokens.push({ kind: "number", value: Number(`${number[1]}${number[2]}`) });
        }
        pos = end;
        continue;
      }
    }
    const word = /^\p{L}+/u.exec(text.slice(pos))?.[0];
    if (word) {
      const end = pos + word.length;
      if (word === "the" || word === "year") {
        pos = end;
        continue;
      }
      if (word === "of" || word === "in") {
        let look = end;
        while (look < text.length && /[\s,.]/.test(text[look]!)) look += 1;
        const yearWord = text.startsWith("year", look) && nameEnds(text, look + 4);
        if (monthAt(text, look, names) || yearWord) {
          pos = end;
          continue;
        }
        return null;
      }
    }
    return null;
  }
  return tokens;
}

interface NamedReading {
  monthToken: Extract<NamedToken, { kind: "month" }>;
  day: number;
  dayGiven: boolean;
  year: number;
}

function readNamedTokens(tokens: NamedToken[]): NamedReading | null {
  const monthTokens = tokens.filter(
    (token): token is Extract<NamedToken, { kind: "month" }> => token.kind === "month",
  );
  if (monthTokens.length !== 1) return null;
  const monthToken = monthTokens[0]!;
  const eraTokens = tokens.filter(
    (token): token is Extract<NamedToken, { kind: "era" }> => token.kind === "era",
  );
  if (eraTokens.length > 1) return null;
  const era = eraTokens[0]?.era;
  const explicitDays = tokens.filter(
    (token): token is Extract<NamedToken, { kind: "day" }> => token.kind === "day",
  );
  if (explicitDays.length > 1) return null;
  const numbers = tokens.filter(
    (token): token is Extract<NamedToken, { kind: "number" }> => token.kind === "number",
  );

  let day = 0;
  let dayGiven = false;
  let year: number;
  if (explicitDays.length === 1) {
    if (numbers.length > 1) return null;
    day = explicitDays[0]!.value;
    dayGiven = true;
    year = numbers.length === 1 ? numbers[0]!.value : 0;
  } else if (numbers.length === 0) {
    return null;
  } else if (numbers.length === 1) {
    year = numbers[0]!.value;
  } else if (numbers.length === 2) {
    const [first, second] = numbers as [(typeof numbers)[number], (typeof numbers)[number]];
    let yearToken: (typeof numbers)[number] | null = null;
    if (first.value < 0 && second.value >= 0) yearToken = first;
    else if (second.value < 0 && first.value >= 0) yearToken = second;
    else if (second.value === 0 && first.value > 0) yearToken = second;
    else if (eraTokens[0]) {
      const at = tokens.indexOf(eraTokens[0]);
      const before = tokens[at - 1];
      const after = tokens[at + 1];
      const shortName = eraTokens[0].era.name.trim().length <= 4;
      if (before?.kind === "number" && shortName) yearToken = before;
      else if (after?.kind === "number") {
        if (at === 0 && !shortName) yearToken = first.value <= second.value ? first : second;
        else yearToken = after;
      } else if (before?.kind === "number") {
        yearToken = before;
      }
    }
    if (!yearToken) yearToken = first.value > second.value ? first : second;
    const other = yearToken === first ? second : first;
    year = yearToken.value;
    day = other.value;
    dayGiven = true;
  } else {
    return null;
  }

  return {
    monthToken,
    day,
    dayGiven,
    year: era ? eraYear(year, era) : year,
  };
}

/** Reads named dates in any part order, with any ordinal day and with an era on the year. */
function namedParts(text: string, eras: Era[], names: MonthNames): StoryDateParts | null {
  const tokens = tokensOfNamed(text, eras, names);
  if (!tokens) return null;
  const reading = readNamedTokens(tokens);
  if (!reading) return null;
  const month = reading.monthToken.month;
  if (reading.dayGiven && (reading.day < 1 || reading.day > month.days)) return null;
  return {
    year: reading.year,
    month: reading.monthToken.index + 1,
    day: reading.dayGiven ? reading.day : 0,
  };
}

/**
 * Takes a date apart, or returns null if it cannot be ordered. Use this rather than the sort
 * key when working out how much time lies between two dates.
 */
export function parseStoryDateParts(
  input: string,
  eras: Era[] = [],
  calendar?: Calendar | null,
): StoryDateParts | null {
  const text = input.trim();
  if (!text) return null;
  const names = monthNamesFor(calendarFor(eras, calendar));
  const parts = partsOf(text, eras, names);
  if (parts) return parts;
  const dated = withoutWeekday(text);
  return dated ? partsOf(dated, eras, names) : null;
}

function partsOf(text: string, eras: Era[], names: MonthNames): StoryDateParts | null {
  const { era, rest } = splitEra(text, eras);
  const numeric = numericParts(rest, era);
  if (numeric) return numeric;
  // A month's name can begin like an era's, so the whole text gets the first try.
  const whole = namedParts(text, eras, names);
  if (whole || !era) return whole;
  const named = namedParts(rest, [], names);
  return named && { ...named, year: eraYear(named.year, era) };
}

/** The sort key for a date taken apart. */
export function sortKeyOf(parts: StoryDateParts): number {
  // Months and days run forward inside a year even when the years count backwards.
  return parts.year + parts.month / 100 + parts.day / 10000;
}

export function parseStoryDate(
  input: string,
  eras: Era[] = [],
  calendar?: Calendar | null,
): number | null {
  const parts = parseStoryDateParts(input, eras, calendar);
  return parts ? sortKeyOf(parts) : null;
}

/** The year a sort key falls in. Parts of a year always sort above the year itself. */
export function storyYear(sort: number): number {
  return Math.floor(sort);
}

/** Takes a sort key apart again. A sort key holds exactly what a date said. */
export function partsOfSort(sort: number): StoryDateParts {
  const year = storyYear(sort);
  const within = Math.round((sort - year) * 10000);
  return { year, month: Math.floor(within / 100), day: within % 100 };
}

// ---- Time between dates -------------------------------------------------------------

/** A plain year when a project has no calendar: twelve months, none longer than 31 days. */
const PLAIN_MONTHS = 12;
const PLAIN_DAYS = 31;

function yearLength(calendar: Calendar): number {
  return calendar.months.reduce((total, month) => total + month.days, 0);
}

function fitsCalendar(parts: StoryDateParts, calendar: Calendar): boolean {
  const month = calendar.months[parts.month - 1];
  return !!month && parts.day <= month.days;
}

/** How far through its year a date falls, from 0 up to but not including 1. */
function positionInYear(
  parts: StoryDateParts,
  useDay: boolean,
  calendar: Calendar | null,
  plain: boolean,
): number {
  const day = useDay ? parts.day - 1 : 0;
  if (calendar) {
    const before = calendar.months
      .slice(0, parts.month - 1)
      .reduce((total, month) => total + month.days, 0);
    return (before + day) / yearLength(calendar);
  }
  if (plain) return (parts.month - 1 + day / PLAIN_DAYS) / PLAIN_MONTHS;
  // Past anything a calendar we know of holds. This still keeps them in order.
  return (parts.month - 1 + day / (MAX_MONTH_DAYS + 1)) / (MAX_MONTHS + 1);
}

/**
 * Years from one date to another, negative if it runs backwards. It is exact to the coarser
 * of the two dates, so a year alone on either side gives whole years, and it never rounds up
 * past a birthday: 21.99 is still 21 until the day itself.
 */
export function yearsBetween(
  from: StoryDateParts,
  to: StoryDateParts,
  calendar?: Calendar | null,
): number {
  const whole = to.year - from.year;
  if (from.month === 0 || to.month === 0) return whole;
  const useDay = from.day > 0 && to.day > 0;
  const known =
    calendar?.months.length && fitsCalendar(from, calendar) && fitsCalendar(to, calendar)
      ? calendar
      : null;
  const plain = [from, to].every((d) => d.month <= PLAIN_MONTHS && d.day <= PLAIN_DAYS);
  return (
    whole + positionInYear(to, useDay, known, plain) - positionInYear(from, useDay, known, plain)
  );
}

// ---- Explaining and writing dates ---------------------------------------------------

/** What is wrong with a date that seems to use a calendar month. Null if it does not seem to. */
function explainMonthDate(text: string, eras: Era[], names: MonthNames): string | null {
  const tidy = text.replace(/\s+/g, " ").trim();
  const lower = tidy.toLowerCase();
  const tokens = tokensOfNamed(tidy, eras, names);
  if (tokens) {
    const reading = readNamedTokens(tokens);
    if (reading) {
      const label = names.everyday
        ? tidy.slice(reading.monthToken.start, reading.monthToken.end)
        : reading.monthToken.month.name;
      if (reading.dayGiven && (reading.day < 1 || reading.day > reading.monthToken.month.days)) {
        const days = reading.monthToken.month.days;
        return days === 1
          ? t("{month} has 1 day, so it has no day {day}.", { month: label, day: reading.day })
          : t("{month} has {days} days, so it has no day {day}.", {
              month: label,
              days,
              day: reading.day,
            });
      }
      return null;
    }
    const months = tokens.filter((token) => token.kind === "month");
    if (tokens.length === 1 && months.length === 1) {
      const token = months[0]!;
      if (token.kind === "month") {
        const label = names.everyday ? tidy.slice(token.start, token.end) : token.month.name;
        return t('Add a year, as in "{month} 312".', { month: label });
      }
    }
  }
  const lead = DAY_FIRST.exec(lower);
  const afterDay = lead ? lower.slice(lead[0].length) : lower;
  const found = monthAtStart(afterDay, names.names);
  if (found) {
    const start = lead ? lead[0].length : 0;
    // An everyday month is named as the writer wrote it, in whatever language that was.
    const month = names.everyday
      ? { ...names.months[found.index], name: tidy.slice(start, start + found.name.length) }
      : names.months[found.index];
    let rest = afterDay.slice(found.name.length).replace(/^[\s,.]+/, "");
    let day = lead ? Number(lead[1]) : 0;
    const trailing = lead ? null : DAY_AFTER_MONTH.exec(rest);
    if (trailing) {
      day = Number(trailing[1]);
      rest = rest.slice(trailing[0].length);
    }
    if (day > month!.days! || ((lead || trailing) && day === 0)) {
      return month!.days === 1
        ? t("{month} has 1 day, so it has no day {day}.", { month: month!.name, day })
        : t("{month} has {days} days, so it has no day {day}.", {
            month: month!.name,
            days: month!.days!,
            day,
          });
    }
    if (!/\d/.test(splitEra(rest, eras).rest))
      return t('Add a year, as in "{month} 312".', { month: month!.name });
    return null;
  }
  if (lead && !names.everyday) {
    const unknown = /^(\S.*?),?\s+(?:year\s+)?-?\d+$/i.exec(tidy.slice(lead[0].length));
    if (unknown)
      return t('"{name}" is not a month in this project\'s calendar.', { name: unknown[1]! });
  }
  return null;
}

/** Says why a date cannot be ordered, in words that lead to a fix, in the interface language. */
export function explainStoryDate(
  input: string,
  eras: Era[] = [],
  calendar?: Calendar | null,
): string {
  const trimmed = input.trim();
  if (!trimmed) return t("No date is set.");
  const text = withoutWeekday(trimmed) ?? trimmed;
  const months = calendarFor(eras, calendar);
  const hasMonths = !!months?.months.length;
  const problem = explainMonthDate(text, eras, monthNamesFor(months));
  if (problem) return problem;
  const eraLike = /^(\S.*?)\s+-?\d[\d\-/.]*$/.exec(text) ?? /^-?\d[\d\-/.]*\s+(\S.*)$/.exec(text);
  const candidate = eraLike?.[1];
  // Era names are capitalized, which keeps "sometime in 312" out of this message.
  if (candidate && /^\p{Lu}/u.test(candidate) && !/^year$/i.test(candidate)) {
    const known = eras.some((era) => era.name.toLowerCase() === candidate.toLowerCase());
    if (!known) {
      return hasMonths
        ? t('"{name}" is not a known era or month. Add it in era settings, or change the date.', {
            name: candidate,
          })
        : t('"{name}" is not a known era. Add it in era settings, or change the date.', {
            name: candidate,
          });
    }
  }
  const named = months?.months[0]?.name;
  return named
    ? t(
        "Not a date that can be put in order. Use a year such as 312, 312-04-15 or 15 {month} 312.",
        { month: named },
      )
    : t("Not a date that can be put in order. Use a year such as 312 or 312-04-15.");
}

/** Short eras follow the year, as in "312 AE". Longer names lead, as in "Third Age 3". */
function withEraName(year: number | string, era: Era): string {
  return era.name.length <= 4 ? `${year} ${era.name}` : `${era.name} ${year}`;
}

/** The era a year is best written in, and the year as that era counts it. */
function eraForYear(year: number, eras: Era[]): { era: Era; shown: number } | null {
  const forward = eras
    .filter((era) => !era.negative && era.offset <= year)
    .sort((a, b) => b.offset - a.offset)[0];
  if (forward) return { era: forward, shown: year - forward.offset };
  const backward = eras
    .filter((era) => era.negative && era.offset >= year)
    .sort((a, b) => a.offset - b.offset)[0];
  if (backward) return { era: backward, shown: backward.offset - year };
  return null;
}

/** Writes a year the way the project's eras would, or as a plain number without them. */
export function formatStoryYear(year: number, eras: Era[] = []): string {
  const written = eraForYear(year, eras);
  return written ? withEraName(written.shown, written.era) : String(year);
}

function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

function ordinalSuffix(value: number): string {
  const lastTwo = Math.abs(value) % 100;
  if (lastTwo >= 11 && lastTwo <= 14) return "th";
  switch (Math.abs(value) % 10) {
    case 1:
      return "st";
    case 2:
      return "nd";
    case 3:
      return "rd";
    default:
      return "th";
  }
}

/**
 * Writes a sort key as a date, using the project's month names where it can. What this
 * writes reads back to the same sort key.
 */
export function formatStoryDate(
  sort: number,
  eras: Era[] = [],
  calendar?: Calendar | null,
): string {
  const { year, month, day } = partsOfSort(sort);
  if (month === 0 && day === 0) return formatStoryYear(year, eras);
  const named = calendarFor(eras, calendar)?.months[month - 1];
  if (named && day <= named.days) {
    // An ordinal keeps the day from being read as the year when the day is the larger number.
    const writtenDay = day > year ? `${day}${ordinalSuffix(day)}` : String(day);
    return `${day > 0 ? `${writtenDay} ` : ""}${named.name} ${formatStoryYear(year, eras)}`;
  }
  const within = `-${twoDigits(month)}${day > 0 ? `-${twoDigits(day)}` : ""}`;
  const written = eraForYear(year, eras);
  return written ? withEraName(`${written.shown}${within}`, written.era) : `${year}${within}`;
}

// ---- Settings -----------------------------------------------------------------------

/** Reads stored eras, dropping anything that could not be used to order a date. */
export function parseEras(json: string | null | undefined): Era[] {
  if (!json) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const eras: Era[] = [];
  for (const entry of parsed as Partial<Era>[]) {
    if (!entry || typeof entry.name !== "string" || !entry.name.trim()) continue;
    const offset = Number(entry.offset ?? 0);
    if (!Number.isFinite(offset)) continue;
    const era: Era = { name: entry.name.trim(), offset };
    if (entry.negative) era.negative = true;
    eras.push(era);
  }
  return eras;
}

/**
 * Reads a stored calendar. It is all or nothing: leaving out one bad month would quietly
 * renumber every month after it, and with that every date in the project.
 */
export function parseCalendar(json: string | null | undefined): Calendar | null {
  if (!json) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const entries = (parsed as Partial<Calendar> | null)?.months;
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > MAX_MONTHS) return null;
  const months: CalendarMonth[] = [];
  for (const entry of entries as Partial<CalendarMonth>[]) {
    const name = typeof entry?.name === "string" ? entry.name.replace(/\s+/g, " ").trim() : "";
    const days = Number(entry?.days);
    if (!/\p{L}/u.test(name) || !Number.isInteger(days) || days < 1 || days > MAX_MONTH_DAYS)
      return null;
    months.push({ name, days });
  }
  return { months };
}

const ERAS_META_KEY = "eras";
const CALENDAR_META_KEY = "calendar";

/** The project's eras. Pass them to `parseStoryDate` wherever dates are put in order. */
export async function getEras(): Promise<Era[]> {
  const [stored, calendar] = await Promise.all([api.project.getMeta(ERAS_META_KEY), getCalendar()]);
  const eras = parseEras(stored);
  if (calendar) calendarsOfEras.set(eras, calendar);
  return eras;
}

export async function setEras(eras: Era[]): Promise<void> {
  await api.project.setMeta(ERAS_META_KEY, JSON.stringify(eras));
}

/** The project's own months, or null if it does not name any. */
export async function getCalendar(): Promise<Calendar | null> {
  return parseCalendar(await api.project.getMeta(CALENDAR_META_KEY));
}

/** Null or no months puts the project back on plain numbered dates. */
export async function setCalendar(calendar: Calendar | null): Promise<void> {
  await api.project.setMeta(CALENDAR_META_KEY, JSON.stringify({ months: calendar?.months ?? [] }));
}

/** The eras and calendar together, to pass to `parseStoryDate`. */
export async function getDateContext(): Promise<DateContext> {
  const eras = await getEras();
  return { eras, calendar: calendarFor(eras) };
}
