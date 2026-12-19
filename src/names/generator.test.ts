import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  FANTASY_BY_PLACE,
  fantasyCompoundWord,
  fantasyMarkovWord,
  fantasyOnceWithParts,
  type FantasyStyleData,
  type StyleFitRules,
} from "./fantasy";
import names from "./names.json";
import {
  NAME_COUNTRIES,
  NAME_FANTASY,
  NAME_REGIONS,
  countriesInPlace,
  countryName,
  defaultCountry,
  hasGivenNames,
  hasLocalSpellings,
  hasSurnames,
  isNameCountry,
  isNameFantasy,
  isNamePlace,
  isNameRegion,
  namePartTokens,
  pickName,
  pickNamePart,
  searchPlaces,
} from "./generator";

const first = () => 0;
const syllable = () => 0.75;

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function forcedRandom(firstValue: number, seed: number): () => number {
  const next = seeded(seed);
  let first = true;
  return () => {
    if (first) {
      first = false;
      return firstValue;
    }
    return next();
  };
}

describe("name generator data", () => {
  it("covers every country in the dataset under a known region", () => {
    expect(NAME_COUNTRIES.length).toBe(116);
    expect(NAME_REGIONS.length).toBe(14);
    const regions = new Set(NAME_REGIONS);
    for (const country of NAME_COUNTRIES) {
      expect(country.code).toMatch(/^[A-Z]{2}$/);
      expect(country.name).toBeTruthy();
      expect(regions.has(country.region), country.code).toBe(true);
    }
  });

  it("always returns a full name for every place, gender and spelling", () => {
    for (const country of NAME_COUNTRIES) {
      for (const gender of ["any", "f", "m"] as const) {
        for (const local of [false, true]) {
          for (const random of [first, () => 0.999999]) {
            const pick = pickName({ place: country.code, gender, local, random });
            expect(pick.full.trim(), `${country.code} ${gender} ${local}`).toBeTruthy();
            expect(pick.country).toBe(country.code);
          }
        }
      }
    }
  });
});

