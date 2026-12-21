import type { Node as ProseNode } from "@tiptap/pm/model";

import { t } from "../lib/i18n";
import { formatNumber } from "../lib/text";
import type { PmNode } from "../lib/types";
import type { FountainSpan } from "./fountain";
import { cleanLineKind, spacedAfter, type ScreenplayLineKind, type SpacedLine } from "./model";

export const SCREENPLAY_LINES_PER_PAGE = 57;

type BlockKind = ScreenplayLineKind | "other";

export const SCREENPLAY_PRINT_WIDTHS: Record<ScreenplayLineKind, number> = {
  sceneHeading: 58,
  action: 58,
  character: 38,
  parenthetical: 26,
  dialogue: 36,
  transition: 58,
  centered: 58,
  pageBreak: 58,
};

const SCREENPLAY_CAPS = new Set<ScreenplayLineKind>(["sceneHeading", "character", "transition"]);

const ACTION_MIN_ON_PAGE = 1;
const ACTION_MIN_NEXT_PAGE = 1;
const HEADING_KEEP_NEXT = 3;

export interface RichChar {
  ch: string;
  marks: string[];
}

export interface ScreenplayLine {
  kind: ScreenplayLineKind;
  chars: RichChar[];
  gapAfter: boolean;
}

export interface ScreenplayPageLine extends ScreenplayLine {
  element: number;
}

export interface ScreenplayPage {
  lines: ScreenplayPageLine[];
}

export interface ScreenplayElement {
  kind: ScreenplayLineKind;
  text: string;
  spans?: FountainSpan[];
  spaced?: boolean;
}

export interface PagedScreenplayElement extends ScreenplayElement {
  page: number;
  newPage: boolean;
  slots: number;
  blankAfter: boolean;
  lastPage: number;
}

export interface ScreenplayPagination {
  pages: number;
  pagesOfLines: ScreenplayPage[];
  elements: PagedScreenplayElement[];
}

function sameMarkList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((mark, index) => mark === b[index]);
}

export function screenplayChars(
  spans: readonly FountainSpan[] | undefined,
  text: string,
  upper: boolean,
): RichChar[] {
  const joined = spans?.map((span) => span.text).join("");
  const source = spans && joined === text ? spans : [{ text }];
  const chars: RichChar[] = [];
  for (const span of source) {
    const marks = [...(span.marks ?? [])].sort();
    for (const ch of span.text) chars.push({ ch: upper ? ch.toUpperCase() : ch, marks });
  }
  return chars;
}

function trimSpace(chars: readonly RichChar[]): RichChar[] {
  let start = 0;
  let end = chars.length;
  while (start < end && /\s/.test(chars[start]!.ch)) start += 1;
  while (end > start && /\s/.test(chars[end - 1]!.ch)) end -= 1;
  return chars.slice(start, end);
}

export function wrapScreenplayChars(input: readonly RichChar[], width: number): RichChar[][] {
  let end = input.length;
  let trailingSpaces = 0;
  while (end > 0 && input[end - 1]!.ch === " ") {
    end -= 1;
    trailingSpaces += 1;
  }
  const chars = trimSpace(input.slice(0, end));
  if (chars.length === 0) return [[]];
  const lines: RichChar[][] = [];
  let start = 0;
  while (start < chars.length) {
    if (chars.length - start <= width) {
      const rest = chars.slice(start);
      while (rest.length && rest[rest.length - 1]!.ch === " ") rest.pop();
      if (rest.length || lines.length === 0) lines.push(rest);
      break;
    }
    let breakAt = -1;
    for (let i = Math.min(chars.length - 1, start + width); i > start; i -= 1) {
      if (chars[i]!.ch === " ") {
        breakAt = i;
        break;
      }
    }
    if (breakAt < start + 1) {
      let line = chars.slice(start, start + width);
      while (line.length && line[line.length - 1]!.ch === " ") line.pop();
      lines.push(line);
      start += width;
      while (start < chars.length && chars[start]!.ch === " ") start += 1;
      continue;
    }
    let line = chars.slice(start, breakAt);
    while (line.length && line[line.length - 1]!.ch === " ") line.pop();
    lines.push(line);
    start = breakAt + 1;
  }
  const last = lines[lines.length - 1];
  if (trailingSpaces > 0 && last && last.length + trailingSpaces > width) {
    lines.push([]);
  }
  return lines.length ? lines : [[]];
}

