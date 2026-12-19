# Third-party notices

Yunus itself is under the GNU Affero General Public License v3.0 (see [LICENSE](LICENSE)). It is built from other open-source projects and ships with files from others, each under its own license.

The full list is [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt): every npm package and Rust crate in the app plus the open name datasets, with version, license, source, credit and full license texts where available. The installer puts that file beside the program, and Help > About Yunus > Third-party licenses shows it. `npm run licenses` writes it from `package-lock.json`, `cargo metadata` and the name-data list in `scripts/licenses.mjs`, and `npm run licenses:check` fails when it is out of date.

## Spelling dictionaries

The dictionaries are data files, not part of the program. The installer puts each one in its own folder, `dictionaries/<language>/` beside the program, with a `LICENSE.txt` that gives its license in full and a link to its source. The spellchecker reads one when its language is chosen.

| Package            | Language     | License                        | Yunus distributes it under              |
| ------------------ | ------------ | ------------------------------ | --------------------------------------- |
| `dictionary-en`    | English (US) | MIT and BSD                    | MIT and BSD                             |
| `dictionary-en-gb` | English (UK) | MIT and BSD                    | MIT and BSD                             |
| `dictionary-es`    | Spanish      | GPL-3.0 or LGPL-3.0 or MPL-1.1 | MPL-1.1                                 |
| `dictionary-fr`    | French       | MPL-2.0                        | MPL-2.0                                 |
| `dictionary-de`    | German       | GPL-2.0 or GPL-3.0             | GPL-2.0 or GPL-3.0, both texts included |
| `dictionary-it`    | Italian      | GPL-3.0                        | GPL-3.0                                 |
| `dictionary-pt`    | Portuguese   | LGPL-3.0 or MPL-2.0            | MPL-2.0                                 |
| `dictionary-ru`    | Russian      | BSD-3-Clause                   | BSD-3-Clause                            |

The German and Italian dictionaries are under the GPL. They ship beside Yunus as separate, unchanged files, with the GPL's text and a link to their source. The program only reads them as data, so they are an aggregate with it, not part of it.

## Fonts

All bundled fonts are under the SIL Open Font License 1.1: Inter, Libertinus Serif, EB Garamond, Courier Prime, Source Serif 4, OpenDyslexic and Atkinson Hyperlegible. A website exported from Yunus carries Inter and Libertinus Serif, with their license and copyright lines in `assets/fonts/OFL.txt`.

## Name data

The name generator reads `src/names/names.json`. Its base data is [sigpwned/popular-names-by-country-dataset](https://github.com/sigpwned/popular-names-by-country-dataset) v1.2 (CC0 1.0, public domain), built from Wikipedia's lists of most common names by country. Open datasets were then merged in to fill low and missing lists; existing names were kept and new names were appended. The fantasy styles use example names and word blocks from NamingRealm and NameForge. [src/names/README.md](src/names/README.md) records the merge rules, every source, and the sources that were checked and skipped.

| Source                                                                                                                          | Place(s)                                         | License                                                                       | Credit                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Onomaverse Names Datasets](https://onomaverse.com/datasets) v2026.10                                                           | 31 countries (given names and surnames)          | CC BY 4.0                                                                     | Names data from Onomaverse (https://onomaverse.com/datasets), licensed CC BY 4.0.                                                                                                                           |
| [guaguas](https://github.com/rivaquiroga/guaguas) 0.3.0 (1920-2021)                                                             | Chile first names                                | CC0 1.0                                                                       | Names data from guaguas by Riva Quiroga, from Chilean Civil Registry records.                                                                                                                               |
| [Personu vārdi](https://data.gov.lv/dati/eng/dataset/personu-vardi) (2026-07-01)                                                | Latvia first names                               | CC0 1.0                                                                       | Office of Citizenship and Migration Affairs of Latvia (PMLP).                                                                                                                                               |
| [Prénoms les plus donnés au Luxembourg](https://data.public.lu/en/datasets/prenoms-les-plus-donnes-au-luxembourg/) (RNRPP 2020) | Luxembourg first names                           | CC0 1.0                                                                       | data.public.lu.                                                                                                                                                                                             |
| [U.S. SSA Baby Names](https://www.ssa.gov/oact/babynames/names.zip) (national data 1880-2025; 2024 extract also used)           | United States given names                        | Public domain (U.S. Government work)                                          | U.S. Social Security Administration; national totals via nkrishnaswami/us-ssa-baby-names-national (CC0 1.0 compilation), 2024 pass via aruljohn/popular-baby-names.                                         |
| [U.S. Census Bureau 2010 surnames](https://www2.census.gov/topics/genealogy/2010surnames/names.zip)                             | United States surnames; Canada surnames fallback | Public domain (U.S. Government work)                                          | U.S. Census Bureau.                                                                                                                                                                                         |
| [Statistics Canada Table 17-10-0147-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1710014701) (1991-2025)           | Canada given names                               | Statistics Canada Open Licence (attribution required; commercial use allowed) | Adapted from Statistics Canada, Table 17-10-0147-01: First names at birth by sex at birth, selected indicators, 1991 to 2025. This does not constitute an endorsement by Statistics Canada of this product. |
| [NamingRealm Open Fantasy Name Corpus](https://namingrealm.com/data/)                                                           | Fantasy styles: Elven, Dwarven, Orcish, Draconic, Halfling, Gnome, Goblin, Tiefling, Dragonborn | CC BY 4.0 | Fantasy name corpus by NamingRealm (https://namingrealm.com/data/), licensed CC BY 4.0. |
| [NameForge Naming Corpus](https://nameforge.name/data) v1                                                                        | Fantasy styles: Fae, Dwarven, Halfling, Gnome, Dragonborn, Celestial, Merfolk (Dwarven and Dragonborn surnames only) | CC BY 4.0 | Data: NameForge Naming Corpus v1, https://nameforge.name/data (CC BY 4.0). |

The CC BY 4.0, CC0 1.0 and Statistics Canada Open Licence texts are in [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt) with each source's changes noted. WorldNames.info sources under attribution-only, CC BY/CC BY-SA, OGL or unclear licenses were not used; see `src/names/README.md` for the skipped list.

## Other software

`jszip` is offered under MIT or GPL-3.0-or-later. Yunus uses it under MIT.

The optional search-by-meaning model, all-MiniLM-L6-v2, is downloaded only when the writer asks for it, and is under the Apache-2.0 license.

The optional next-word suggestion model, SmolLM2-360M, is downloaded only when the writer asks for it, and is under the Apache-2.0 license.