describe("pickName", () => {
  it("picks the most common names first", () => {
    expect(pickName({ place: "US", gender: "any", random: first })).toEqual({
      given: "Mary",
      surname: "Smith",
      full: "Mary Smith",
      country: "US",
    });
    expect(pickName({ place: "US", gender: "f", random: first }).given).toBe("Mary");
    expect(pickName({ place: "US", gender: "m", random: first }).given).toBe("James");
  });

  it("merges and dedupes both gender lists for any", () => {
    const pick = pickName({ place: "ZA", gender: "any", random: () => Math.sqrt(10.5 / 16) });
    expect(pick.given).toBe("Lubanzi");
    expect(pick.surname).toBe("Mkhize");
  });

  it("weights picks toward common names as lists grow", () => {
    const data = names as {
      pool: string[];
      countries: { US: { given: { F: number[] } } };
    };
    const usFemale = data.countries.US.given.F;
    const pick = pickName({ place: "US", gender: "f", random: () => 0.5 });
    expect(pick.given).toBe(data.pool[usFemale[Math.floor(0.25 * usFemale.length)]!]);
  });

  it("uses local spellings where present and the Latin name otherwise", () => {
    expect(pickName({ place: "JP", gender: "f", random: first }).full).toBe("Himari Satō");
    expect(pickName({ place: "JP", gender: "f", local: true, random: first })).toEqual({
      given: "陽葵",
      surname: "佐藤",
      full: "陽葵 佐藤",
      country: "JP",
    });
    expect(pickName({ place: "BD", gender: "f", local: true, random: first })).toEqual({
      given: "Nour",
      surname: "আক্তার",
      full: "Nour আক্তার",
      country: "BD",
    });
  });

  it("returns only a given name when the place has no surnames", () => {
    expect(pickName({ place: "AW", gender: "f", random: first })).toEqual({
      given: "Alysha",
      full: "Alysha",
      country: "AW",
    });
    expect(hasSurnames("AW")).toBe(false);
    expect(hasSurnames("US")).toBe(true);
  });

  it("returns only a surname when the place lists no given names", () => {
    expect(pickName({ place: "VN", gender: "any", random: first })).toEqual({
      surname: "Nguyễn",
      full: "Nguyễn",
      country: "VN",
    });
    expect(pickName({ place: "VN", gender: "f", local: true, random: first })).toEqual({
      surname: "阮",
      full: "阮",
      country: "VN",
    });
  });

  it("falls back to the list that exists when a gender list is missing", () => {
    expect(pickName({ place: "TH", gender: "f", random: first }).given).toBe("Somchai");
    expect(pickName({ place: "TH", gender: "m", random: first }).given).toBe("Somchai");
    expect(pickName({ place: "TH", gender: "any", random: first }).given).toBe("Somchai");
    expect(pickName({ place: "TH", gender: "f", random: first })).toEqual({
      given: "Somchai",
      full: "Somchai",
      country: "TH",
    });
  });

  it("picks a different full name when asked to avoid the last one", () => {
    const values = [0, 0, 0.5, 0.5];
    let at = 0;
    const random = () => values[at++] ?? 0;
    const pick = pickName({ place: "GB", gender: "f", random, avoid: "Olivia Brown" });
    expect(pick.full).not.toBe("Olivia Brown");
    expect(at).toBe(4);
    expect(pick.country).toBe("GB");
  });

  it("can avoid repeating just the first or just the last name", () => {
    let firstAt = 0;
    const firstValues = [0, 0.5, 0.5, 0.5];
    const firstPick = pickName({
      place: "US",
      gender: "f",
      random: () => firstValues[firstAt++] ?? 0,
      avoidGiven: "Mary",
    });
    expect(firstPick.given).not.toBe("Mary");
    expect(firstAt).toBe(4);

    let lastAt = 0;
    const lastValues = [0.5, 0, 0.5, 0.5];
    const lastPick = pickName({
      place: "US",
      gender: "f",
      random: () => lastValues[lastAt++] ?? 0,
      avoidSurname: "Smith",
    });
    expect(lastPick.surname).not.toBe("Smith");
    expect(lastAt).toBe(4);
  });

  it("picks names from any country in a selected region", () => {
    const west = countriesInPlace("Western Europe");
    expect(west.length).toBeGreaterThan(1);
    const pick = pickName({ place: "Western Europe", random: first });
    expect(pick.country).toBe(west[0]!.code);
    expect(pick.full).toBeTruthy();
    const other = pickName({ place: "Western Europe", random: () => 0.999999 });
    expect(other.country).toBe(west.at(-1)!.code);
    expect(other.country).not.toBe(pick.country);
    expect(pickName({ places: ["Western Europe"], random: first })).toEqual(pick);
  });

  it("picks first and last names from different selected places", () => {
    expect(pickName({ places: ["AW", "CU"], random: first })).toEqual({
      given: "Alysha",
      givenCountry: "AW",
      surname: "Rodríguez",
      surnameCountry: "CU",
      full: "Alysha Rodríguez",
      country: "AW",
    });
    const values = [0, 0, 0.5, 0];
    let at = 0;
    const mixed = pickName({
      places: ["US", "CA"],
      gender: "f",
      random: () => values[at++] ?? 0,
    });
    expect(mixed).toEqual({
      given: "Mary",
      givenCountry: "US",
      surname: "Smith",
      surnameCountry: "CA",
      full: "Mary Smith",
      country: "US",
    });
  });

  it("rejects an unknown place", () => {
    expect(() => pickName({ place: "ZZ" })).toThrow(/Unknown place/);
  });

  it("reports which places can use a local spelling", () => {
    expect(hasLocalSpellings("JP")).toBe(true);
    expect(hasLocalSpellings("BD")).toBe(true);
    expect(hasLocalSpellings("VN")).toBe(true);
    expect(hasLocalSpellings("US")).toBe(false);
    expect(hasLocalSpellings("XX")).toBe(false);
    expect(hasLocalSpellings("East Asia")).toBe(true);
    expect(hasLocalSpellings(["US", "JP"])).toBe(true);
    expect(hasLocalSpellings(["US", "GB"])).toBe(false);
  });

  it("reports which places have first names and last names", () => {
    expect(hasGivenNames("US")).toBe(true);
    expect(hasGivenNames("VN")).toBe(false);
    expect(hasSurnames("VN")).toBe(true);
    expect(hasSurnames("Sub-Saharan Africa")).toBe(true);
    expect(hasSurnames("AW")).toBe(false);
    expect(hasGivenNames("Sub-Saharan Africa")).toBe(true);
  });
});

