#!/usr/bin/env node
/**
 * Writes THIRD_PARTY_LICENSES.txt, the notices for everything Yunus ships: each package's
 * name, version, license, source and full license and notice texts. It also writes a
 * LICENSE.txt beside each spelling dictionary, in src-tauri/resources/dictionaries/. The
 * installer carries both (`bundle.resources` in src-tauri/tauri.conf.json), and About shows
 * the first.
 *
 *   node scripts/licenses.mjs           writes the files
 *   node scripts/licenses.mjs --check   fails if a committed file is out of date
 *
 * - npm: every production dependency in package-lock.json, which covers all the web view's
 *   bundle can contain, fonts included. The dictionaries have a section of their own, since
 *   they ship as separate files.
 * - Rust: `cargo metadata` for every platform, so macOS and Linux crates are covered too,
 *   following normal dependencies from `yunus`. Build scripts' dependencies and
 *   procedural macros are left out, since none of their code ships.
 * - Name data: the open datasets merged into src/names/names.json, with their credits,
 *   licenses and full license texts where available.
 *
 * License, copying and notice files are copied from each package's folder. A package with
 * none gets the standard text of its license from scripts/license-texts/. A text that is
 * exactly the same as one given earlier is given once, and named again after that.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = join(ROOT, "THIRD_PARTY_LICENSES.txt");
const STANDARD_TEXTS = join(ROOT, "scripts", "license-texts");
const DICTIONARY_FOLDER = join(ROOT, "src-tauri", "resources", "dictionaries");
const LICENSE_FILE = /^(licen[cs]e|copying|notice)/i;
const RULE = "-".repeat(78);

/** Where a package offers a choice, the one Yunus takes. */
export const CHOSEN = {
  "dictionary-es": "MPL-1.1",
  "dictionary-pt": "MPL-2.0",
  jszip: "MIT",
};

/** The language folder each dictionary package ships in, and the license texts it needs. */
export const DICTIONARIES = [
  { code: "en-US", name: "English (United States)", pkg: "dictionary-en", texts: [] },
  { code: "en-GB", name: "English (United Kingdom)", pkg: "dictionary-en-gb", texts: [] },
  { code: "es", name: "Spanish", pkg: "dictionary-es", texts: ["MPL-1.1"] },
  { code: "fr", name: "French", pkg: "dictionary-fr", texts: ["MPL-2.0"] },
  // Either version, as the authors allow, so both are given.
  { code: "de", name: "German", pkg: "dictionary-de", texts: ["GPL-2.0", "GPL-3.0"] },
  { code: "pt", name: "Portuguese", pkg: "dictionary-pt", texts: ["MPL-2.0"] },
  // Its own license file holds the whole GPL.
  { code: "it", name: "Italian", pkg: "dictionary-it", texts: [] },
  { code: "ru", name: "Russian", pkg: "dictionary-ru", texts: [] },
];

// ---- Texts ---------------------------------------------------------------------------

/** Line endings, trailing spaces and a byte order mark make no difference to a license. */
export function normalizeText(text) {
  return text
    .replace(/^﻿/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/^\n+|\s+$/g, "");
}

function standardText(id, holder) {
  const path = join(STANDARD_TEXTS, `${id}.txt`);
  if (!existsSync(path))
    throw new Error(`There is no standard text for ${id} in scripts/license-texts.`);
  return normalizeText(
    readFileSync(path, "utf8").replace("{copyright}", `Copyright (c) ${holder}`),
  );
}

/** The licenses an SPDX expression asks for: one from each choice, MIT where offered. */
export function licensesToGive(expression, chosen) {
  if (chosen) return [chosen];
  const preference = ["MIT", "Apache-2.0", "BSD-3-Clause", "MPL-2.0", "ISC", "Zlib"];
  // Old crates write `MIT/Apache-2.0` for `AGPL-3.0-only`.
  const clean = expression.replace(/\s*\/\s*/g, " OR ").replace(/[()]/g, " ");
  return clean
    .split(/\s+AND\s+/)
    .map((part) => {
      const options = part
        .split(/\s+OR\s+/)
        .map((option) => option.trim())
        .filter(Boolean);
      return preference.find((id) => options.includes(id)) ?? options[0];
    })
    .filter((id, index, all) => id && all.indexOf(id) === index);
}

function licenseFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => LICENSE_FILE.test(name) && statSync(join(dir, name)).isFile())
    .sort()
    .map((name) => ({ name, text: normalizeText(readFileSync(join(dir, name), "utf8")) }))
    .filter((file) => file.text);
}

