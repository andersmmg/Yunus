import { describe, expect, it } from "vitest";

import names from "./names.json";
import {
  NAME_COUNTRIES,
  NAME_REGIONS,
  countriesInPlace,
  countryName,
  defaultCountry,
  hasGivenNames,
  hasLocalSpellings,
  hasSurnames,
  isNameCountry,
  isNamePlace,
  isNameRegion,
  pickName,
  pickNamePart,
  searchPlaces,
} from "./generator";

const first = () => 0;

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