describe("fantasy styles", () => {
  it("lists the fantasy styles in picker order", () => {
    expect(NAME_FANTASY.map((style) => style.name)).toEqual([
      "Elven",
      "Dwarven",
      "Orcish",
      "Draconic",
      "Fae",
      "Halfling",
      "Gnome",
      "Goblin",
      "Tiefling",
      "Dragonborn",
      "Celestial",
      "Merfolk",
    ]);
    expect(NAME_FANTASY.map((style) => style.value)).toEqual([
      "fantasy:elf",
      "fantasy:dwarf",
      "fantasy:orc",
      "fantasy:dragon",
      "fantasy:fae",
      "fantasy:halfling",
      "fantasy:gnome",
      "fantasy:goblin",
      "fantasy:tiefling",
      "fantasy:dragonborn",
      "fantasy:celestial",
      "fantasy:merfolk",
    ]);
  });

  it("makes a full name for every fantasy style, gender and spelling choice", () => {
    for (const style of NAME_FANTASY) {
      for (const gender of ["any", "f", "m"] as const) {
        for (const local of [false, true]) {
          for (const random of [first, () => 0.999999, seeded(11)]) {
            const pick = pickName({ place: style.value, gender, local, random });
            expect(pick.given, `${style.name} ${gender}`).toBeTruthy();
            expect(pick.surname, `${style.name} ${gender}`).toBeTruthy();
            expect(pick.full).toBe(`${pick.given} ${pick.surname}`);
            expect(pick.country).toBe(style.value);
          }
        }
      }
    }
  });

  it("makes new names that pass the sound checks instead of copying examples", () => {
    const data = names as unknown as {
      fantasy: {
        id: string;
        given?: Record<string, string[]>;
        surnameCompound?: unknown;
      }[];
    };
    for (const style of data.fantasy) {
      if (!style.given) continue;
      const examples = new Set(
        Object.values(style.given)
          .flat()
          .map((name) => name.toLowerCase()),
      );
      const random = seeded(7);
      for (let i = 0; i < 20; i += 1) {
        const pick = pickName({ place: `fantasy:${style.id}`, random });
        const parts = style.surnameCompound ? [pick.given!] : [pick.given!, pick.surname!];
        for (const part of parts) {
          expect(part).toMatch(/^[A-Z][a-z]+$/);
          expect(examples.has(part.toLowerCase())).toBe(false);
          expect(part).not.toMatch(/[aeiouy]{3}|[^aeiouy]{4}/i);
          expect(part.length).toBeGreaterThanOrEqual(4);
          expect(part.length).toBeLessThanOrEqual(14);
        }
      }
    }
  });

  it("joins Fae and Dwarven compound parts into new names", () => {
    const fae = pickName({ place: "fantasy:fae", random: first });
    expect(fae.full).toBe("Thistlewing Dewdust");
    const dwarf = pickName({ place: "fantasy:dwarf", gender: "m", random: first });
    expect(dwarf.surname).toMatch(/^(Iron|Stone|Grim|Gold|Deep|Battle|Fire|Hammer|Oath|Storm)/);
    expect(dwarf.country).toBe("fantasy:dwarf");
  });

  it("has syllable parts for every style and mixes them with the primary method", () => {
    const data = names as unknown as {
      fantasy: {
        id: string;
        syllables?: { starts: string[]; middles: string[]; ends: string[] };
      }[];
    };
    for (const style of data.fantasy) {
      expect(style.syllables?.starts.length, style.id).toBeGreaterThan(0);
      expect(style.syllables?.middles.length, style.id).toBeGreaterThan(0);
      expect(style.syllables?.ends.length, style.id).toBeGreaterThan(0);
      const place = `fantasy:${style.id}`;
      const primary = pickName({ place, gender: "any", random: first });
      const syllabic = pickName({ place, gender: "any", random: syllable });
      expect(primary.given, style.id).toBeTruthy();
      expect(primary.surname, style.id).toBeTruthy();
      expect(syllabic.given, style.id).toBeTruthy();
      expect(syllabic.surname, style.id).toBeTruthy();
      expect(syllabic.given, style.id).not.toBe(primary.given);
      expect(syllabic.surname, style.id).not.toBe(primary.surname);
    }
  });

  it("never repeats a compound or syllable part across a fantasy name", () => {
    for (const style of FANTASY_BY_PLACE.values()) {
      const primarySeq = seeded(21);
      const primaryRandom = () => primarySeq() * 0.5;
      for (let i = 0; i < 80; i += 1) {
        const detail = fantasyOnceWithParts(style, {
          gender: "any",
          local: false,
          random: primaryRandom,
        });
        const { givenParts, surnameParts } = detail;
        expect(new Set(givenParts).size, `${style.id} ${detail.pick.full}`).toBe(givenParts.length);
        expect(new Set(surnameParts).size, `${style.id} ${detail.pick.full}`).toBe(
          surnameParts.length,
        );
        for (const part of givenParts) {
          expect(surnameParts, `${style.id} ${detail.pick.full}`).not.toContain(part);
        }
        if (style.compound && givenParts.length > 0) {
          expect(detail.pick.given!.toLowerCase()).toBe(givenParts.join(""));
        }
        if ((style.compound || style.surnameCompound) && surnameParts.length > 0) {
          expect(detail.pick.surname!.toLowerCase()).toBe(surnameParts.join(""));
        }
      }
      const syllableSeq = seeded(33);
      const syllableRandom = () => 0.55 + syllableSeq() * 0.44;
      for (let i = 0; i < 80; i += 1) {
        const detail = fantasyOnceWithParts(style, {
          gender: "any",
          local: false,
          random: syllableRandom,
        });
        const { givenParts, surnameParts } = detail;
        expect(givenParts.length, `${style.id} ${detail.pick.full}`).toBeGreaterThan(0);
        expect(surnameParts.length, `${style.id} ${detail.pick.full}`).toBeGreaterThan(0);
        expect(detail.pick.given!.toLowerCase()).toBe(givenParts.join(""));
        expect(detail.pick.surname!.toLowerCase()).toBe(surnameParts.join(""));
        expect(new Set(givenParts).size, `${style.id} ${detail.pick.full}`).toBe(givenParts.length);
        expect(new Set(surnameParts).size, `${style.id} ${detail.pick.full}`).toBe(
          surnameParts.length,
        );
        for (const part of givenParts) {
          expect(surnameParts, `${style.id} ${detail.pick.full}`).not.toContain(part);
        }
      }
    }
  });

  it("keeps locked fantasy parts out of the actual emitted parts", () => {
    for (const style of FANTASY_BY_PLACE.values()) {
      for (const method of ["primary", "syllable"] as const) {
        const firstSeq = seeded(method === "primary" ? 51 : 53);
        const firstRandom =
          method === "primary" ? () => firstSeq() * 0.5 : () => 0.55 + firstSeq() * 0.44;
        const first = fantasyOnceWithParts(style, {
          gender: "any",
          local: false,
          random: firstRandom,
        });
        const locked = [...first.givenParts, ...first.surnameParts];
        if (locked.length === 0) continue;
        const nextSeq = seeded(method === "primary" ? 57 : 59);
        const nextRandom =
          method === "primary" ? () => nextSeq() * 0.5 : () => 0.55 + nextSeq() * 0.44;
        const next = fantasyOnceWithParts(
          style,
          { gender: "any", local: false, random: nextRandom },
          undefined,
          undefined,
          locked,
        );
        expect(next.pick.full, `${style.id} ${method}`).toBeTruthy();
        for (const part of [...next.givenParts, ...next.surnameParts]) {
          expect(locked, `${style.id} ${method} ${next.pick.full}`).not.toContain(part);
        }
      }
    }
    const fae = FANTASY_BY_PLACE.get("fantasy:fae")!;
    const prefixes = fae.compound!.prefixes.map((prefix) => prefix.toLowerCase());
    expect(
      pickNamePart({ place: "fantasy:fae", part: "given", random: first, avoidParts: prefixes }),
    ).toBeNull();
  });

  it("uses the markov fallback only when it passes style rules and avoid", () => {
    const model = { transitions: new Map(), examples: new Set<string>(), fallback: "aerin" };
    const rules: StyleFitRules = { require: [], ban: [] };
    expect(fantasyMarkovWord(model, rules, first)).toBe("Aerin");
    expect(fantasyMarkovWord(model, rules, first, "Aerin")).toBeNull();
    expect(fantasyMarkovWord(model, { require: [/z/], ban: [] }, first)).toBeNull();
    expect(fantasyMarkovWord(model, { require: [], ban: [/aerin/] }, first)).toBeNull();
    expect(fantasyMarkovWord(model, { require: [], ban: [], maxLength: 4 }, first)).toBeNull();
  });

  it("uses the compound fallback only when it passes style rules and unused parts", () => {
    const style: FantasyStyleData = {
      place: "fantasy:test",
      id: "test",
      name: "Test",
      aliases: [],
      given: {},
      rules: { require: [], ban: [] },
      sourceNames: new Set(),
      compound: { prefixes: ["Ab"], suffixes: ["Cd"] },
    };
    const model = style.compound!;
    expect(fantasyCompoundWord(style, model, first, undefined, new Set())).toEqual({
      word: "Abcd",
      parts: ["ab", "cd"],
    });
    expect(fantasyCompoundWord(style, model, first, undefined, new Set(["ab"]))).toBeNull();
    expect(fantasyCompoundWord(style, model, first, undefined, new Set(["cd"]))).toBeNull();
    expect(fantasyCompoundWord(style, model, first, undefined, new Set(["ab", "cd"]))).toBeNull();
    expect(fantasyCompoundWord(style, model, first, "abcd", new Set())).toBeNull();
    const banned: FantasyStyleData = { ...style, rules: { require: [], ban: [/^ab/] } };
    expect(fantasyCompoundWord(banned, model, first, undefined, new Set())).toBeNull();
    const repeated: FantasyStyleData = {
      ...style,
      compound: { prefixes: ["Ab"], suffixes: ["Ab"] },
    };
    expect(
      fantasyCompoundWord(repeated, repeated.compound!, first, undefined, new Set()),
    ).toBeNull();
  });

  it("keeps avoided fantasy parts out of the new name", () => {
    const tokens = namePartTokens("fantasy:fae", "Thistlewing");
    expect([...tokens].sort()).toEqual(["thistle", "wing"]);
    expect(namePartTokens("US", "Mary")).toEqual([]);
    const random = seeded(123);
    for (let i = 0; i < 20; i += 1) {
      const pick = pickName({ place: "fantasy:fae", avoidParts: tokens, random });
      const givenTokens = namePartTokens("fantasy:fae", pick.given!);
      const surnameTokens = namePartTokens("fantasy:fae", pick.surname!);
      expect(
        givenTokens.some((part) => tokens.includes(part)),
        pick.full,
      ).toBe(false);
      expect(
        surnameTokens.some((part) => tokens.includes(part)),
        pick.full,
      ).toBe(false);
    }
  });

  it("avoids a repeated compound part when the whole word is new", () => {
    const values = [0, 0, 0.1, 0, 0, 0];
    let at = 0;
    const pick = pickName({ place: "fantasy:fae", random: () => values[at++] ?? 0 });
    expect(pick.given).toBe("Thistledust");
    expect(pick.surname).toBe("Petalwisp");
  });

  it("generates many names per style with both methods that fit the style rules", () => {
    const data = names as unknown as {
      fantasy: {
        id: string;
        rules?: { require?: string[]; ban?: string[]; maxLength?: number };
      }[];
    };
    let generated = 0;
    let passed = 0;
    for (const style of data.fantasy) {
      expect(style.rules, style.id).toBeTruthy();
      const requires = (style.rules?.require ?? []).map((pattern) => new RegExp(pattern));
      const bans = (style.rules?.ban ?? []).map((pattern) => new RegExp(pattern));
      const maxLength = style.rules?.maxLength ?? 14;
      const fits = (word: string): boolean => {
        const lower = word.toLowerCase();
        if (lower.length > maxLength) return false;
        if (requires.length > 0 && !requires.some((pattern) => pattern.test(lower))) return false;
        if (bans.some((pattern) => pattern.test(lower))) return false;
        return true;
      };
      const place = `fantasy:${style.id}`;
      for (const method of [0, 0.75]) {
        for (let i = 0; i < 25; i += 1) {
          const gender: "any" | "f" | "m" = i % 3 === 0 ? "f" : i % 3 === 1 ? "m" : "any";
          const given = pickNamePart({
            place,
            part: "given",
            gender,
            random: forcedRandom(method, 10000 + i * 2),
          })?.name;
          const surname = pickNamePart({
            place,
            part: "surname",
            gender,
            avoid: given,
            random: forcedRandom(method, 20000 + i * 2),
          })?.name;
          generated += 1;
          expect(given, `${style.id} ${method} ${i} given`).toBeTruthy();
          expect(surname, `${style.id} ${method} ${i} surname`).toBeTruthy();
          let ok = true;
          for (const part of [given!, surname!]) {
            expect(part, `${style.id} ${method} ${i}`).toMatch(/^[A-Z][a-z]+$/);
            if (!fits(part)) ok = false;
            expect(fits(part), `${style.id} ${method} ${i} ${part}`).toBe(true);
            for (const ban of bans) {
              expect(part.toLowerCase()).not.toMatch(ban);
            }
          }
          if (ok) passed += 1;
        }
      }
    }
    expect(passed).toBe(generated);
    expect(generated).toBe(600);
  });

  it("keeps fantasy credit rows in sync with the name data and license metadata", () => {
    const notices = readFileSync(resolve("THIRD_PARTY_NOTICES.md"), "utf8");
    const script = readFileSync(resolve("scripts/licenses.mjs"), "utf8");
    const row = (source: string) => {
      const line = notices
        .split(/\r?\n/)
        .find((item) => item.startsWith("| [") && item.includes(source));
      expect(line, source).toBeTruthy();
      const cells = line!
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim());
      expect(cells).toHaveLength(4);
      return cells;
    };
    const entry = (name: string) => {
      const start = script.indexOf(`name: "${name}"`);
      expect(start, name).toBeGreaterThanOrEqual(0);
      const end = script.indexOf("\n  },", start);
      return script.slice(start, end < 0 ? undefined : end);
    };
    const metadata = (name: string) => {
      const block = entry(name);
      const credit = block.match(/credit:\s*"((?:[^"\\]|\\.)*)"/)?.[1];
      const stylesText = block.match(/styles:\s*\[([\s\S]*?)\]/)?.[1];
      const license = block.match(/license:\s*"([^"]+)"/)?.[1];
      expect(credit, name).toBeTruthy();
      expect(stylesText, name).toBeTruthy();
      expect(license, name).toBeTruthy();
      const styles = [...stylesText!.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
      return { credit: credit!, styles, license: license! };
    };
    const fantasyStyles = (names as { fantasy: { name: string }[] }).fantasy.map(
      (style) => style.name,
    );
    const sourceNames = ["NamingRealm Open Fantasy Name Corpus", "NameForge Naming Corpus"];
    const covered = new Set<string>();
    for (const source of sourceNames) {
      const cells = row(source);
      const meta = metadata(source);
      for (const style of meta.styles) {
        expect(fantasyStyles, source).toContain(style);
        covered.add(style);
      }
      const listed = cells[1]!
        .replace(/^Fantasy styles: /, "")
        .replace(/\s*\([^)]*\)$/, "")
        .split(",")
        .map((item) => item.trim());
      expect(listed, source).toEqual(meta.styles);
      expect(cells[2], source).toBe(meta.license);
      expect(cells[3], source).toBe(meta.credit);
    }
    expect([...covered].sort()).toEqual([...fantasyStyles].sort());
  });

  it("picks first and last names from selected fantasy styles", () => {
    const pick = pickName({
      places: ["fantasy:elf", "fantasy:dwarf"],
      gender: "f",
      random: seeded(5),
    });
    expect(["fantasy:elf", "fantasy:dwarf"]).toContain(pick.givenCountry);
    expect(["fantasy:elf", "fantasy:dwarf"]).toContain(pick.surnameCountry);
    expect(pick.full).toBe(`${pick.given} ${pick.surname}`);
  });

  it("mixes fantasy styles with real places without changing real picks", () => {
    const mixed = pickName({ places: ["US", "fantasy:elf"], random: seeded(9) });
    expect(["US", "fantasy:elf"]).toContain(mixed.givenCountry);
    expect(["US", "fantasy:elf"]).toContain(mixed.surnameCountry);
    expect(mixed.full).toBe(`${mixed.given} ${mixed.surname}`);
    expect(pickName({ place: "US", gender: "f", random: first }).full).toBe("Mary Smith");
  });

  it("picks one fantasy part and mixes parts with real places", () => {
    expect(pickNamePart({ place: "fantasy:orc", part: "given", random: seeded(2) })?.country).toBe(
      "fantasy:orc",
    );
    expect(
      pickNamePart({ place: "fantasy:orc", part: "surname", random: seeded(2) })?.country,
    ).toBe("fantasy:orc");
    const mixed = pickNamePart({
      places: ["fantasy:fae", "US"],
      part: "surname",
      random: seeded(4),
    });
    expect(["fantasy:fae", "US"]).toContain(mixed?.country);
    expect(mixed?.name).toBeTruthy();
  });

  it("searches fantasy styles by name, alias and the word fantasy", () => {
    expect(searchPlaces("elf")[0]).toMatchObject({
      kind: "fantasy",
      value: "fantasy:elf",
      name: "Elven",
    });
    expect(searchPlaces("dwarf")[0]).toMatchObject({ value: "fantasy:dwarf", name: "Dwarven" });
    expect(searchPlaces("fairy")[0]).toMatchObject({ value: "fantasy:fae", name: "Fae" });
    expect(searchPlaces("hobbit")[0]).toMatchObject({
      value: "fantasy:halfling",
      name: "Halfling",
    });
    expect(searchPlaces("mermaid")[0]).toMatchObject({ value: "fantasy:merfolk", name: "Merfolk" });
    expect(
      searchPlaces("fantasy")
        .filter((match) => match.kind === "fantasy")
        .map((match) => match.value)
        .sort(),
    ).toEqual([
      "fantasy:celestial",
      "fantasy:dragon",
      "fantasy:dragonborn",
      "fantasy:dwarf",
      "fantasy:elf",
      "fantasy:fae",
      "fantasy:gnome",
      "fantasy:goblin",
      "fantasy:halfling",
      "fantasy:merfolk",
      "fantasy:orc",
      "fantasy:tiefling",
    ]);
  });

  it("treats fantasy styles as places without country data", () => {
    expect(isNameFantasy("fantasy:elf")).toBe(true);
    expect(isNameFantasy("US")).toBe(false);
    expect(isNamePlace("fantasy:elf")).toBe(true);
    expect(isNameCountry("fantasy:elf")).toBe(false);
    expect(isNameRegion("fantasy:elf")).toBe(false);
    expect(countriesInPlace("fantasy:elf")).toEqual([]);
    expect(countryName("fantasy:elf")).toBe("Elven");
    expect(hasGivenNames("fantasy:elf")).toBe(true);
    expect(hasSurnames("fantasy:elf")).toBe(true);
    expect(hasLocalSpellings("fantasy:elf")).toBe(false);
  });
});