/** A package's own license files, or the standard texts for its license if it has none. */
function textsFor(pkg) {
  const own = licenseFiles(pkg.dir);
  if (own.length > 0) return own;
  const holder = pkg.authors || `the ${pkg.name} authors`;
  return licensesToGive(pkg.license, CHOSEN[pkg.name]).map((id) => ({
    name: `${id} (standard text; the package has no license file)`,
    text: standardText(id, holder),
  }));
}

/**
 * Fonts whose package license file names the wrong copyright holder: these fontsource
 * packages copy a template naming Google Inc. Each line is the font's own, from its upstream
 * license, and is printed with the package so the notice names the real authors.
 */
const FONT_COPYRIGHTS = {
  "@fontsource/libertinus-serif":
    'Copyright © 2012-2024 The Libertinus Project Authors, with Reserved Font Name "Linux Libertine", "Biolinum", "STIX Fonts". (https://github.com/alerque/libertinus)',
  "@fontsource/source-serif-4":
    "Copyright 2014 - 2023 Adobe (http://www.adobe.com/), with Reserved Font Name ‘Source’. (https://github.com/adobe-fonts/source-serif)",
};

/** Open datasets merged into src/names/names.json, with their credits and licenses. */
export const NAME_DATA = [
  {
    name: "popular-names-by-country-dataset",
    version: "v1.2",
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    source: "https://github.com/sigpwned/popular-names-by-country-dataset",
    credit:
      "Names data from sigpwned/popular-names-by-country-dataset v1.2 (CC0 1.0, public domain), built from Wikipedia's lists of most common names by country.",
    changes: "Base dataset. Existing names were kept in place and not reordered.",
    licenseText: "CC0-1.0",
  },
  {
    name: "Onomaverse Names Datasets",
    version: "v2026.10",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    source: "https://onomaverse.com/datasets",
    credit: "Names data from Onomaverse (https://onomaverse.com/datasets), licensed CC BY 4.0.",
    citation:
      "The Onomaverse Team. Onomaverse Names Datasets (v2026.10). https://onomaverse.com/datasets. Licensed CC BY 4.0.",
    changes:
      "Added selected Latin-script given names and surnames from given-name-frequency.csv and surname-frequency.csv to low-coverage places; existing names were kept and new names appended.",
    licenseText: "CC-BY-4.0",
  },
  {
    name: "guaguas",
    version: "0.3.0 (1920-2021 data)",
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    source: "https://github.com/rivaquiroga/guaguas",
    credit:
      "Names data from guaguas by Riva Quiroga (https://github.com/rivaquiroga/guaguas), from Chilean Civil Registry records, licensed CC0 1.0.",
    changes: "Top first names by sex appended to Chile's lists in src/names/names.json.",
    licenseText: "CC0-1.0",
  },
  {
    name: "Personu vārdi (PMLP)",
    version: "2026-07-01 snapshot",
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    source: "https://data.gov.lv/dati/eng/dataset/personu-vardi",
    credit:
      "First names from the Office of Citizenship and Migration Affairs of Latvia (PMLP), Personu vārdi (2026-07-01 snapshot), CC0 1.0.",
    changes:
      "Top single-word first names by sex appended to Latvia's lists in src/names/names.json.",
    licenseText: "CC0-1.0",
  },
  {
    name: "Prénoms les plus donnés au Luxembourg",
    version: "RNRPP 2020",
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    source: "https://data.public.lu/en/datasets/prenoms-les-plus-donnes-au-luxembourg/",
    credit:
      "First names from data.public.lu, Prénoms les plus donnés au Luxembourg (RNRPP 2020), CC0 1.0.",
    changes: "Top first names by sex appended to Luxembourg's lists in src/names/names.json.",
    licenseText: "CC0-1.0",
  },
  {
    name: "U.S. Social Security Administration — Baby Names",
    version: "1880-2025 national data (2024 extract also used)",
    license: "Public domain (U.S. Government work, 17 U.S.C. §105)",
    licenseUrl: "https://www.ssa.gov/oact/babynames/limits.html",
    source: "https://www.ssa.gov/oact/babynames/names.zip",
    credit:
      "Baby names from the U.S. Social Security Administration (national data, 1880-2025), public domain as a U.S. Government work. National totals were retrieved via the nkrishnaswami/us-ssa-baby-names-national mirror (names_ranks_counts.csv, CC0 1.0 compilation); the earlier 2024 male names were retrieved via the aruljohn/popular-baby-names mirror (2024/boy_names_2024.csv).",
    changes:
      "Top male names appended to the United States list in the 2024 pass (Mateo, Levi); national female and male given-name totals summed over all years 1880-2025 were then ranked by total count and appended in frequency order to raise each United States given list to 1,000 entries.",
  },
  {
    name: "U.S. Census Bureau — 2010 Surnames",
    version: "2010 Census surnames (Names_2010Census.csv)",
    license: "Public domain (U.S. Government work, 17 U.S.C. §105)",
    licenseUrl: "https://www.census.gov/about/policies/copyright.html",
    source: "https://www2.census.gov/topics/genealogy/2010surnames/names.zip",
    credit:
      "Surnames from the U.S. Census Bureau, 2010 Census surnames file, public domain as a U.S. Government work.",
    changes:
      "Surnames appended in Census rank order to raise the United States surname list to 1,000 entries; the same Census list was used as a clearly shared North American fallback to raise Canada's surname list to 500 entries.",
  },
  {
    name: "Statistics Canada — Table 17-10-0147-01",
    version: "First names at birth by sex at birth, selected indicators (1991-2025)",
    license: "Statistics Canada Open Licence (attribution required; commercial use allowed)",
    licenseUrl: "https://www.statcan.gc.ca/en/reference/licence",
    source: "https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1710014701",
    credit:
      "Adapted from Statistics Canada, Table 17-10-0147-01: First names at birth by sex at birth, selected indicators, 1991 to 2025. This does not constitute an endorsement by Statistics Canada of this product.",
    changes:
      "National Canada rows (GEO=Canada) for Frequency by sex at birth were summed over 1991-2025; rows with blank or '..' values were skipped. Uppercase source names were title-cased and top names appended in frequency order to raise Canada's female and male given lists to 1,000 entries each.",
    licenseText: "StatCan-Open-Licence",
  },
  {
    name: "NamingRealm Open Fantasy Name Corpus",
    version: "all-fantasy-names.csv (downloaded 2026-12-19)",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    source: "https://namingrealm.com/data/",
    styles: [
      "Elven",
      "Dwarven",
      "Orcish",
      "Draconic",
      "Halfling",
      "Gnome",
      "Goblin",
      "Tiefling",
      "Dragonborn",
    ],
    credit:
      "Fantasy name corpus by NamingRealm (https://namingrealm.com/data/), licensed CC BY 4.0.",
    changes:
      "Elven, Dwarven, Orcish, Draconic, Halfling, Gnome, Goblin, Tiefling and Dragonborn example names copied into the fantasy section of src/names/names.json. The generator uses them as a small Markov chain to make new names in each style; existing place data is unchanged.",
    licenseText: "CC-BY-4.0",
  },
  {
    name: "NameForge Naming Corpus",
    version: "v1",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    source: "https://nameforge.name/data",
    styles: ["Fae", "Dwarven", "Halfling", "Gnome", "Dragonborn", "Celestial", "Merfolk"],
    credit: "Data: NameForge Naming Corpus v1, https://nameforge.name/data (CC BY 4.0).",
    changes:
      "Fae adjective and noun blocks, Dwarven clan prefix and suffix blocks, Halfling given and family blocks (halfling family parts split for surname compounds), Dragonborn clan adjectives and nouns, Celestial angel roots and suffixes, Merfolk mermaid roots and suffixes, and Gnome given names copied into the fantasy section of src/names/names.json. The generator combines the blocks into new fantasy names.",
    licenseText: "CC-BY-4.0",
  },
];

