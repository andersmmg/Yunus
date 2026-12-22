/** Curated characters for writing, and the small recent list kept between picker visits. */

export type CharacterCategory =
  | "Dashes and punctuation"
  | "Quotes"
  | "Spaces"
  | "Accented letters"
  | "Currency"
  | "Symbols"
  | "Arrows";

export const CHARACTER_CATEGORIES: readonly CharacterCategory[] = [
  "Dashes and punctuation",
  "Quotes",
  "Spaces",
  "Accented letters",
  "Currency",
  "Symbols",
  "Arrows",
];

export interface SpecialCharacter {
  char: string;
  name: string;
  keywords: string;
  category: CharacterCategory;
}

function item(
  char: string,
  name: string,
  keywords: string,
  category: CharacterCategory,
): SpecialCharacter {
  return { char, name, keywords, category };
}

export const SPECIAL_CHARACTERS: readonly SpecialCharacter[] = [
  // Dashes and punctuation
  item("\u2014", "Em dash", "em dash emdash long dash", "Dashes and punctuation"),
  item("\u2013", "En dash", "en dash endash dash", "Dashes and punctuation"),
  item("\u2012", "Figure dash", "figure dash number", "Dashes and punctuation"),
  item("\u2015", "Horizontal bar", "horizontal bar dash", "Dashes and punctuation"),
  item("\u2212", "Minus sign", "minus sign math subtraction", "Dashes and punctuation"),
  item("\u2026", "Ellipsis", "ellipsis dots three dots", "Dashes and punctuation"),
  item("\u00b7", "Middle dot", "middle dot interpunct", "Dashes and punctuation"),
  item("\u2022", "Bullet", "bullet point list", "Dashes and punctuation"),
  item("\u00a7", "Section sign", "section sign paragraph law", "Dashes and punctuation"),
  item("\u00b6", "Pilcrow sign", "pilcrow paragraph mark", "Dashes and punctuation"),
  item("\u2020", "Dagger", "dagger footnote", "Dashes and punctuation"),
  item("\u2021", "Double dagger", "double dagger footnote", "Dashes and punctuation"),
  item("\u2030", "Per mille sign", "per mille permille", "Dashes and punctuation"),
  item("\u2032", "Prime", "prime feet minutes", "Dashes and punctuation"),
  item("\u2033", "Double prime", "double prime inches seconds", "Dashes and punctuation"),
  item("\u00b0", "Degree sign", "degree sign temperature angle", "Dashes and punctuation"),
  item(
    "\u00a1",
    "Inverted exclamation mark",
    "inverted exclamation spanish",
    "Dashes and punctuation",
  ),
  item("\u00bf", "Inverted question mark", "inverted question spanish", "Dashes and punctuation"),

  // Quotes
  item("\u201c", "Left double quotation mark", "left double quote curly opening", "Quotes"),
  item("\u201d", "Right double quotation mark", "right double quote curly closing", "Quotes"),
  item("\u2018", "Left single quotation mark", "left single quote curly opening", "Quotes"),
  item(
    "\u2019",
    "Right single quotation mark",
    "right single quote curly closing apostrophe",
    "Quotes",
  ),
  item("\u201a", "Single low quotation mark", "single low quote", "Quotes"),
  item("\u201e", "Double low quotation mark", "double low quote", "Quotes"),
  item("\u00ab", "Left guillemet", "left guillemet angle quote", "Quotes"),
  item("\u00bb", "Right guillemet", "right guillemet angle quote", "Quotes"),
  item("\u2039", "Left single guillemet", "left single guillemet angle quote", "Quotes"),
  item("\u203a", "Right single guillemet", "right single guillemet angle quote", "Quotes"),

  // Spaces
  item("\u00a0", "Non-breaking space", "nbsp non breaking space no break space", "Spaces"),
  item("\u202f", "Narrow no-break space", "narrow nbsp narrow no break space", "Spaces"),
  item("\u2009", "Thin space", "thin space", "Spaces"),
  item("\u2002", "En space", "en space", "Spaces"),
  item("\u2003", "Em space", "em space", "Spaces"),
  item("\u200b", "Zero width space", "zero width space zwsp invisible", "Spaces"),

  // Accented letters
  item("\u00e1", "a acute", "aacute a acute accent lowercase", "Accented letters"),
  item("\u00e0", "a grave", "agrave a grave accent lowercase", "Accented letters"),
  item("\u00e2", "a circumflex", "acircumflex a circumflex lowercase", "Accented letters"),
  item("\u00e4", "a diaeresis", "adieresis a diaeresis a umlaut lowercase", "Accented letters"),
  item("\u00e3", "a tilde", "atilde a tilde lowercase", "Accented letters"),
  item("\u00e5", "a ring", "aring a ring above lowercase", "Accented letters"),
  item("\u00e6", "ae ligature", "ae ligature lowercase", "Accented letters"),
  item("\u00e7", "c cedilla", "ccedilla c cedilla lowercase", "Accented letters"),
  item("\u00e9", "e acute", "eacute e acute accent lowercase", "Accented letters"),
  item("\u00e8", "e grave", "egrave e grave accent lowercase", "Accented letters"),
  item("\u00ea", "e circumflex", "ecircumflex e circumflex lowercase", "Accented letters"),
  item("\u00eb", "e diaeresis", "edieresis e diaeresis e umlaut lowercase", "Accented letters"),
  item("\u00ed", "i acute", "iacute i acute accent lowercase", "Accented letters"),
  item("\u00ec", "i grave", "igrave i grave accent lowercase", "Accented letters"),
  item("\u00ee", "i circumflex", "icircumflex i circumflex lowercase", "Accented letters"),
  item("\u00ef", "i diaeresis", "idieresis i diaeresis lowercase", "Accented letters"),
  item("\u00f1", "n tilde", "ntilde n tilde lowercase", "Accented letters"),
  item("\u00f3", "o acute", "oacute o acute accent lowercase", "Accented letters"),
  item("\u00f2", "o grave", "ograve o grave accent lowercase", "Accented letters"),
  item("\u00f4", "o circumflex", "ocircumflex o circumflex lowercase", "Accented letters"),
  item("\u00f6", "o diaeresis", "odieresis o diaeresis o umlaut lowercase", "Accented letters"),
  item("\u00f5", "o tilde", "otilde o tilde lowercase", "Accented letters"),
  item("\u00f8", "o slash", "oslash o slash lowercase", "Accented letters"),
  item("\u0153", "oe ligature", "oe ligature lowercase", "Accented letters"),
  item("\u00fa", "u acute", "uacute u acute accent lowercase", "Accented letters"),
  item("\u00f9", "u grave", "ugrave u grave accent lowercase", "Accented letters"),
  item("\u00fb", "u circumflex", "ucircumflex u circumflex lowercase", "Accented letters"),
  item("\u00fc", "u diaeresis", "udieresis u diaeresis u umlaut lowercase", "Accented letters"),
  item("\u00fd", "y acute", "yacute y acute accent lowercase", "Accented letters"),
  item("\u00ff", "y diaeresis", "ydieresis y diaeresis lowercase", "Accented letters"),
  item("\u00df", "eszett", "eszett sharp s scharfes s lowercase", "Accented letters"),
  item("\u00c1", "A acute", "Aacute A acute accent uppercase", "Accented letters"),
  item("\u00c0", "A grave", "Agrave A grave accent uppercase", "Accented letters"),
  item("\u00c2", "A circumflex", "Acircumflex A circumflex uppercase", "Accented letters"),
  item("\u00c4", "A diaeresis", "Adieresis A diaeresis A umlaut uppercase", "Accented letters"),
  item("\u00c3", "A tilde", "Atilde A tilde uppercase", "Accented letters"),
  item("\u00c5", "A ring", "Aring A ring above uppercase", "Accented letters"),
  item("\u00c6", "AE ligature", "AE ligature uppercase", "Accented letters"),
  item("\u00c7", "C cedilla", "Ccedilla C cedilla uppercase", "Accented letters"),
  item("\u00c9", "E acute", "Eacute E acute accent uppercase", "Accented letters"),
  item("\u00c8", "E grave", "Egrave E grave accent uppercase", "Accented letters"),
  item("\u00ca", "E circumflex", "Ecircumflex E circumflex uppercase", "Accented letters"),
  item("\u00cb", "E diaeresis", "Edieresis E diaeresis E umlaut uppercase", "Accented letters"),
  item("\u00cd", "I acute", "Iacute I acute accent uppercase", "Accented letters"),
  item("\u00cc", "I grave", "Igrave I grave accent uppercase", "Accented letters"),
  item("\u00ce", "I circumflex", "Icircumflex I circumflex uppercase", "Accented letters"),
  item("\u00cf", "I diaeresis", "Idieresis I diaeresis uppercase", "Accented letters"),
  item("\u00d1", "N tilde", "Ntilde N tilde uppercase", "Accented letters"),
  item("\u00d3", "O acute", "Oacute O acute accent uppercase", "Accented letters"),
  item("\u00d2", "O grave", "Ograve O grave accent uppercase", "Accented letters"),
  item("\u00d4", "O circumflex", "Ocircumflex O circumflex uppercase", "Accented letters"),
  item("\u00d6", "O diaeresis", "Odieresis O diaeresis O umlaut uppercase", "Accented letters"),
  item("\u00d5", "O tilde", "Otilde O tilde uppercase", "Accented letters"),
  item("\u00d8", "O slash", "Oslash O slash uppercase", "Accented letters"),
  item("\u0152", "OE ligature", "OE ligature uppercase", "Accented letters"),
  item("\u00da", "U acute", "Uacute U acute accent uppercase", "Accented letters"),
  item("\u00d9", "U grave", "Ugrave U grave accent uppercase", "Accented letters"),
  item("\u00db", "U circumflex", "Ucircumflex U circumflex uppercase", "Accented letters"),
  item("\u00dc", "U diaeresis", "Udieresis U diaeresis U umlaut uppercase", "Accented letters"),
  item("\u00dd", "Y acute", "Yacute Y acute accent uppercase", "Accented letters"),
  item("\u0178", "Y diaeresis", "Ydieresis Y diaeresis uppercase", "Accented letters"),

  // Currency
  item("\u20ac", "Euro sign", "euro currency", "Currency"),
  item("\u00a3", "Pound sterling sign", "pound sterling british currency", "Currency"),
  item("\u00a5", "Yen sign", "yen yuan japanese chinese currency", "Currency"),
  item("\u00a2", "Cent sign", "cent currency", "Currency"),
  item("\u20b9", "Indian rupee sign", "rupee india currency", "Currency"),
  item("\u20bd", "Russian ruble sign", "ruble rouble russia currency", "Currency"),
  item("\u20a9", "South Korean won sign", "won korea currency", "Currency"),
  item("\u20ba", "Turkish lira sign", "lira turkey currency", "Currency"),
  item("\u20aa", "Israeli new shekel sign", "shekel israel currency", "Currency"),
  item("\u20b1", "Philippine peso sign", "peso philippines currency", "Currency"),
  item("\u20bf", "Bitcoin sign", "bitcoin crypto currency", "Currency"),

  // Symbols
  item("\u00a9", "Copyright sign", "copyright", "Symbols"),
  item("\u00ae", "Registered sign", "registered trademark", "Symbols"),
  item("\u2122", "Trade mark sign", "trademark trade mark", "Symbols"),
  item("\u00b1", "Plus-minus sign", "plus minus", "Symbols"),
  item("\u00d7", "Multiplication sign", "multiply times multiplication", "Symbols"),
  item("\u00f7", "Division sign", "divide division", "Symbols"),
  item("\u2260", "Not equal sign", "not equal inequality", "Symbols"),
  item("\u2248", "Almost equal sign", "almost equal approximately", "Symbols"),
  item("\u221e", "Infinity sign", "infinity", "Symbols"),
  item("\u00ac", "Not sign", "not logical negation", "Symbols"),
  item("\u00b5", "Micro sign", "micro mu", "Symbols"),
  item("\u2713", "Check mark", "check tick done", "Symbols"),
  item("\u2605", "Star", "star favorite", "Symbols"),
  item("\u2665", "Heart symbol", "heart love", "Symbols"),
  item("\u266a", "Musical note", "music note", "Symbols"),

  // Arrows
  item("\u2192", "Right arrow", "right arrow next forward", "Arrows"),
  item("\u2190", "Left arrow", "left arrow back previous", "Arrows"),
  item("\u2191", "Up arrow", "up arrow", "Arrows"),
  item("\u2193", "Down arrow", "down arrow", "Arrows"),
  item("\u2194", "Left-right arrow", "left right arrow horizontal", "Arrows"),
  item("\u2195", "Up-down arrow", "up down arrow vertical", "Arrows"),
  item("\u21d2", "Right double arrow", "right double arrow implies", "Arrows"),
  item("\u21d0", "Left double arrow", "left double arrow", "Arrows"),
  item("\u21d4", "Left-right double arrow", "left right double arrow equivalent", "Arrows"),
  item("\u2197", "Up-right arrow", "up right arrow diagonal", "Arrows"),
  item("\u2198", "Down-right arrow", "down right arrow diagonal", "Arrows"),
];

