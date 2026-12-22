import type { FountainTitlePageField, PmNode } from "../lib/types";
import {
  cleanLineKind,
  ensureParenthetical,
  missingParenthetical,
  spacedAfter,
  type ScreenplayLineKind,
} from "./model";

export type EmphasisMark = "bold" | "italic" | "underline";

export interface FountainSpan {
  text: string;
  marks?: EmphasisMark[];
}

export interface FountainElement {
  kind: ScreenplayLineKind;
  text: string;
  spans?: FountainSpan[];
  spaced?: boolean;
}

const EMPHASIS_MARKS: readonly EmphasisMark[] = ["bold", "italic", "underline"];

function sortMarks(marks: Iterable<EmphasisMark>): EmphasisMark[] {
  const set = new Set(marks);
  return EMPHASIS_MARKS.filter((mark) => set.has(mark));
}

function sameMarks(a: readonly EmphasisMark[] | undefined, b: readonly EmphasisMark[] | undefined) {
  const left = sortMarks(a ?? []).join(",");
  const right = sortMarks(b ?? []).join(",");
  return left === right;
}

function addSpan(spans: FountainSpan[], text: string, marks: readonly EmphasisMark[]): void {
  if (!text) return;
  const sorted = sortMarks(marks);
  const last = spans[spans.length - 1];
  if (last && sameMarks(last.marks, sorted)) {
    last.text += text;
    return;
  }
  spans.push(sorted.length ? { text, marks: sorted } : { text });
}

export interface FountainScene {
  title: string;
  elements: FountainElement[];
  doc: PmNode;
}

const SCENE_HEADING =
  /^(?:int\.?\s*\/\s*ext\.?|ext\.?\s*\/\s*int\.?|i\s*\/\s*e\.?|int\.|ext\.|est\.)(?=\s|$)/i;

const TRANSITION =
  /^(?:[A-Z][A-Z0-9 .,'’()-]*TO:|(?:FADE (?:IN|OUT)|(?:SMASH )?CUT TO (?:BLACK|WHITE)|FADE TO (?:BLACK|WHITE))\.)$/u;

export interface ParsedFountainTitlePage {
  fields: FountainTitlePageField[];
  /** Everything after the blank line that ends the title page. */
  body: string;
}

export interface TitlePageBook {
  title?: string;
  author?: string;
  copyright?: string;
  publishing?: { fountainTitlePage?: FountainTitlePageField[] };
}

const TITLE_PAGE_KEYS = new Set([
  "title",
  "credit",
  "author",
  "authors",
  "source",
  "draft date",
  "date",
  "contact",
  "copyright",
  "notes",
  "revision",
]);

const TITLE_PAGE_LINE = /^([^:\n]+?)\s*:\s*(.*)$/u;

/** Title page keys that have a field of their own on a book. */
const BOOK_TITLE_PAGE_KEYS = new Set(["title", "author", "authors", "copyright"]);

function isBookTitlePageKey(key: string): boolean {
  return BOOK_TITLE_PAGE_KEYS.has(titlePageKey(key));
}

interface InlineToken {
  kind: "text" | "delim";
  text: string;
  marks?: EmphasisMark[];
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}_]/u.test(ch);
}

function tokenizeInline(line: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let i = 0;
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === "\\" && i + 1 < line.length) {
      tokens.push({ kind: "text", text: line[i + 1]! });
      i += 2;
      continue;
    }
    if (ch === "*") {
      let run = 1;
      while (line[i + run] === "*") run += 1;
      if (run <= 3) {
        const marks: EmphasisMark[] =
          run === 1 ? ["italic"] : run === 2 ? ["bold"] : ["bold", "italic"];
        tokens.push({ kind: "delim", text: line.slice(i, i + run), marks });
      } else {
        tokens.push({ kind: "text", text: line.slice(i, i + run) });
      }
      i += run;
      continue;
    }
    if (ch === "_" && !(isWordChar(line[i - 1]) && isWordChar(line[i + 1]))) {
      tokens.push({ kind: "delim", text: "_", marks: ["underline"] });
      i += 1;
      continue;
    }
    tokens.push({ kind: "text", text: ch });
    i += 1;
  }
  return tokens;
}