function repositoryUrl(repository) {
  const url = typeof repository === "string" ? repository : repository?.url;
  if (!url) return "";
  const shorthand = url.match(/^(?:github:)?([\w.-]+\/[\w.-]+)$/);
  if (shorthand) return `https://github.com/${shorthand[1]}`;
  return url
    .replace(/^git\+/, "")
    .replace(/^git:\/\//, "https://")
    .replace(/^ssh:\/\/git@/, "https://")
    .replace(/\.git$/, "");
}

// ---- npm -----------------------------------------------------------------------------

export function npmPackages(root = ROOT) {
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  const dictionaries = new Set(DICTIONARIES.map((d) => d.pkg));
  const seen = new Map();
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!path || entry.dev || entry.link) continue;
    const name =
      entry.name ?? path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
    if (dictionaries.has(name)) continue;
    const key = `${name}@${entry.version}`;
    if (seen.has(key)) continue;
    const dir = join(root, path);
    let manifest = {};
    try {
      manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    } catch {
      // An optional package for another platform is not installed here. The lock file
      // still says what it is.
    }
    const author = (
      typeof manifest.author === "string" ? manifest.author : manifest.author?.name
    )?.replace(/\s*[<(][^>)]*[>)]/g, "");
    seen.set(key, {
      name,
      version: entry.version,
      license: entry.license ?? manifest.license ?? "UNKNOWN",
      // A package for one platform is installed only on that platform, so its manifest is
      // missing elsewhere. Its npm page is used everywhere, so every platform writes the same file.
      source:
        entry.os || entry.cpu
          ? `https://www.npmjs.com/package/${name}`
          : repositoryUrl(manifest.repository) ||
            manifest.homepage ||
            `https://www.npmjs.com/package/${name}`,
      authors: author ?? "",
      dir,
    });
  }
  return sortPackages([...seen.values()]);
}