describe("pickNamePart", () => {
  it("keeps the current country when it has the part", () => {
    expect(
      pickNamePart({
        place: "Middle East and North Africa",
        part: "given",
        country: "AE",
        gender: "f",
        random: first,
      }),
    ).toEqual({ name: "Mariam", country: "AE" });
    let randomAt = 0;
    const values = [0, 0.5, 0.5];
    const next = pickNamePart({
      place: "US",
      part: "given",
      country: "US",
      gender: "f",
      avoid: "Mary",
      random: () => values[randomAt++] ?? 0,
    });
    expect(next?.country).toBe("US");
    expect(next?.name).not.toBe("Mary");
  });

  it("fills a missing part from the same region", () => {
    expect(pickNamePart({ place: "AW", part: "surname", random: first })).toEqual({
      name: "Hernández",
      country: "CR",
    });
    expect(pickNamePart({ place: "VN", part: "given", local: true, random: first })).toEqual({
      name: "Rina",
      country: "KH",
    });
  });

  it("picks a part from another selected place when one lacks it", () => {
    expect(pickNamePart({ places: ["AW", "CU"], part: "given", random: first })).toEqual({
      name: "Alysha",
      country: "AW",
    });
    expect(pickNamePart({ places: ["AW", "CU"], part: "surname", random: first })).toEqual({
      name: "Rodríguez",
      country: "CU",
    });
    expect(pickNamePart({ places: ["AW", "VN"], part: "surname", random: first })).toEqual({
      name: "Nguyễn",
      country: "VN",
    });
    expect(
      pickNamePart({ places: ["AW", "CU"], part: "surname", avoid: "Rodríguez", random: () => 0.5 })
        ?.name,
    ).not.toBe("Rodríguez");
  });

  it("returns null when no selected place has the part", () => {
    expect(pickNamePart({ places: ["AW", "ML"], part: "surname" })).toBeNull();
    expect(pickNamePart({ places: ["AW", "GQ"], part: "surname" })).toBeNull();
    expect(pickNamePart({ places: ["AW", "TH"], part: "surname" })).toBeNull();
  });

  it("rejects an unknown place", () => {
    expect(() => pickNamePart({ place: "ZZ", part: "given" })).toThrow(/Unknown place/);
  });
});