function markerForMarks(marks: readonly EmphasisMark[]): string {
  const set = new Set(marks);
  const bold = set.has("bold");
  const italic = set.has("italic");
  const star = bold && italic ? "***" : bold ? "**" : italic ? "*" : "";
  return `${star}${set.has("underline") ? "_" : ""}`;
}

interface EmphasisFrame {
  marks: EmphasisMark[];
  openText: string;
  spans: FountainSpan[];
}

function parseInlineLine(line: string): FountainSpan[] {
  const stack: EmphasisFrame[] = [{ marks: [], openText: "", spans: [] }];
  const activeMarks = () => sortMarks(stack.flatMap((frame) => frame.marks));
  const appendToParent = (spans: FountainSpan[]) => {
    const parent = stack[stack.length - 1]!;
    for (const span of spans) addSpan(parent.spans, span.text, span.marks ?? []);
  };
  for (const token of tokenizeInline(line)) {
    if (token.kind === "text") {
      addSpan(stack[stack.length - 1]!.spans, token.text, activeMarks());
      continue;
    }
    const remaining = new Set(token.marks ?? []);
    let closed = false;
    while (stack.length > 1) {
      const top = stack[stack.length - 1]!;
      if (!top.marks.every((mark) => remaining.has(mark))) break;
      for (const mark of top.marks) remaining.delete(mark);
      stack.pop();
      appendToParent(top.spans);
      closed = true;
    }
    if (closed && remaining.size === 0) continue;
    const active = activeMarks();
    const nextMarks = sortMarks(remaining as Set<EmphasisMark>);
    if (nextMarks.some((mark) => active.includes(mark))) {
      addSpan(stack[stack.length - 1]!.spans, token.text, active);
      continue;
    }
    stack.push({
      marks: nextMarks,
      openText: closed ? markerForMarks(nextMarks) : token.text,
      spans: [],
    });
  }
  while (stack.length > 1) {
    const top = stack.pop()!;
    const parentMarks = activeMarks();
    const flattened: FountainSpan[] = [];
    addSpan(flattened, top.openText, parentMarks);
    for (const span of top.spans) {
      const kept = (span.marks ?? []).filter((mark) => !top.marks.includes(mark));
      addSpan(flattened, span.text, kept);
    }
    appendToParent(flattened);
  }
  return stack[0]!.spans;
}

export function parseFountainSpans(raw: string): FountainSpan[] {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const spans: FountainSpan[] = [];
  lines.forEach((line, index) => {
    if (index > 0) addSpan(spans, "\n", []);
    for (const span of parseInlineLine(line)) addSpan(spans, span.text, span.marks ?? []);
  });
  return spans;
}

function spansHaveMarks(spans: readonly FountainSpan[]): boolean {
  return spans.some((span) => (span.marks?.length ?? 0) > 0);
}

function plainFountainText(raw: string): string {
  return parseFountainSpans(raw)
    .map((span) => span.text)
    .join("");
}

function titlePageKey(key: string): string {
  return key.trim().toLowerCase().replace(/\s+/g, " ");
}