export function richLineHtml(line: readonly RichChar[]): string {
  let html = "";
  let i = 0;
  while (i < line.length) {
    const marks = line[i]!.marks;
    let text = "";
    let j = i;
    while (j < line.length && sameMarkList(line[j]!.marks, marks)) {
      text += line[j]!.ch;
      j += 1;
    }
    let part = escapeText(text);
    if (marks.includes("underline")) part = `<u>${part}</u>`;
    if (marks.includes("italic")) part = `<em>${part}</em>`;
    if (marks.includes("bold")) part = `<strong>${part}</strong>`;
    html += part;
    i = j;
  }
  return html;
}

function escapeText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function plainChars(text: string, upper: boolean): RichChar[] {
  const chars: RichChar[] = [];
  for (const ch of text) chars.push({ ch: upper ? ch.toUpperCase() : ch, marks: [] });
  return chars;
}

function contCue(cue: string): string {
  const trimmed = cue.trim();
  if (/\(CONT'D\)\s*$/i.test(trimmed)) return trimmed;
  return `${trimmed} (CONT'D)`;
}

interface Part {
  kind: ScreenplayLineKind;
  element: number;
  lines: RichChar[][];
}

type Unit =
  | { type: "break" }
  | {
      type: "speech";
      parts: Part[];
      lines: number;
      cueLines: number;
      cue: string;
      rest: { kind: ScreenplayLineKind; chars: RichChar[]; element: number }[];
      spaced: boolean;
    }
  | {
      type: "other";
      kind: ScreenplayLineKind;
      element: number;
      lines: RichChar[][];
      spaced: boolean;
    };

function wrapElement(element: ScreenplayElement): {
  kind: ScreenplayLineKind;
  lines: RichChar[][];
} {
  const kind = cleanLineKind(element.kind);
  const upper = SCREENPLAY_CAPS.has(kind);
  const chars = element.spans
    ? screenplayChars(element.spans, element.text, upper)
    : plainChars(element.text, upper);
  return { kind, lines: wrapScreenplayChars(chars, SCREENPLAY_PRINT_WIDTHS[kind]) };
}

function buildUnits(elements: readonly ScreenplayElement[]): Unit[] {
  const spacedLines: SpacedLine[] = elements.map((element) => ({
    kind: cleanLineKind(element.kind),
    spaced: element.spaced,
  }));
  const spaced = (index: number) => spacedAfter(spacedLines, index);
  const units: Unit[] = [];
  let i = 0;
  while (i < elements.length) {
    const element = elements[i]!;
    const kind = cleanLineKind(element.kind);
    if (kind === "pageBreak") {
      units.push({ type: "break" });
      i += 1;
      continue;
    }
    if (kind === "character") {
      const parts: Part[] = [];
      let j = i;
      while (true) {
        const current = elements[j]!;
        const currentKind = cleanLineKind(current.kind);
        const wrapped = wrapElement(current);
        parts.push({ kind: currentKind, element: j, lines: wrapped.lines });
        if (
          j + 1 < elements.length &&
          !spaced(j) &&
          (cleanLineKind(elements[j + 1]!.kind) === "parenthetical" ||
            cleanLineKind(elements[j + 1]!.kind) === "dialogue")
        ) {
          j += 1;
          continue;
        }
        break;
      }
      const cue = elements[i]!.text.replace(/\r\n?/g, "\n").replace(/\n/g, " ").trim();
      const cueWrapped = screenplayChars(elements[i]!.spans, elements[i]!.text, true);
      const cueLines = wrapScreenplayChars(cueWrapped, SCREENPLAY_PRINT_WIDTHS.character).length;
      const rest: { kind: ScreenplayLineKind; chars: RichChar[]; element: number }[] = [];
      for (const part of parts.slice(1)) {
        for (const chars of part.lines)
          rest.push({ kind: part.kind, chars, element: part.element });
      }
      units.push({
        type: "speech",
        parts,
        lines: parts.reduce((sum, part) => sum + part.lines.length, 0),
        cueLines,
        cue,
        rest,
        spaced: spaced(j),
      });
      i = j + 1;
      continue;
    }
    if (kind === "parenthetical" || kind === "dialogue") {
      const parts: Part[] = [];
      let j = i;
      while (true) {
        const current = elements[j]!;
        const wrapped = wrapElement(current);
        parts.push({ kind: cleanLineKind(current.kind), element: j, lines: wrapped.lines });
        if (
          j + 1 < elements.length &&
          !spaced(j) &&
          (cleanLineKind(elements[j + 1]!.kind) === "parenthetical" ||
            cleanLineKind(elements[j + 1]!.kind) === "dialogue")
        ) {
          j += 1;
          continue;
        }
        break;
      }
      const lines = parts.flatMap((part) => part.lines);
      units.push({
        type: "other",
        kind,
        element: i,
        lines,
        spaced: spaced(j),
      });
      i = j + 1;
      continue;
    }
    const wrapped = wrapElement(element);
    units.push({
      type: "other",
      kind: wrapped.kind,
      element: i,
      lines: wrapped.lines,
      spaced: spaced(i),
    });
    i += 1;
  }
  return units;
}

export function paginateScreenplayElements(
  elements: readonly ScreenplayElement[],
): ScreenplayPagination {
  const units = buildUnits(elements);
  const pages: ScreenplayPage[] = [];
  let current: ScreenplayPageLine[] = [];
  let used = 0;
  const firstPageOfElement = new Map<number, number>();
  const pageIndex = () => pages.length + 1;
  const startPage = () => {
    pages.push({ lines: current });
    current = [];
    used = 0;
  };
  const newPage = () => {
    if (current.length === 0) return;
    startPage();
  };
  const addLine = (
    kind: ScreenplayLineKind,
    chars: RichChar[],
    element: number,
  ): ScreenplayPageLine => {
    const line: ScreenplayPageLine = { kind, chars, gapAfter: false, element };
    current.push(line);
    used += 1;
    const page = pageIndex();
    if (!firstPageOfElement.has(element)) firstPageOfElement.set(element, page);
    return line;
  };
  const gapAfterLast = () => {
    if (used < SCREENPLAY_LINES_PER_PAGE && current.length > 0) {
      current[current.length - 1]!.gapAfter = true;
      used += 1;
    }
  };
  const addPart = (part: Part) => {
    for (const lines of part.lines) addLine(part.kind, lines, part.element);
  };
  const addSpeechLines = (
    lines: readonly { kind: ScreenplayLineKind; chars: RichChar[]; element: number }[],
  ) => {
    for (const line of lines) addLine(line.kind, line.chars, line.element);
  };
  const addWholeSpeech = (unit: Extract<Unit, { type: "speech" }>) => {
    for (const part of unit.parts) addPart(part);
    if (unit.spaced) gapAfterLast();
  };
  const addContinuation = (
    unit: Extract<Unit, { type: "speech" }>,
    remaining: typeof unit.rest,
  ) => {
    const cueChars = wrapScreenplayChars(
      plainChars(contCue(unit.cue), true),
      SCREENPLAY_PRINT_WIDTHS.character,
    );
    for (const chars of cueChars) addLine("character", chars, unit.parts[0]!.element);
    addSpeechLines(remaining);
  };

  for (let ui = 0; ui < units.length; ui += 1) {
    const unit = units[ui]!;
    if (unit.type === "break") {
      newPage();
      continue;
    }
    if (used >= SCREENPLAY_LINES_PER_PAGE && current.length > 0) newPage();

    if (unit.type === "speech") {
      const cueLines = unit.cueLines;
      const rest = unit.rest;
      const restCount = rest.length;
      if (used + unit.lines <= SCREENPLAY_LINES_PER_PAGE) {
        addWholeSpeech(unit);
        continue;
      }
      const maxKeep = SCREENPLAY_LINES_PER_PAGE - 1 - used - cueLines;
      if (maxKeep >= 1 && restCount > maxKeep) {
        {
          for (const part of unit.parts.slice(0, 1)) addPart(part);
          addSpeechLines(rest.slice(0, maxKeep));
          addLine("parenthetical", plainChars("(MORE)", false), unit.parts[0]!.element);
          newPage();
          let remaining = rest.slice(maxKeep);
          while (remaining.length > 0) {
            const cueWidth = wrapScreenplayChars(
              plainChars(contCue(unit.cue), true),
              SCREENPLAY_PRINT_WIDTHS.character,
            ).length;
            if (cueWidth + remaining.length <= SCREENPLAY_LINES_PER_PAGE) {
              addContinuation(unit, remaining);
              if (unit.spaced) gapAfterLast();
              remaining = [];
            } else {
              let take = SCREENPLAY_LINES_PER_PAGE - 1 - cueWidth;
              if (take < 1) take = 1;
              if (take >= remaining.length) take = remaining.length - 1;
              addContinuation(unit, remaining.slice(0, take));
              addLine("parenthetical", plainChars("(MORE)", false), unit.parts[0]!.element);
              newPage();
              remaining = remaining.slice(take);
            }
          }
          continue;
        }
      }
      if (current.length > 0) newPage();
      if (used + unit.lines <= SCREENPLAY_LINES_PER_PAGE) {
        addWholeSpeech(unit);
      } else {
        let maxKeep2 = SCREENPLAY_LINES_PER_PAGE - 1 - cueLines;
        if (maxKeep2 < 1) maxKeep2 = 1;
        for (const part of unit.parts.slice(0, 1)) addPart(part);
        addSpeechLines(rest.slice(0, maxKeep2));
        addLine("parenthetical", plainChars("(MORE)", false), unit.parts[0]!.element);
        newPage();
        let remaining = rest.slice(maxKeep2);
        while (remaining.length > 0) {
          const cueWidth = wrapScreenplayChars(
            plainChars(contCue(unit.cue), true),
            SCREENPLAY_PRINT_WIDTHS.character,
          ).length;
          if (cueWidth + remaining.length <= SCREENPLAY_LINES_PER_PAGE) {
            addContinuation(unit, remaining);
            if (unit.spaced) gapAfterLast();
            remaining = [];
          } else {
            let take = SCREENPLAY_LINES_PER_PAGE - 1 - cueWidth;
            if (take < 1) take = 1;
            if (take >= remaining.length) take = remaining.length - 1;
            addContinuation(unit, remaining.slice(0, take));
            addLine("parenthetical", plainChars("(MORE)", false), unit.parts[0]!.element);
            newPage();
            remaining = remaining.slice(take);
          }
        }
      }
      continue;
    }

    // Non-speech units.
    const lines = unit.lines;
    const kind = unit.kind;
    const count = lines.length;
    const next = units[ui + 1];
    if (kind === "sceneHeading" && next && next.type !== "break") {
      let needNext: number;
      if (next.type === "speech") {
        needNext = Math.min(HEADING_KEEP_NEXT, next.cueLines + 1);
      } else if (next.type === "other" && next.kind === "action") {
        needNext = next.lines.length <= ACTION_MIN_ON_PAGE ? next.lines.length : HEADING_KEEP_NEXT;
      } else {
        needNext = Math.min(HEADING_KEEP_NEXT, next.lines.length);
      }
      const needHead = count + 1 + needNext;
      if (used + needHead > SCREENPLAY_LINES_PER_PAGE) {
        newPage();
        for (const chars of lines) addLine(kind, chars, unit.element);
        if (unit.spaced) gapAfterLast();
        continue;
      }
    }
    if (used + count <= SCREENPLAY_LINES_PER_PAGE) {
      for (const chars of lines) addLine(kind, chars, unit.element);
      if (unit.spaced) gapAfterLast();
      continue;
    }
    if (kind === "action") {
      let placed = 0;
      let remaining = count;
      while (remaining > 0) {
        const available = SCREENPLAY_LINES_PER_PAGE - used;
        if (remaining <= available) {
          for (const chars of lines.slice(placed)) addLine(kind, chars, unit.element);
          placed = count;
          remaining = 0;
          if (unit.spaced) gapAfterLast();
          break;
        }
        const take = available;
        if (take >= ACTION_MIN_ON_PAGE && remaining - take >= ACTION_MIN_NEXT_PAGE) {
          for (const chars of lines.slice(placed, placed + take))
            addLine(kind, chars, unit.element);
          placed += take;
          remaining -= take;
          newPage();
        } else {
          if (current.length > 0) {
            newPage();
            continue;
          }
          let force = Math.max(1, Math.min(SCREENPLAY_LINES_PER_PAGE, remaining - 1));
          for (const chars of lines.slice(placed, placed + force))
            addLine(kind, chars, unit.element);
          placed += force;
          remaining -= force;
          newPage();
        }
      }
      continue;
    }
    if (current.length > 0) {
      newPage();
      for (const chars of lines) addLine(kind, chars, unit.element);
      if (unit.spaced) gapAfterLast();
      continue;
    }
    let placed = 0;
    let remaining = count;
    while (remaining > 0) {
      const take = Math.min(SCREENPLAY_LINES_PER_PAGE - used, remaining);
      for (const chars of lines.slice(placed, placed + take)) addLine(kind, chars, unit.element);
      placed += take;
      remaining -= take;
      if (remaining > 0) newPage();
    }
    if (unit.spaced) gapAfterLast();
  }
  if (current.length > 0 || pages.length === 0) startPage();
  const pageCount = pages.length;

  const lastPageOfElement = new Map<number, number>();
  pages.forEach((page, pageNumber) => {
    for (const line of page.lines) lastPageOfElement.set(line.element, pageNumber + 1);
  });
  const paged: PagedScreenplayElement[] = [];
  for (let index = 0; index < elements.length; index += 1) {
    const element = elements[index]!;
    const kind = cleanLineKind(element.kind);
    if (kind === "pageBreak") {
      const page = firstPageOfElement.get(index + 1) ?? pageCount;
      paged.push({
        ...element,
        kind,
        text: "",
        page,
        newPage: true,
        slots: 0,
        blankAfter: false,
        lastPage: page,
      });
      continue;
    }
    const page = firstPageOfElement.get(index) ?? 1;
    const wrapped = element.spans
      ? screenplayChars(element.spans, element.text, SCREENPLAY_CAPS.has(kind))
      : plainChars(element.text, SCREENPLAY_CAPS.has(kind));
    const wrappedCount = wrapScreenplayChars(wrapped, SCREENPLAY_PRINT_WIDTHS[kind]).length;
    const pageLines = pages[page - 1]?.lines ?? [];
    const ownLines = pageLines.filter((line) => line.element === index);
    const previous = paged.length > 0 ? paged[paged.length - 1] : null;
    const blankAfter = ownLines.length > 0 && ownLines[ownLines.length - 1]!.gapAfter;
    const newPage = !previous || previous.page !== page;
    paged.push({
      ...element,
      kind,
      page,
      newPage,
      slots: wrappedCount + (blankAfter ? 1 : 0),
      blankAfter,
      lastPage: lastPageOfElement.get(index) ?? page,
    });
  }
  return {
    pages: pageCount,
    pagesOfLines: pages,
    elements: paged,
  };
}

export function estimateScreenplayPages(doc: ProseNode): ScreenplayPageEstimate {
  const elements: ScreenplayElement[] = [];
  const offsets: number[] = [];
  doc.forEach((node, offset) => {
    const kind = blockKind(node);
    if (kind === "pageBreak") {
      elements.push({ kind, text: "" });
      offsets.push(offset);
      return;
    }
    const text = blockText(node);
    const spaced =
      node.type.name === "screenplayLine" && node.attrs.spaced === false ? false : undefined;
    elements.push({
      kind: kind === "other" ? "action" : kind,
      text,
      ...(spaced === undefined ? {} : { spaced }),
    });
    offsets.push(offset);
  });
  const pagination = paginateScreenplayElements(elements);
  const breaks: PageBreak[] = [];
  let lastPage = 1;
  for (let i = 0; i < elements.length; i += 1) {
    const item = pagination.elements[i];
    if (!item) continue;
    if (item.lastPage > lastPage) {
      breaks.push({
        from: offsets[i]!,
        to: offsets[i]! + doc.child(i).nodeSize,
        page: item.lastPage,
      });
      lastPage = item.lastPage;
    }
  }
  return { pages: pagination.pages, breaks };
}

function blockKind(node: ProseNode): BlockKind {
  return node.type.name === "screenplayLine" ? cleanLineKind(node.attrs.kind) : "other";
}

function blockText(node: ProseNode): string {
  return node.textContent.replace(/\r\n?/g, "\n").replace(/\n/g, " ").trim();
}

export interface PageBreak {
  from: number;
  to: number;
  page: number;
}

export interface ScreenplayPageEstimate {
  pages: number;
  breaks: PageBreak[];
}

function jsonInlineText(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const value = node as { type?: string; text?: string; content?: unknown[] };
  if (value.type === "text") return value.text ?? "";
  return Array.isArray(value.content) ? value.content.map(jsonInlineText).join("") : "";
}

export function screenplayElementsFromContent(content: PmNode): ScreenplayElement[] {
  const blocks = (content as { content?: unknown }).content;
  if (!Array.isArray(blocks)) return [];
  const elements: ScreenplayElement[] = [];
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const node = block as {
      type?: string;
      attrs?: { kind?: unknown; spaced?: unknown };
      content?: unknown[];
    };
    const screenplayLine = node.type === "screenplayLine";
    const kind = screenplayLine ? cleanLineKind(node.attrs?.kind) : ("action" as const);
    const text = jsonInlineText(node);
    const spaced = screenplayLine && node.attrs?.spaced === false ? { spaced: false } : {};
    if (kind === "pageBreak") elements.push({ kind, text: "", ...spaced });
    else if (text.trim() || screenplayLine) elements.push({ kind, text, ...spaced });
  }
  return elements;
}

export function estimateScreenplayContentPages(content: PmNode): number {
  return paginateScreenplayElements(screenplayElementsFromContent(content)).pages;
}

export function pagesText(pages: number): string {
  const count = Math.max(1, pages);
  return count === 1
    ? t("About {count} page", { count: formatNumber(count) })
    : t("About {count} pages", { count: formatNumber(count) });
}