describe("places", () => {
  it("knows country names and codes", () => {
    expect(isNameCountry("JP")).toBe(true);
    expect(isNameCountry("jp")).toBe(true);
    expect(isNameCountry("ZZ")).toBe(false);
    expect(countryName("JP")).toBe("Japan");
    expect(countryName("ZZ")).toBe("ZZ");
  });

  it("knows region names and lets both kinds of place be selected", () => {
    expect(isNameRegion("Western Europe")).toBe(true);
    expect(isNameRegion("JP")).toBe(false);
    expect(isNamePlace("Western Europe")).toBe(true);
    expect(isNamePlace("jp")).toBe(true);
    expect(isNamePlace("ZZ")).toBe(false);
    expect(countriesInPlace("JP").map((country) => country.code)).toEqual(["JP"]);
    expect(
      countriesInPlace("Western Europe").every((country) => country.region === "Western Europe"),
    ).toBe(true);
    expect(countriesInPlace("ZZ")).toEqual([]);
  });

  it("starts from the writing language's country when it has one", () => {
    expect(defaultCountry("en-US")).toBe("US");
    expect(defaultCountry("en-GB")).toBe("GB");
    expect(defaultCountry("de-DE")).toBe("DE");
    expect(defaultCountry("fr-CA")).toBe("CA");
    expect(defaultCountry("ja")).toBe("JP");
    expect(defaultCountry("xx")).toBe("US");
  });
});