export function parseFountainTitlePage(input: string): ParsedFountainTitlePage {
  const normalized = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const blank = lines.findIndex((line) => line.trim() === "");
  const end = blank === -1 ? lines.length : blank;
  if (end === 0) return { fields: [], body: normalized };
  const block = lines.slice(0, end);
  const first = TITLE_PAGE_LINE.exec(block[0]!.trim());
  if (!first) return { fields: [], body: normalized };
  const known = TITLE_PAGE_KEYS.has(titlePageKey(first[1]!));
  if (!known) {
    const keyLines = block.filter((line) => TITLE_PAGE_LINE.test(line.trim()));
    if (keyLines.length < 2) return { fields: [], body: normalized };
  }
  const fields: FountainTitlePageField[] = [];
  for (const raw of block) {
    const line = raw.trim();
    if (!line) continue;
    const continued = /^[ \t]/.test(raw);
    const match = continued ? null : TITLE_PAGE_LINE.exec(line);
    if (match) {
      fields.push({ key: match[1]!.trim(), value: (match[2] ?? "").trim() });
    } else if (fields.length > 0) {
      const previous = fields[fields.length - 1]!;
      previous.value = previous.value ? `${previous.value}\n${line}` : line;
    }
  }
  for (const field of fields) field.value = plainFountainText(field.value);
  const body = blank === -1 ? "" : lines.slice(blank + 1).join("\n");
  return { fields: fields.filter((field) => field.value.trim()), body };
}

export function formatFountainTitlePage(fields: FountainTitlePageField[]): string {
  const lines: string[] = [];
  for (const field of fields) {
    const key = field.key.trim();
    const value = field.value.replace(/\r\n?/g, "\n").trim();
    if (!key || !value) continue;
    const [first, ...rest] = value.split("\n");
    lines.push(`${key}: ${first}`);
    for (const line of rest) lines.push(line ? `    ${line}` : "");
  }
  return lines.join("\n");
}

/** The stored title page lines that are not read into fields on a book, as plain text. */
export function formatFountainMetadata(fields: FountainTitlePageField[]): string {
  return formatFountainTitlePage(
    fields.filter((field) => !isBookTitlePageKey(String(field?.key ?? "").trim())),
  );
}

/** Reads plain `Key: value` title page metadata, leaving out book fields such as title. */
export function parseFountainMetadata(input: string): FountainTitlePageField[] {
  const lines = input.replace(/\r\n?/g, "\n").split("\n");
  const fields: FountainTitlePageField[] = [];
  let current: FountainTitlePageField | null = null;
  let blank = false;
  for (const raw of lines) {
    if (!raw.trim()) {
      blank = current !== null;
      continue;
    }
    const continued = /^[ \t]/.test(raw);
    const match = continued ? null : TITLE_PAGE_LINE.exec(raw.trim());
    if (match) {
      const key = match[1]!.trim();
      if (isBookTitlePageKey(key)) {
        current = null;
      } else {
        current = { key, value: (match[2] ?? "").trim() };
        fields.push(current);
      }
    } else if (current) {
      const text = raw.trim();
      if (blank && current.value) current.value += "\n";
      current.value = current.value ? `${current.value}\n${text}` : text;
    }
    blank = false;
  }
  return fields
    .map((field) => ({ key: field.key, value: plainFountainText(field.value).trim() }))
    .filter((field) => field.key && field.value);
}

export function titlePageFieldsForBook(
  book: TitlePageBook | undefined,
  fallbackTitle = "",
): FountainTitlePageField[] {
  const stored = (book?.publishing?.fountainTitlePage ?? [])
    .map((field) => ({
      key: String(field?.key ?? "").trim(),
      value: String(field?.value ?? "")
        .replace(/\r\n?/g, "\n")
        .trim(),
    }))
    .filter((field) => field.key && field.value);
  const title = (book?.title ?? "").trim() || fallbackTitle.trim();
  const storedAuthor = stored.find((field) => {
    const key = titlePageKey(field.key);
    return key === "author" || key === "authors";
  })?.value;
  const author = (book?.author ?? "").trim() || storedAuthor || "";
  const credit = stored.find((field) => titlePageKey(field.key) === "credit")?.value ?? "";
  const storedCopyright =
    stored.find((field) => titlePageKey(field.key) === "copyright")?.value ?? "";
  const copyright =
    book?.copyright === undefined ? storedCopyright : book.copyright.replace(/\r\n?/g, "\n").trim();
  const remaining = stored.filter((field) => {
    const key = titlePageKey(field.key);
    return (
      key !== "title" &&
      key !== "author" &&
      key !== "authors" &&
      key !== "credit" &&
      key !== "copyright"
    );
  });
  const out: FountainTitlePageField[] = [];
  if (title) out.push({ key: "Title", value: title });
  if (credit) out.push({ key: "Credit", value: credit });
  if (author) out.push({ key: "Author", value: author });
  out.push(...remaining);
  if (copyright) out.push({ key: "Copyright", value: copyright });
  return out;
}