const byChar = new Map(SPECIAL_CHARACTERS.map((entry) => [entry.char, entry]));

export function characterFor(char: string): SpecialCharacter | undefined {
  return byChar.get(char);
}

function searchable(entry: SpecialCharacter): string {
  return `${entry.char} ${entry.name} ${entry.keywords}`.toLowerCase();
}

export function searchSpecialCharacters(query: string): SpecialCharacter[] {
  const normalized = query.trim().toLowerCase().replace(/[-_]+/g, " ");
  if (!normalized) return [...SPECIAL_CHARACTERS];
  const words = normalized.split(/\s+/).filter(Boolean);
  return SPECIAL_CHARACTERS.filter((entry) => {
    const text = searchable(entry);
    return words.every((word) => text.includes(word));
  });
}

export const MAX_RECENT_CHARACTERS = 10;
const RECENT_KEY = "editor.specialCharacters.recent";

export function recentCharacters(): string[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const value of raw) {
      if (typeof value !== "string" || seen.has(value) || !byChar.has(value)) continue;
      seen.add(value);
      result.push(value);
      if (result.length === MAX_RECENT_CHARACTERS) break;
    }
    return result;
  } catch {
    return [];
  }
}

export function rememberSpecialCharacter(char: string): void {
  if (!byChar.has(char)) return;
  const next = [char, ...recentCharacters().filter((item) => item !== char)].slice(
    0,
    MAX_RECENT_CHARACTERS,
  );
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Storage might be full or unavailable
  }
}