describe("searchPlaces", () => {
  it("matches place names only, so America does not list every place in those regions", () => {
    const results = searchPlaces("america");
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((result) => result.kind === "region")).toBe(true);
    expect(results.map((result) => result.value)).toEqual([
      "North America",
      "South America",
      "Central America and the Caribbean",
    ]);
  });

  it("matches fuzzy spellings and keeps the closest match first", () => {
    expect(searchPlaces("jpan")[0]).toMatchObject({ kind: "country", value: "JP" });
    expect(searchPlaces("japna")[0]).toMatchObject({ kind: "country", value: "JP" });
    expect(searchPlaces("untdst")[0]).toMatchObject({ kind: "country", value: "US" });
    expect(searchPlaces("grmany")[0]).toMatchObject({ kind: "country", value: "DE" });
    expect(searchPlaces("jap")[0]).toMatchObject({ kind: "country", value: "JP" });
  });

  it("finds regions by name without listing their countries", () => {
    const results = searchPlaces("europe");
    expect(results.length).toBe(4);
    expect(results.every((result) => result.kind === "region")).toBe(true);
    expect(results.map((result) => result.value).sort()).toEqual([
      "Eastern Europe",
      "Northern Europe",
      "Southern Europe",
      "Western Europe",
    ]);
  });

  it("sorts mixed country and region matches with the closest first", () => {
    const results = searchPlaces("south");
    const scores = results.map((result) => result.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(results.some((result) => result.kind === "country" && result.value === "KR")).toBe(true);
    expect(
      results.some((result) => result.kind === "region" && result.value === "South Asia"),
    ).toBe(true);
  });

  it("matches and names regions with the label passed in", () => {
    const results = searchPlaces("westeuropa", (region) =>
      region === "Western Europe" ? "Westeuropa" : region,
    );
    expect(results).toContainEqual(
      expect.objectContaining({ kind: "region", value: "Western Europe", name: "Westeuropa" }),
    );
    expect(
      searchPlaces("westeuropa").some(
        (result) => result.kind === "region" && result.value === "Western Europe",
      ),
    ).toBe(false);
  });

  it("returns nothing for an empty query or unknown place", () => {
    expect(searchPlaces("")).toEqual([]);
    expect(searchPlaces("   ")).toEqual([]);
    expect(searchPlaces("zzzz")).toEqual([]);
  });
});