const SPECIAL_START = /^[.!@>~=]/;

const PAGE_BREAK = /^={3,}$/;

function lineText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/\n/g, " ").trimStart();
}

function hasCase(text: string): boolean {
  return /\p{L}/u.test(text) && text !== text.toLowerCase();
}

function isSceneHeading(raw: string): boolean {
  return SCENE_HEADING.test(raw.trim());
}

function isTransition(raw: string): boolean {
  const text = raw.trim();
  return hasCase(text) && text === text.toUpperCase() && TRANSITION.test(text);
}

function isParentheticalLine(raw: string): boolean {
  const text = raw.trim();
  return text.length >= 2 && text.startsWith("(") && text.endsWith(")");
}

/** Uppercase line with an optional extension, as Fountain reads a character cue. */
function isCueLike(raw: string): boolean {
  let text = raw.trim();
  if (!text || SPECIAL_START.test(text) || /^[*_[(]/.test(text)) return false;
  while (/\([^()]*\)\s*$/.test(text)) text = text.replace(/\([^()]*\)\s*$/, "").trim();
  if (!text || !hasCase(text)) return false;
  return text === text.toUpperCase();
}

function isStandardCue(raw: string): boolean {
  const text = raw.trim();
  return isCueLike(text) && text === text.toUpperCase();
}

function actionNeedsForce(
  elements: readonly FountainElement[],
  index: number,
  text: string,
): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (SPECIAL_START.test(trimmed)) return true;
  if (isSceneHeading(trimmed)) return true;
  if (isTransition(trimmed)) return true;
  if (!isCueLike(trimmed)) return false;
  if (index > 0 && !spacedAfter(elements, index - 1)) return false;
  const next = elements[index + 1];
  if (!next || spacedAfter(elements, index)) return false;
  if (next.kind === "pageBreak") return false;
  const nextText = lineText(next.text).trim();
  return nextText !== "" && !PAGE_BREAK.test(nextText);
}

function escapePlain(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\*/g, "\\*")
    .replace(/_/g, "\\_")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
}