// ---- Rust ----------------------------------------------------------------------------

export function cargoPackages(metadata) {
  const packages = new Map(metadata.packages.map((p) => [p.id, p]));
  const nodes = new Map(metadata.resolve.nodes.map((n) => [n.id, n]));
  const root = metadata.packages.find((p) => p.name === "yunus" && !p.source);
  const seen = new Set();
  const stack = [root.id];
  while (stack.length > 0) {
    const id = stack.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    for (const dep of nodes.get(id).deps) {
      if (!dep.dep_kinds.some((kind) => kind.kind === null)) continue;
      const pkg = packages.get(dep.pkg);
      if (pkg.targets.some((target) => target.kind.includes("proc-macro"))) continue;
      stack.push(dep.pkg);
    }
  }
  return sortPackages(
    [...seen]
      .map((id) => packages.get(id))
      // Yunus's own crates have no source: they are under its license.
      .filter((pkg) => pkg.source)
      .map((pkg) => ({
        name: pkg.name,
        version: pkg.version,
        license: pkg.license ?? `see ${pkg.license_file}`,
        source: pkg.repository || pkg.homepage || `https://crates.io/crates/${pkg.name}`,
        authors: (pkg.authors ?? []).map((a) => a.replace(/\s*<[^>]*>/, "")).join(", "),
        dir: dirname(pkg.manifest_path),
      })),
  );
}

function cargoMetadata() {
  const out = execFileSync(
    "cargo",
    [
      "metadata",
      "--format-version",
      "1",
      "--locked",
      "--manifest-path",
      join(ROOT, "src-tauri", "Cargo.toml"),
    ],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] },
  );
  return JSON.parse(out);
}

function sortPackages(list) {
  return list.sort((a, b) =>
    a.name < b.name
      ? -1
      : a.name > b.name
        ? 1
        : a.version < b.version
          ? -1
          : a.version > b.version
            ? 1
            : 0,
  );
}

// ---- Dictionaries ----------------------------------------------------------------------

function dictionaryInfo(entry, root = ROOT) {
  const dir = join(root, "node_modules", entry.pkg);
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const readme = readFileSync(join(dir, "readme.md"), "utf8");
  const upstream = readme.match(/^\[source\]:\s*(\S+)/m)?.[1] ?? "";
  return {
    ...entry,
    version: manifest.version,
    license: manifest.license,
    chosen: CHOSEN[entry.pkg] ?? "",
    repository: repositoryUrl(manifest.repository),
    upstream,
    own: licenseFiles(dir),
    standard: entry.texts.map((id) => ({ name: `${id} (full text)`, text: standardText(id, "") })),
  };
}

/** The LICENSE.txt that ships in each dictionary's folder. */
export function dictionaryLicense(info) {
  const lines = [
    `Spelling dictionary: ${info.name} (${info.code})`,
    "",
    `index.aff and index.dic come from the npm package ${info.pkg} ${info.version}.`,
    "Yunus reads them as data. They are not part of its program.",
    "",
    `License: ${info.license}`,
  ];
  if (info.chosen)
    lines.push(`Yunus distributes them under ${info.chosen}, one of the licenses offered.`);
  lines.push(
    `Source: ${info.repository}`,
    `Original source: ${info.upstream}`,
    `Package: https://www.npmjs.com/package/${info.pkg}/v/${info.version}`,
  );
  for (const file of [...info.own, ...info.standard]) {
    lines.push("", RULE, file.name, RULE, "", file.text);
  }
  return `${lines.join("\n")}\n`;
}

// ---- The notices -----------------------------------------------------------------------

