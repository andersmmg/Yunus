# Name generator data

`src/names/names.json` holds the places and names used by the name generator. The shape is:

```json
{
  "source": "credits and licenses",
  "regions": ["Region name", "..."],
  "pool": ["Name", "..."],
  "countries": {
    "CC": {
      "name": "Country name",
      "region": 0,
      "given": { "F": [0, 1], "M": [2, 3] },
      "surnames": [4, 5],
      "local": {
        "F": { "0": "Local spelling" },
        "M": {},
        "surnames": { "0": "Local spelling" }
      }
    }
  }
}
```

`pool` holds each unique plain Latin-script name string once, sorted alphabetically
(case-insensitive). Each country list stores indexes into `pool` in the same frequency/rank order
as before. `region` is an index into `regions`. Empty lists are omitted. `local` is optional: it
maps a list index (as a string) to that entry's local-script spelling; `F` and `M` refer to the
given-name lists and `surnames` refers to the surname list. `generator.ts` rebuilds the entry
objects when it loads the file, so local spellings work unchanged. Existing entries were not
changed, dropped or reordered.

## Sources and merge rules

Base data: [sigpwned/popular-names-by-country-dataset](https://github.com/sigpwned/popular-names-by-country-dataset)
v1.2 (CC0 1.0, public domain), built from Wikipedia's lists of most common names by country.

### Onomaverse (CC BY 4.0)

Used `given-name-frequency.csv` and `surname-frequency.csv` from
[Onomaverse Names Datasets v2026.10](https://onomaverse.com/datasets)
([source repository](https://github.com/onomaverse/datasets)).

> Names data from Onomaverse (https://onomaverse.com/datasets), licensed CC BY 4.0.

Citation: The Onomaverse Team. Onomaverse Names Datasets (v2026.10).
https://onomaverse.com/datasets. Licensed CC BY 4.0.

Changes: every existing list with fewer than 10 entries was raised toward 10, sorted by
`pct_in_country` (highest first), taking the source's gender field (`F`, `M`, or both). Only
Latin-script names of 3-60 characters were added; names already in that list were skipped
(case-insensitive), and new entries were appended after the existing ones. This added 334 entries
(63 female, 47 male, 224 surnames) across 31 countries. Non-Latin-script source rows were skipped
because `name` holds the Latin display spelling; no new `local` spellings were invented.

### WorldNames.info CC0/public-domain pass

After the Onomaverse pass, lists that were still below 20 and had an eligible WorldNames.info
source were raised toward 20, in the source's order, with the same Latin-script, length and
deduplication rules. This added 64 entries across 4 countries.

| Source                                                          | Place / lists          | License                                              | Credit and source                                                                                                                               |
| --------------------------------------------------------------- | ---------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| guaguas 0.3.0 (1920-2021 first names, summed over years by sex) | CL F/M (+10 each)      | CC0 1.0                                              | Names data from guaguas by Riva Quiroga, from Chilean Civil Registry records. https://github.com/rivaquiroga/guaguas                            |
| Personu vārdi (PMLP, lifetime snapshot 2026-07-01)              | LV F/M (+11 each)      | CC0 1.0                                              | Office of Citizenship and Migration Affairs of Latvia (PMLP). https://data.gov.lv/dati/eng/dataset/personu-vardi                                |
| Prénoms les plus donnés au Luxembourg (RNRPP 2020)              | LU F/M (+10 each)      | CC0 1.0                                              | data.public.lu. https://data.public.lu/en/datasets/prenoms-les-plus-donnes-au-luxembourg/                                                       |
| U.S. Social Security Administration — Baby Names (2024)         | US M (+2: Mateo, Levi) | Public domain (U.S. Government work, 17 U.S.C. §105) | U.S. Social Security Administration. https://www.ssa.gov/oact/babynames/limits.html (file retrieved via the aruljohn/popular-baby-names mirror) |

Latvia's PMLP file has no sex column on the lifetime extract; the same snapshot with `Dzimums`
was used, keeping single-word names and restoring normal Latvian title case. Luxembourg's file is
ISO-8859-1 and lists names in descending order by sex.

### United States and Canada expansion

The United States and Canada lists were then raised with open government data. Existing entries
were kept in place; new entries were appended in source frequency or rank order. US F/M were
20/20 before this pass, US surnames 100, CA F/M 11/10, and CA surnames 10.

| Source                                                                                                                                                                           | Place / lists after pass | License                                                                       | Credit and source                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [U.S. SSA Baby Names](https://www.ssa.gov/oact/babynames/names.zip) national data 1880-2025 (totals summed by sex)                                                               | US F 1,000, US M 1,000   | Public domain (U.S. Government work, 17 U.S.C. §105)                          | U.S. Social Security Administration. National totals retrieved via the nkrishnaswami/us-ssa-baby-names-national mirror (`names_ranks_counts.csv`, CC0 1.0 compilation); the earlier 2024 pass (`Mateo`, `Levi`) used aruljohn/popular-baby-names. |
| [U.S. Census Bureau 2010 surnames](https://www2.census.gov/topics/genealogy/2010surnames/names.zip)                                                                              | US surnames 1,000        | Public domain (U.S. Government work, 17 U.S.C. §105)                          | U.S. Census Bureau, `Names_2010Census.csv`.                                                                                                                                                                                                       |
| [Statistics Canada Table 17-10-0147-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1710014701), First names at birth by sex at birth, selected indicators (1991-2025) | CA F 1,000, CA M 1,000   | Statistics Canada Open Licence (attribution required; commercial use allowed) | Adapted from Statistics Canada, Table 17-10-0147-01: First names at birth by sex at birth, selected indicators, 1991 to 2025. This does not constitute an endorsement by Statistics Canada of this product.                                       |
| U.S. Census Bureau 2010 surnames (shared fallback)                                                                                                                               | CA surnames 500          | Public domain (U.S. Government work)                                          | Same Census 2010 file; see the Canada surnames note below.                                                                                                                                                                                        |

- **United States given names:** summed SSA counts across all years 1880-2025 per sex, ordered by
  descending total count (ties by name), skipped names outside the filters (including 2-letter
  names), and appended until each list had 1,000 entries. Direct downloads from `ssa.gov` were
  blocked from this environment, so the CC0 mirror above supplied the same SSA national records.
- **United States surnames:** Census rows in ascending numeric rank, changed from uppercase to
  title case (`Mc` names normalized like `McDonald`), with the same filters and appends to 1,000.
- **Canada given names:** used only national `GEO=Canada` rows with `Indicator=Frequency` and
  `Sex at birth` Female/Male, summed across 1991-2025 (full-table CSV download
  `17100147-eng.zip`). Rows with blank or `..` `VALUE` were skipped. Uppercase source names were
  converted to title case and appended until each list had 1,000 entries. The Open Government
  Portal lists this table under the Open Government Licence - Canada; Statistics Canada's
  licence terms are the Statistics Canada Open Licence credited above.
- **Canada surnames (fallback):** no clean official open Canadian surname frequency dataset was
  found. Statistics Canada publishes first-name tables, not an open surname frequency table;
  Quebec's ISQ "first 1,000 family names by rank, Québec" page/PDF has no open licence
  (© Gouvernement du Québec), so it was skipped. Geneanet and Forebears were not used because
  they have no open licence. The same Census 2010 list was used in rank order to append clearly
  shared North American surnames until Canada had 500 surnames; existing French-Canadian names
  such as `Tremblay`, `Roy` and `Gagnon` remain at the front.

The full license texts for CC BY 4.0, CC0 1.0 and the Statistics Canada Open Licence are in
[THIRD_PARTY_LICENSES.txt](../../THIRD_PARTY_LICENSES.txt), written by `scripts/licenses.mjs`.

## Result

|                                  | Before                    | After                     |
| -------------------------------- | ------------------------- | ------------------------- |
| Countries / regions              | 116 / 14                  | 116 / 14                  |
| Given entries (F + M)            | 2,479 (1,239 F + 1,240 M) | 6,418 (3,208 F + 3,210 M) |
| Given unique names               | 1,441                     | 3,608                     |
| Surname entries (unique)         | 2,770 (1,984)             | 4,160 (2,702)             |
| Places with no surnames          | 19                        | 19                        |
| Places with no given names       | 7                         | 7                         |
| Places with only one gender list | 2 (KH, TH)                | 2 (KH, TH)                |
| `names.json` size after merge    | 204,879 bytes             | 598,573 bytes             |
| `names.json` gzip -9 after merge | 30,882 bytes              | 57,852 bytes              |

### Shared-pool storage compression

After the merges, `names.json` was compacted without changing any names, list order, generated
output or weighting. Each unique plain name string is stored once in the shared `pool`, country
lists reference `pool` indexes, `region` references the `regions` list by index, empty lists are
omitted, and local spellings use the small per-country `local` table. The loader rebuilds the
same entries in the same order.

|                           | Before        | After         |
| ------------------------- | ------------- | ------------- |
| `names.json` size         | 598,573 bytes | 197,541 bytes |
| `names.json` gzip -9 size | 57,852 bytes  | 57,303 bytes  |

Places gained names (before -> after as F/M/surnames):

- **Onomaverse:** AE 16/10/0 -> 16/10/10, BD 0/10/6 -> 10/10/10, BO 10/10/0 -> 10/10/10,
  CN 8/9/39 -> 10/10/39, CR 0/0/22 -> 10/10/22, CY 10/10/0 -> 10/10/10, DZ 10/9/0 -> 10/10/10,
  EC 10/10/0 -> 10/10/10, EG 32/32/0 -> 32/32/10, GR 11/10/7 -> 11/10/10,
  GT 0/0/20 -> 10/10/20, HT 12/10/0 -> 12/10/4, IN 10/10/7 -> 10/10/10,
  IQ 0/10/0 -> 10/10/10, IR 17/17/0 -> 17/17/10, JM 9/9/0 -> 10/10/10,
  JO 10/10/0 -> 10/10/10, KH 0/0/112 -> 1/0/112, KW 10/10/0 -> 10/10/10,
  LB 10/10/0 -> 10/10/10, LU 7/7/30 -> 10/10/30, LY 10/10/0 -> 10/10/10,
  MA 10/10/0 -> 10/10/10, MT 4/4/10 -> 10/10/10, MY 10/10/0 -> 10/10/10,
  PA 10/10/0 -> 10/10/10, PR 10/10/0 -> 10/10/10, SA 10/8/0 -> 10/10/10,
  TN 3/4/0 -> 10/10/10, UY 7/3/0 -> 10/10/10, ZA 10/10/0 -> 10/10/10.
- **WorldNames.info:** CL 10/10/100 -> 20/20/100, LV 9/9/15 -> 20/20/15,
  LU 10/10/30 -> 20/20/30, US 20/18/100 -> 20/20/100.
- **United States/Canada expansion:** US 20/20/100 -> 1,000/1,000/1,000,
  CA 11/10/10 -> 1,000/1,000/500.

### Remaining gaps

- **No surnames (19):** AD, AW, GG, GI, GL, GQ, IM, JE, KG, LI, MC, ML, MN, PF, PK, SM, TH, TJ, VE.
  HT has only 4 surnames.
- **No given names (7):** CU, DO, FJ, LK, SR, VN, XK.
- **Only one gender list (2):** KH (1 female name, 0 male) and TH (0 female, 5 male). KH had only
  one Latin-script given-name row in Onomaverse; TH has no Onomaverse rows.
- **Lists still below 10 (30 places, shown as F/M/surnames):** AD 4/7/0, AW 5/5/0, BY 4/3/10,
  KH 1/0/112, CU 0/0/30, DO 0/0/30, GQ 5/4/0, FJ 0/0/22, PF 14/12/0, GI 8/8/0, GL 12/16/0,
  GG 7/11/0, HT 12/10/4, IM 10/9/0, JE 10/10/0, XK 0/0/20, KG 10/10/0, LI 8/14/0,
  ML 10/10/0, MC 5/5/0, MN 5/5/0, PK 10/10/0, SM 2/3/0, LK 0/0/50, SR 0/0/13,
  TJ 6/4/0, TH 0/5/0, UA 10/9/20, VE 10/10/0, VN 0/0/44.
- Lists between 10 and 19 remain at their baseline (for example CL/LV/LU/US were the only ones
  below 20 with an eligible CC0/public-domain source; US and CA were later raised by the
  expansion above; DE stays 10/10/10).

## Sources checked on WorldNames.info and skipped

Checked the [WorldNames.info sources page](https://world-names.info/sources). Used only sources
whose page and upstream terms clearly give CC0 or public domain.

**CC0 or public domain, but not used:**

- **Sweden — SCB first names and last names (CC0):** Sweden is not one of the 116 places in this
  dataset, and adding a new place was out of scope.
- **United Kingdom — 1849 English & Welsh surnames (public domain):** GB already has 25 surnames
  and 21/24 given names; not low.
- **United States — U.S. Census 2020 surnames (public domain):** not used in the WorldNames.info
  pass; the later United States/Canada expansion used the Census Bureau's 2010 surnames file.
- **Israel — babynamesIL (CC0):** IL already has 26/27 given names and 42 surnames; not low.
- **Germany — Düsseldorf Vornamenstatistik:** WorldNames.info lists Datenlizenz Deutschland Zero
  2.0, but the live Düsseldorf dataset metadata and page state Datenlizenz Deutschland
  Namensnennung 2.0 (DL-DE-BY 2.0), an attribution license. Skipped as not CC0/public domain.

**Skipped because the license is not CC0 or clearly public domain:**

- **Open Government Licence v3.0:** UK ONS first names (England & Wales) and 500 surnames, NRS
  first names and 2024 surnames (Scotland), NISRA first names (Northern Ireland), plus the
  England & Wales / Scotland / Northern Ireland rows.
- **CC BY-SA 4.0:** Spain INE first names (3 files) and surnames, Russia rustemgareev names,
  Wiktionary (kaikki.org) etymology names.
- **CC BY 4.0:** Poland dane.gov.pl (first names x2, surnames), Belgium Statbel first names by
  region, Finland DVV first names and surnames, Norway SSB first names x2 and surnames, Slovenia
  SURS first names and surnames, Ireland CSO first names and surnames, Latvia CSP first names and
  surnames, Italy ISTAT, Argentina RENAPER, Quebec, Australia NSW and SA, Austria Statistik
  Austria, New Zealand Stats NZ, Iceland, Czech Republic, Lithuania, Rwanda, and Taiwan MOI
  (Open Government Data License v1.0, CC BY 4.0 equivalent).
- **Other CC BY versions:** Basque Country EUSTAT (CC BY 3.0), Germany Berlin and Köln first names
  (CC BY 3.0 DE), Buenos Aires permitted names (CC BY 2.5 AR).
- **Licence Ouverte 2.0 (Etalab):** France INSEE first names and surnames (one surname file via
  HuggingFace, whose package is MIT).
- **Government/open data with attribution, custom terms, or unclear terms:** Brazil IBGE first
  names and surnames (attribution); Bulgaria NSI first names x2 (EU PSI, attribution); Chile
  SRCeI 2022-2025 first names and surnames (Ley 20.285, attribution); Faroe Islands (attribution
  permission); Greenland (attribution, commercial reuse allowed); Serbia SORS first names and
  surnames (free reuse terms); Netherlands Meertens first names and surnames (attribution);
  Switzerland BFS (attribution); Belgium Statbel newborn first names and surnames (attribution);
  Canary Islands ISTAC, Kazakhstan, Armenia, Hungary, Malta NSO, South Africa StatsSA
  (attribution-only); Moldova ASP (free reuse without restrictions, but not explicitly
  CC0/public domain).
- **No explicit license:** Russia meule/names first names and sorokinpf/russian_names surnames.