function stripUnsupportedBlocks(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (ch === "\\" && next !== undefined) {
      out += ch + next;
      i += 2;
      continue;
    }
    if (ch === "[" && next === "[") {
      i += 2;
      while (i < text.length) {
        if (text[i] === "\\" && i + 1 < text.length) {
          out += text[i]! + text[i + 1]!;
          i += 2;
          continue;
        }
        if (text[i] === "]" && text[i + 1] === "]") {
          i += 2;
          break;
        }
        out += text[i];
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length) {
        if (text[i] === "\\" && i + 1 < text.length) {
          out += text[i]! + text[i + 1]!;
          i += 2;
          continue;
        }
        if (text[i] === "*" && text[i + 1] === "/") {
          i += 2;
          break;
        }
        out += text[i];
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function parseFountain(input: string): FountainElement[] {
  const titlePage = parseFountainTitlePage(input);
  const cleaned = stripUnsupportedBlocks(titlePage.body);
  const lines = cleaned.split("\n");
  const elements: FountainElement[] = [];
  let lastIndex = -1;
  let hasContent = false;
  let pendingBlank = 0;
  const push = (kind: ScreenplayLineKind, text: string, raw = text) => {
    if (!hasContent && pendingBlank > 0) {
      for (let blank = 0; blank < pendingBlank; blank += 1) {
        elements.push({ kind: "action", text: "", spaced: false });
      }
    } else if (hasContent && pendingBlank > 1) {
      for (let blank = 1; blank < pendingBlank; blank += 1) {
        elements.push({ kind: "action", text: "", spaced: false });
      }
    }
    const tight = hasContent && pendingBlank === 0;
    const spans = parseFountainSpans(raw);
    elements.push(spansHaveMarks(spans) ? { kind, text, spans } : { kind, text });
    if (tight && lastIndex >= 0) elements[lastIndex]!.spaced = false;
    lastIndex = elements.length - 1;
    hasContent = true;
    pendingBlank = 0;
  };
  let i = 0;

  let previousBlank = true;
  let inDialogue = false;
  for (; i < lines.length; i += 1) {
    const original = lines[i]!;
    const raw = original.trim();
    if (!raw) {
      if (inDialogue && original.length > 0) {
        push("dialogue", "");
        previousBlank = false;
        continue;
      }
      pendingBlank += 1;
      previousBlank = true;
      inDialogue = false;
      continue;
    }
    if (PAGE_BREAK.test(raw)) {
      push("pageBreak", "");
      previousBlank = false;
      inDialogue = false;
      continue;
    }
    const plain = plainFountainText(raw);
    if (inDialogue) {
      if (isParentheticalLine(plain) && !raw.startsWith("\\(")) push("parenthetical", plain, raw);
      else push("dialogue", plain, raw);
      previousBlank = false;
      continue;
    }
    if (raw.startsWith("!")) {
      const body = raw.slice(1).trim();
      const trailing = original.slice(original.trimEnd().length);
      push("action", `${plainFountainText(body)}${trailing}`, `${body}${trailing}`);
      previousBlank = false;
      continue;
    }
    if (raw.startsWith(".")) {
      const body = raw.slice(1).trim();
      push("sceneHeading", plainFountainText(body), body);
      previousBlank = false;
      continue;
    }
    if (raw.startsWith("@")) {
      const body = raw.slice(1).trim();
      push("character", plainFountainText(body), body);
      inDialogue = true;
      previousBlank = false;
      continue;
    }
    if (raw.startsWith(">")) {
      if (raw.endsWith("<") && !raw.endsWith("\\<")) {
        const body = raw.slice(1, -1).trim();
        push("centered", plainFountainText(body), body);
      } else {
        const body = raw.slice(1).trim();
        push("transition", plainFountainText(body), body);
      }
      previousBlank = false;
      continue;
    }
    if (raw.startsWith("~")) {
      const body = raw.slice(1).trim();
      const trailing = original.slice(original.trimEnd().length);
      push("action", `${plainFountainText(body)}${trailing}`, `${body}${trailing}`);
      previousBlank = false;
      continue;
    }
    if (isSceneHeading(plain)) {
      push("sceneHeading", plain, raw);
      previousBlank = false;
      continue;
    }
    if (isTransition(plain)) {
      push("transition", plain, raw);
      previousBlank = false;
      continue;
    }
    if (
      previousBlank &&
      isCueLike(plain) &&
      i + 1 < lines.length &&
      lines[i + 1]!.trim() !== "" &&
      !PAGE_BREAK.test(lines[i + 1]!.trim())
    ) {
      push("character", plain, raw);
      inDialogue = true;
      previousBlank = false;
      continue;
    }
    const trailing = original.slice(original.trimEnd().length);
    push("action", `${plain}${trailing}`, `${raw}${trailing}`);
    previousBlank = false;
  }
  return elements;
}

export function looksLikeFountain(input: string): boolean {
  const normalized = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const elements = parseFountain(normalized);
  if (elements.length === 0) return false;
  let signals = 0;
  for (let i = 0; i < elements.length; i += 1) {
    const element = elements[i]!;
    if (!element.text.trim()) continue;
    if (
      element.kind === "sceneHeading" ||
      element.kind === "transition" ||
      element.kind === "centered"
    ) {
      signals += 1;
    } else if (
      element.kind === "character" &&
      (elements[i + 1]?.kind === "dialogue" || elements[i + 1]?.kind === "parenthetical")
    ) {
      signals += 1;
    }
  }
  for (const line of normalized.split("\n")) {
    const raw = line.trim();
    if (/^[!~]/.test(raw) || PAGE_BREAK.test(raw)) signals += 1;
  }
  const blocks = normalized
    .split(/\n[ \t]*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
  if (blocks.length > 1) signals += 1;
  return signals >= 2;
}

function formatSpans(spans: readonly FountainSpan[]): string {
  const merged: FountainSpan[] = [];
  for (const span of spans) addSpan(merged, span.text, span.marks ?? []);
  return merged
    .map((span) => {
      const body = escapePlain(span.text);
      const marks = span.marks ?? [];
      if (marks.length === 0) return body;
      const open = markerForMarks(marks);
      const close = [...open].reverse().join("");
      return `${open}${body}${close}`;
    })
    .join("");
}

function elementSpans(element: FountainElement, text: string): FountainSpan[] {
  if (element.spans && element.spans.map((span) => span.text).join("") === text) {
    return element.spans;
  }
  return [{ text }];
}

function formatRich(element: FountainElement, text: string): string {
  return formatSpans(elementSpans(element, text));
}

function dropLastChar(spans: readonly FountainSpan[]): FountainSpan[] {
  const out: FountainSpan[] = [];
  for (const span of spans) addSpan(out, span.text, span.marks ?? []);
  const last = out[out.length - 1];
  if (last && last.text.endsWith("<")) {
    last.text = last.text.slice(0, -1);
    if (!last.text) out.pop();
  }
  return out;
}

function formatCharacter(element: FountainElement, text: string, hasFollowing: boolean): string {
  const force = !hasFollowing || !isStandardCue(text);
  return `${force ? "@" : ""}${formatRich(element, text)}`;
}

function formatTransition(element: FountainElement, text: string): string {
  const rich = formatRich(element, text);
  if (isTransition(text)) return rich;
  if (text.endsWith("<")) return `>${formatSpans(dropLastChar(elementSpans(element, text)))}\\<`;
  return `>${rich}`;
}

function formatElement(elements: FountainElement[], index: number): string {
  const element = elements[index]!;
  const text = lineText(element.text);
  const hasFollowing = element.kind === "character" && followsCue(elements, index);
  switch (element.kind) {
    case "sceneHeading":
      if (isSceneHeading(text) && text === text.toUpperCase()) return formatRich(element, text);
      return `.${formatRich(element, text)}`;
    case "action": {
      const rich = formatRich(element, text);
      return actionNeedsForce(elements, index, text) ? `!${rich}` : rich;
    }
    case "character":
      return formatCharacter(element, text, hasFollowing);
    case "parenthetical": {
      const rich = formatRich(element, text);
      if (ensureParenthetical(text) === text) return rich;
      const missing = missingParenthetical(text);
      return `${missing?.open ? "(" : ""}${rich}${missing?.close ? ")" : ""}`;
    }
    case "dialogue": {
      if (!text) return "  ";
      const rich = formatRich(element, text);
      return text.startsWith("(") && text.endsWith(")") ? `\\${rich}` : rich;
    }
    case "transition":
      return formatTransition(element, text);
    case "centered":
      return `> ${formatRich(element, text)} <`;
    case "pageBreak":
      return "====";
  }
}

function followsCue(elements: FountainElement[], index: number): boolean {
  const next = elements[index + 1];
  return next?.kind === "parenthetical" || next?.kind === "dialogue";
}

export function formatFountainElements(elements: FountainElement[]): string {
  let output = "";
  for (let i = 0; i < elements.length; i += 1) {
    if (i > 0) output += spacedAfter(elements, i - 1) ? "\n\n" : "\n";
    output += formatElement(elements, i);
  }
  return output;
}

export const elementsToFountain = formatFountainElements;
export const fountainToElements = parseFountain;

function collectSpans(node: PmNode): FountainSpan[] {
  const spans: FountainSpan[] = [];
  const visit = (current: PmNode) => {
    if (current.type === "text") {
      const marks = sortMarks(
        (current.marks ?? [])
          .map((mark) => mark.type)
          .filter((type): type is EmphasisMark => EMPHASIS_MARKS.includes(type as EmphasisMark)),
      );
      addSpan(spans, current.text ?? "", marks);
      return;
    }
    if (current.type === "hardBreak") {
      addSpan(spans, " ", []);
      return;
    }
    if (current.type === "reference") {
      addSpan(spans, String(current.attrs?.text ?? ""), []);
      return;
    }
    for (const child of current.content ?? []) visit(child);
  };
  visit(node);
  return spans;
}

function collectText(node: PmNode): string {
  return collectSpans(node)
    .map((span) => span.text)
    .join("");
}

function blockText(node: PmNode): string {
  const direct = (node.content ?? []).some((child) =>
    ["paragraph", "heading", "screenplayLine", "blockquote", "listItem"].includes(child.type),
  );
  if (!direct) return collectText(node).trim();
  return (node.content ?? [])
    .map((child) => blockText(child))
    .filter(Boolean)
    .join(" ");
}

export function elementsFromDoc(doc: PmNode): FountainElement[] {
  const out: FountainElement[] = [];
  for (const node of doc.content ?? []) {
    if (node.type === "screenplayLine") {
      const spans = collectSpans(node);
      const text = spans.map((span) => span.text).join("");
      const spaced = node.attrs?.spaced === false ? { spaced: false } : {};
      out.push(
        spansHaveMarks(spans)
          ? { kind: cleanLineKind(node.attrs?.kind), text, spans, ...spaced }
          : { kind: cleanLineKind(node.attrs?.kind), text, ...spaced },
      );
    } else if (node.type === "figure") {
      out.push({ kind: "action", text: blockText(node) });
    } else {
      const text = blockText(node);
      if (text) out.push({ kind: "action", text });
    }
  }
  return out;
}

function lineNode(element: FountainElement): PmNode {
  const kind = cleanLineKind(element.kind);
  const spans = elementSpans(element, element.text);
  const content = spans
    .filter((span) => span.text.length > 0)
    .map((span) => ({
      type: "text" as const,
      text: span.text,
      ...(span.marks?.length ? { marks: span.marks.map((mark) => ({ type: mark })) } : {}),
    }));
  return {
    type: "screenplayLine",
    attrs: { kind, ...(element.spaced === false ? { spaced: false } : {}) },
    ...(content.length ? { content } : {}),
  };
}

export function docFromElements(elements: FountainElement[]): PmNode {
  const lines = elements.length
    ? elements.map((element) => lineNode(element))
    : [lineNode({ kind: "action", text: "" })];
  return { type: "doc", content: lines };
}

export function docToFountain(doc: PmNode): string {
  return formatFountainElements(elementsFromDoc(doc));
}

export function fountainToDoc(text: string): PmNode {
  return docFromElements(parseFountain(text));
}

export function parseFountainScenes(text: string, fallbackTitle = "Scene"): FountainScene[] {
  const elements = parseFountain(text);
  const groups: { title: string; elements: FountainElement[] }[] = [];
  let current: FountainElement[] = [];
  const pushCurrent = () => {
    if (current.length === 0) return;
    const heading = current[0]?.kind === "sceneHeading" ? current[0]!.text.trim() : "";
    const title =
      heading || (groups.length === 0 ? fallbackTitle : `${fallbackTitle} ${groups.length + 1}`);
    groups.push({ title, elements: current });
    current = [];
  };
  for (const element of elements) {
    if (element.kind === "sceneHeading" && current.length > 0) pushCurrent();
    current.push(element);
  }
  pushCurrent();
  if (groups.length === 0) groups.push({ title: fallbackTitle, elements: [] });
  return groups.map((group) => ({
    ...group,
    doc: docFromElements(group.elements),
  }));
}