export function renderNotices({ dictionaries, npm, cargo, nameData = NAME_DATA }) {
  const given = new Map();
  const out = [];
  const section = (title, intro) =>
    out.push("", "", "=".repeat(78), title, "=".repeat(78), "", intro);
  const entry = (pkg, texts, extra = []) => {
    out.push("", RULE, `${pkg.name} ${pkg.version}`, `License: ${pkg.license}`);
    if (CHOSEN[pkg.name])
      out.push(`Yunus uses it under ${CHOSEN[pkg.name]}, one of the licenses offered.`);
    out.push(...extra, `Source: ${pkg.source}`, RULE);
    for (const file of texts) {
      const first = given.get(file.text);
      if (first) {
        out.push("", `${file.name}: the same text as given above for ${first}.`);
      } else {
        given.set(file.text, `${pkg.name} ${pkg.version}`);
        out.push("", `${file.name}:`, "", file.text);
      }
    }
  };

  out.push(
    "Yunus: third-party licenses",
    "",
    "Yunus is under the GNU Affero General Public License v3.0. It is built from the software below and ships with",
    "the data files below, each under its own license, whose terms and notices follow.",
    "",
    'This file is made by scripts/licenses.mjs. Run "npm run licenses" to update it.',
    "",
    `1. Spelling dictionaries: ${dictionaries.length}`,
    `2. JavaScript packages: ${npm.length}`,
    `3. Rust crates: ${cargo.length}`,
    `4. Name data: ${nameData.length}`,
  );

  section(
    "1. Spelling dictionaries",
    "These ship as separate files in the dictionaries folder beside the program, each with\n" +
      "its own LICENSE.txt. The spellchecker reads one as data when its language is chosen.",
  );
  for (const info of dictionaries) {
    entry(
      { name: info.pkg, version: info.version, license: info.license, source: info.repository },
      [...info.own, ...info.standard],
      [`Language: ${info.name} (${info.code})`, `Original source: ${info.upstream}`],
    );
  }

  section(
    "2. JavaScript packages",
    "The interface and its fonts are built from these npm packages.",
  );
  for (const pkg of npm) {
    const font = FONT_COPYRIGHTS[pkg.name];
    entry(pkg, textsFor(pkg), font ? [`Font copyright, from the font's own license: ${font}`] : []);
  }

  section(
    "3. Rust crates",
    "The program itself is built from these crates, for Windows, macOS and Linux.",
  );
  for (const pkg of cargo) entry(pkg, textsFor(pkg));

  section(
    "4. Name data",
    "The name generator ships these open datasets inside src/names/names.json. Existing names\n" +
      "were kept in place; new names were appended. src/names/README.md gives the full data-source\n" +
      "note, including datasets that were checked and not used.",
  );
  for (const dataset of nameData) {
    out.push(
      "",
      RULE,
      `${dataset.name} ${dataset.version}`,
      `License: ${dataset.license}`,
      `Source: ${dataset.source}`,
      `License text: ${dataset.licenseUrl}`,
      `Credit: ${dataset.credit}`,
      ...(dataset.citation ? [`Citation: ${dataset.citation}`] : []),
      `Changes: ${dataset.changes}`,
      RULE,
    );
    if (!dataset.licenseText) continue;
    const file = {
      name: `${dataset.licenseText} (full text)`,
      text: standardText(dataset.licenseText, ""),
    };
    const first = given.get(file.text);
    if (first) {
      out.push("", `${file.name}: the same text as given above for ${first}.`);
    } else {
      given.set(file.text, `${dataset.name} ${dataset.version}`);
      out.push("", `${file.name}:`, "", file.text);
    }
  }

  return `${out.join("\n")}\n`;
}

export function buildAll() {
  const dictionaries = DICTIONARIES.map((entry) => dictionaryInfo(entry));
  const files = new Map();
  files.set(
    OUTPUT,
    renderNotices({ dictionaries, npm: npmPackages(), cargo: cargoPackages(cargoMetadata()) }),
  );
  for (const info of dictionaries)
    files.set(join(DICTIONARY_FOLDER, info.code, "LICENSE.txt"), dictionaryLicense(info));
  return files;
}

function main() {
  const check = process.argv.includes("--check");
  const files = buildAll();
  const stale = [];
  for (const [path, text] of files) {
    // A checkout may have turned the line endings into CRLF, which changes nothing.
    const current = existsSync(path) ? readFileSync(path, "utf8").replace(/\r\n/g, "\n") : null;
    if (current === text) continue;
    if (check) {
      stale.push(relative(ROOT, path));
    } else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
      console.log(`Wrote ${relative(ROOT, path)}`);
    }
  }
  if (stale.length > 0) {
    console.error(
      `These license files are out of date:\n  ${stale.join("\n  ")}\nRun "npm run licenses" and commit the result.`,
    );
    process.exit(1);
  }
  if (check) console.log("The license files are up to date.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
