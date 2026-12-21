/**
 * Screenplay typing behavior on top of the shared editor schema.
 */

import { Extension, type Editor } from "@tiptap/core";
import { Fragment, type Node as ProseNode, type NodeType, type Schema } from "@tiptap/pm/model";
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import { ReplaceStep } from "@tiptap/pm/transform";
import {
  AllSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { DecorationSet, type EditorView } from "@tiptap/pm/view";

import { foldName } from "../editor/linkSuggest";
import { CharacterCuePopup } from "./characterCue";
import { looksLikeFountain, parseFountain, type FountainElement } from "./fountain";
import { screenplayPageDecorations } from "./pageBreaks";
import { SceneHeadingPopup } from "./sceneHeadingCue";
import { isTabKey } from "./suggestionPopup";
import {
  DEFAULT_SCREENPLAY_KEYS,
  cleanAutoParens,
  cleanKind,
  cleanLineKind,
  ensureParenthetical,
  enterKind,
  isTransitionPhrase,
  keepsUppercase,
  missingParenthetical,
  nextTabKind,
  sceneHeadingPrefix,
  uppercaseText,
  type AutoParens,
  type ScreenplayKeysInput,
  type ScreenplayKind,
  type ScreenplayLineKind,
} from "./model";

export const SCREENPLAY_PRIORITY = 900;
export const NORMALIZE_META = "screenplayNormalize";
const PASTE_META = "screenplayPaste";
const CONVERT_META = "screenplayConvert";
const CARET_META = "screenplayCaret";

const screenplayKey = new PluginKey("screenplay");
const screenplayPagesKey = new PluginKey<DecorationSet>("screenplayPages");
const autoContdByEditor = new WeakMap<Editor, () => boolean>();

function screenplayType(schema: Schema): NodeType | null {
  return schema.nodes.screenplayLine ?? null;
}

function isLineNode(node: ProseNode): boolean {
  return (
    node.type.name === "screenplayLine" ||
    node.type.name === "paragraph" ||
    node.type.name === "heading"
  );
}

function nodeKind(node: ProseNode): ScreenplayLineKind {
  return node.type.name === "screenplayLine" ? cleanLineKind(node.attrs.kind) : "action";
}

function lineKindAt(view: EditorView, pos: number): ScreenplayLineKind | null {
  const node = view.state.doc.resolve(pos).parent;
  return node.type.name === "screenplayLine" ? cleanLineKind(node.attrs.kind) : null;
}

function contentText(node: ProseNode): string {
  return node.textBetween(0, node.content.size, "\n", "\uFFFC");
}

function upperInline(content: Fragment): Fragment {
  const parts: ProseNode[] = [];
  content.forEach((child) => {
    if (child.isText) {
      parts.push(child.type.schema.text(uppercaseText(child.text ?? ""), child.marks));
    } else {
      parts.push(child);
    }
  });
  return Fragment.fromArray(parts);
}

const CONT_SUFFIX = / ?\(\s*(?:CONT(?:'|’)?D\.?|CONTINUED\.?)\s*\)/i;

function fragmentText(content: Fragment): string {
  return content.textBetween(0, content.size, "\n", "\uFFFC");
}

interface CueShape {
  name: string;
  names: string[];
  baseEnd: number;
  extStart: number;
  hasContd: boolean;
}

function cueShape(node: ProseNode): CueShape {
  const text = contentText(node);
  const paren = text.indexOf("(");
  const extStart = paren >= 0 ? paren : text.length;
  const raw = text.slice(0, extStart);
  const name = raw.trim();
  let baseEnd = raw.length;
  while (baseEnd > 0 && /\s/.test(raw[baseEnd - 1]!)) baseEnd -= 1;
  const names = new Set<string>();
  if (name) names.add(foldName(name));
  node.forEach((child) => {
    if (!child.isText) return;
    for (const mark of child.marks) {
      if (mark.type.name !== "wikiLink") continue;
      const target = String(mark.attrs.target ?? "").trim();
      if (target) names.add(foldName(target));
    }
  });
  return { name, names: [...names], baseEnd, extStart, hasContd: CONT_SUFFIX.test(text) };
}

function sameCharacter(a: CueShape, b: CueShape): boolean {
  return a.names.some((name) => b.names.includes(name));
}

function contSuffixRange(node: ProseNode): { baseEnd: number; suffixEnd: number } | null {
  const text = contentText(node);
  const match = CONT_SUFFIX.exec(text);
  if (!match) return null;
  return { baseEnd: match.index, suffixEnd: match.index + match[0].length };
}

function stripContSuffix(
  content: Fragment,
): { content: Fragment; from: number; length: number } | null {
  const match = CONT_SUFFIX.exec(fragmentText(content));
  if (!match) return null;
  const from = match.index;
  const length = match[0].length;
  return {
    content: content.cut(0, from).append(content.cut(from + length)),
    from,
    length,
  };
}

function clearAutoContinuation(
  type: NodeType,
  node: ProseNode,
  index: number,
  oldStart: number,
): LineChange {
  const stripped = stripContSuffix(node.content);
  const content = stripped?.content ?? node.content;
  const newNode = type.create({ ...node.attrs, autoContd: false }, content, node.marks);
  const mapOffset = (offset: number) => {
    const clamped = Math.max(0, Math.min(offset, node.content.size));
    if (!stripped) return Math.max(0, Math.min(clamped, newNode.content.size));
    const end = stripped.from + stripped.length;
    const mapped =
      clamped <= stripped.from
        ? clamped
        : clamped >= end
          ? clamped - stripped.length
          : stripped.from;
    return Math.max(0, Math.min(mapped, newNode.content.size));
  };
  return { index, oldStart, oldNode: node, newNode, mapOffset };
}

function upperPrefix(content: Fragment, length: number): Fragment {
  let remaining = length;
  const parts: ProseNode[] = [];
  content.forEach((child) => {
    if (!child.isText || remaining <= 0) {
      parts.push(child);
      return;
    }
    const text = child.text ?? "";
    const take = Math.min(remaining, text.length);
    const next = uppercaseText(text.slice(0, take)) + text.slice(take);
    remaining -= take;
    parts.push(child.type.schema.text(next, child.marks));
  });
  return Fragment.fromArray(parts);
}

interface WrappedContent {
  content: Fragment;
  mapOffset: (offset: number) => number;
  addedOpen: boolean;
  addedClose: boolean;
}

function emptyParenthetical(schema: Schema): WrappedContent {
  return {
    content: Fragment.from(schema.text("()")),
    mapOffset: () => 1,
    addedOpen: true,
    addedClose: true,
  };
}

function autoParensSides(value: unknown): { open: boolean; close: boolean } {
  const clean = cleanAutoParens(value);
  return {
    open: clean === "open" || clean === "both",
    close: clean === "close" || clean === "both",
  };
}

function autoParensValue(open: boolean, close: boolean): AutoParens {
  if (open && close) return "both";
  if (open) return "open";
  if (close) return "close";
  return "";
}

function mergeAutoParens(existing: unknown, addedOpen: boolean, addedClose: boolean): AutoParens {
  const sides = autoParensSides(existing);
  return autoParensValue(sides.open || addedOpen, sides.close || addedClose);
}

function wrapParentheticalContent(content: Fragment): WrappedContent | null {
  const text = content.textBetween(0, content.size, "\n", "\uFFFC");
  const missing = missingParenthetical(text);
  if (!missing) return null;
  const first = content.firstChild;
  if (!first) return null;
  const schema = first.type.schema;
  const parts: ProseNode[] = [];
  if (missing.open) parts.push(schema.text("("));
  content.forEach((child) => parts.push(child));
  if (missing.close) parts.push(schema.text(")"));
  const shift = missing.open ? 1 : 0;
  return {
    content: Fragment.fromArray(parts),
    mapOffset: (offset) => shift + Math.max(0, Math.min(offset, content.size)),
    addedOpen: missing.open,
    addedClose: missing.close,
  };
}

interface StrippedContent {
  content: Fragment;
  mapOffset: (offset: number) => number;
}

function stripAutoParens(content: Fragment, value: unknown): StrippedContent | null {
  const sides = autoParensSides(value);
  if (!sides.open && !sides.close) return null;
  const text = fragmentText(content);
  let from = 0;
  let to = content.size;
  let removedOpen = false;
  let removedClose = false;
  if (sides.open && text.startsWith("(")) {
    from = 1;
    removedOpen = true;
  }
  if (sides.close && text.length > from && text.endsWith(")")) {
    to -= 1;
    removedClose = true;
  }
  if (!removedOpen && !removedClose) return null;
  const next = content.cut(from, to);
  return {
    content: next,
    mapOffset: (offset) => {
      const clamped = Math.max(0, Math.min(offset, content.size));
      const mapped = removedOpen ? clamped - 1 : clamped;
      return Math.max(0, Math.min(mapped, next.size));
    },
  };
}

function lineNode(
  type: NodeType,
  node: ProseNode,
  target: ScreenplayKind,
  content: Fragment,
  autoParens?: AutoParens,
): ProseNode {
  const attrs: Record<string, unknown> =
    node.type.name === "screenplayLine" ? { ...node.attrs, kind: target } : { kind: target };
  if (autoParens !== undefined) attrs.autoParens = autoParens;
  return type.create(attrs, content, node.marks);
}

interface LineChange {
  index: number;
  oldStart: number;
  oldNode: ProseNode;
  newNode: ProseNode;
  mapOffset: (offset: number) => number;
}

function convertLineNode(
  type: NodeType,
  node: ProseNode,
  index: number,
  oldStart: number,
  target: ScreenplayKind,
  autoContd: boolean,
): LineChange | null {
  if (!isLineNode(node)) return null;
  if (node.type.name === "screenplayLine" && cleanKind(node.attrs.kind) === target) return null;
  const upper = keepsUppercase(target);
  const oldText = contentText(node);
  let content = upper ? upperInline(node.content) : node.content;
  let wrap: WrappedContent | null = null;
  if (target === "parenthetical") {
    wrap = content.size === 0 ? emptyParenthetical(type.schema) : wrapParentheticalContent(content);
    if (wrap) content = wrap.content;
  }
  const leavingParenthetical = nodeKind(node) === "parenthetical" && target !== "parenthetical";
  let strippedParens: StrippedContent | null = null;
  if (leavingParenthetical) {
    strippedParens = stripAutoParens(content, node.attrs.autoParens);
    if (strippedParens) content = strippedParens.content;
  }
  const leavingCue =
    node.type.name === "screenplayLine" &&
    cleanKind(node.attrs.kind) === "character" &&
    target !== "character";
  if (leavingCue && node.attrs.autoContd && autoContd) {
    const stripped = stripContSuffix(content);
    if (stripped) content = stripped.content;
  }
  const autoParens =
    target === "parenthetical"
      ? wrap && nodeKind(node) !== "parenthetical"
        ? autoParensValue(wrap.addedOpen, wrap.addedClose)
        : mergeAutoParens(
            node.attrs.autoParens,
            Boolean(wrap?.addedOpen),
            Boolean(wrap?.addedClose),
          )
      : leavingParenthetical
        ? ""
        : undefined;
  const attrs: Record<string, unknown> = leavingCue
    ? { ...node.attrs, kind: target, autoContd: false }
    : node.type.name === "screenplayLine"
      ? { ...node.attrs, kind: target }
      : { kind: target };
  if (autoParens !== undefined) attrs.autoParens = autoParens;
  const newNode = type.create(attrs, content, node.marks);
  const mapOffset = (offset: number) => {
    const clamped = Math.max(0, Math.min(offset, node.content.size));
    let mapped = upper ? uppercaseText(oldText.slice(0, clamped)).length : clamped;
    if (wrap) mapped = wrap.mapOffset(mapped);
    if (strippedParens) mapped = strippedParens.mapOffset(mapped);
    return Math.max(0, Math.min(mapped, newNode.content.size));
  };
  return { index, oldStart, oldNode: node, newNode, mapOffset };
}

const DASH_SPACING = /[ \t]*[-–—][ \t]*/g;

function normalizeDashSpacing(
  text: string,
): { text: string; mapOffset: (offset: number) => number } | null {
  const segments: {
    start: number;
    end: number;
    dashIndex: number;
    newStart: number;
    newEnd: number;
  }[] = [];
  let out = "";
  let last = 0;
  let shift = 0;
  for (const match of text.matchAll(DASH_SPACING)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (!/\S/.test(text.slice(0, start)) || !/\S/.test(text.slice(end))) continue;
    const dashIndex = start + match[0].search(/[-–—]/);
    const newStart = start + shift;
    out += `${text.slice(last, start)} ${text[dashIndex]} `;
    const newEnd = newStart + 3;
    segments.push({ start, end, dashIndex, newStart, newEnd });
    shift += 3 - (end - start);
    last = end;
  }
  if (segments.length === 0) return null;
  out += text.slice(last);
  if (out === text) return null;
  const mapOffset = (offset: number): number => {
    let delta = 0;
    for (const segment of segments) {
      if (offset <= segment.start) return offset + delta;
      if (offset <= segment.dashIndex) return segment.newStart + 1;
      if (offset <= segment.end) return segment.newEnd;
      delta += 3 - (segment.end - segment.start);
    }
    return offset + delta;
  };
  return { text: out, mapOffset };
}

function dashSpacingChange(
  type: NodeType,
  node: ProseNode,
  index: number,
  oldStart: number,
): LineChange | null {
  if (node.type.name !== "screenplayLine" || nodeKind(node) !== "sceneHeading") return null;
  const oldText = contentText(node);
  const normalized = normalizeDashSpacing(oldText);
  if (!normalized) return null;
  const content = Fragment.from(node.type.schema.text(normalized.text));
  const newNode = lineNode(type, node, "sceneHeading", content);
  return {
    index,
    oldStart,
    oldNode: node,
    newNode,
    mapOffset: (offset) => {
      const clamped = Math.max(0, Math.min(offset, oldText.length));
      return Math.max(0, Math.min(normalized.mapOffset(clamped), newNode.content.size));
    },
  };
}

function uppercaseLineChange(
  type: NodeType,
  node: ProseNode,
  index: number,
  oldStart: number,
  target: ScreenplayKind,
): LineChange {
  const oldText = contentText(node);
  const newNode = lineNode(type, node, target, upperInline(node.content));
  const mapOffset = (offset: number) => {
    const clamped = Math.max(0, Math.min(offset, node.content.size));
    const mapped = uppercaseText(oldText.slice(0, clamped)).length;
    return Math.max(0, Math.min(mapped, newNode.content.size));
  };
  return { index, oldStart, oldNode: node, newNode, mapOffset };
}

/**
 * Repairs a stray paragraph or heading into an Action line, or turns an Action line that
 * starts with a scene heading prefix into a Scene heading with only the prefix upper-cased,
 * or one that is a transition phrase into an all-caps Transition.
 */
function fixupLineChange(
  type: NodeType,
  node: ProseNode,
  index: number,
  oldStart: number,
): LineChange | null {
  if (!isLineNode(node)) return null;
  if (nodeKind(node) === "parenthetical") {
    const wrapped = wrapParentheticalContent(node.content);
    if (!wrapped) return null;
    const newNode = lineNode(
      type,
      node,
      "parenthetical",
      wrapped.content,
      mergeAutoParens(node.attrs.autoParens, wrapped.addedOpen, wrapped.addedClose),
    );
    return { index, oldStart, oldNode: node, newNode, mapOffset: wrapped.mapOffset };
  }
  if (nodeKind(node) !== "action") return null;
  const oldText = contentText(node);
  const prefix = sceneHeadingPrefix(oldText);
  if (prefix) {
    const content = upperPrefix(node.content, prefix.length);
    const newNode = lineNode(type, node, "sceneHeading", content);
    const upperLength = uppercaseText(prefix).length;
    const mapOffset = (offset: number) => {
      const clamped = Math.max(0, Math.min(offset, node.content.size));
      const mapped =
        clamped <= prefix.length
          ? uppercaseText(oldText.slice(0, clamped)).length
          : upperLength + (clamped - prefix.length);
      return Math.max(0, Math.min(mapped, newNode.content.size));
    };
    return { index, oldStart, oldNode: node, newNode, mapOffset };
  }
  if (isTransitionPhrase(oldText)) {
    return uppercaseLineChange(type, node, index, oldStart, "transition");
  }
  if (node.type.name === "screenplayLine") return null;
  const newNode = lineNode(type, node, "action", node.content);
  return {
    index,
    oldStart,
    oldNode: node,
    newNode,
    mapOffset: (offset) => Math.max(0, Math.min(offset, newNode.content.size)),
  };
}

function applyLineChanges(state: EditorState, changes: LineChange[]): Transaction | null {
  if (changes.length === 0) return null;
  const oldChildren: ProseNode[] = [];
  state.doc.forEach((node) => oldChildren.push(node));
  const byIndex = new Map(changes.map((change) => [change.index, change]));
  const newChildren = oldChildren.map((node, index) => byIndex.get(index)?.newNode ?? node);

  const mapPosition = (position: number): number => {
    let oldStart = 0;
    let newStart = 0;
    for (let index = 0; index < oldChildren.length; index += 1) {
      const oldNode = oldChildren[index]!;
      const newNode = newChildren[index]!;
      const oldEnd = oldStart + oldNode.nodeSize;
      if (position < oldEnd) {
        if (position <= oldStart) return newStart;
        const local = position - oldStart;
        if (local <= oldNode.nodeSize - 1) {
          const offset = local - 1;
          const change = byIndex.get(index);
          const mapped = change ? change.mapOffset(offset) : offset;
          return newStart + 1 + Math.max(0, Math.min(mapped, newNode.content.size));
        }
        return newStart + newNode.nodeSize;
      }
      oldStart = oldEnd;
      newStart += newNode.nodeSize;
    }
    return newStart;
  };

  const anchor = mapPosition(state.selection.anchor);
  const head = mapPosition(state.selection.head);
  const tr = state.tr;
  for (let index = changes.length - 1; index >= 0; index -= 1) {
    const change = changes[index]!;
    tr.replaceWith(change.oldStart, change.oldStart + change.oldNode.nodeSize, change.newNode);
  }
  if (state.selection instanceof AllSelection) {
    tr.setSelection(new AllSelection(tr.doc));
  } else {
    const $anchor = tr.doc.resolve(anchor);
    const $head = tr.doc.resolve(head);
    if ($anchor.parent.inlineContent && $head.parent.inlineContent) {
      tr.setSelection(TextSelection.create(tr.doc, anchor, head));
    } else {
      tr.setSelection(Selection.near($head));
    }
  }
  return tr;
}

function currentLine(tr: Transaction, schema: Schema) {
  const { $from } = tr.selection;
  const node = $from.parent;
  const type = screenplayType(schema);
  if (!type) return null;
  if (!isLineNode(node)) return null;
  return {
    node,
    pos: $from.before(),
    offset: $from.parentOffset,
    kind: nodeKind(node),
    type,
  };
}

function convertLine(view: EditorView, target: ScreenplayKind, autoContd: boolean): boolean {
  const { state } = view;
  const tr = state.tr;
  if (!state.selection.empty) tr.deleteSelection();
  const line = currentLine(tr, state.schema);
  if (!line) return false;
  const upper = keepsUppercase(target);
  const oldText = contentText(line.node);
  let content = upper ? upperInline(line.node.content) : line.node.content;
  let wrap: WrappedContent | null = null;
  if (target === "parenthetical") {
    wrap =
      content.size === 0 ? emptyParenthetical(line.type.schema) : wrapParentheticalContent(content);
    if (wrap) content = wrap.content;
  }
  const leavingParenthetical = line.kind === "parenthetical" && target !== "parenthetical";
  let strippedParens: StrippedContent | null = null;
  if (leavingParenthetical) {
    strippedParens = stripAutoParens(content, line.node.attrs.autoParens);
    if (strippedParens) content = strippedParens.content;
  }
  const leavingCue = line.kind === "character" && target !== "character";
  if (leavingCue && line.node.attrs.autoContd && autoContd) {
    const stripped = stripContSuffix(content);
    if (stripped) content = stripped.content;
  }
  const autoParens =
    target === "parenthetical"
      ? wrap && line.kind !== "parenthetical"
        ? autoParensValue(wrap.addedOpen, wrap.addedClose)
        : mergeAutoParens(
            line.node.attrs.autoParens,
            Boolean(wrap?.addedOpen),
            Boolean(wrap?.addedClose),
          )
      : leavingParenthetical
        ? ""
        : undefined;
  const attrs: Record<string, unknown> = {
    ...line.node.attrs,
    kind: target,
    ...(leavingCue ? { autoContd: false } : {}),
    ...(autoParens !== undefined ? { autoParens } : {}),
  };
  const next = line.type.create(attrs, content, line.node.marks);
  tr.replaceWith(line.pos, line.pos + line.node.nodeSize, next);
  const offset = Math.max(0, Math.min(line.offset, line.node.content.size));
  let mapped = upper ? uppercaseText(oldText.slice(0, offset)).length : offset;
  if (wrap) mapped = wrap.mapOffset(mapped);
  if (strippedParens) mapped = strippedParens.mapOffset(mapped);
  const caret = line.pos + 1 + Math.max(0, Math.min(mapped, next.content.size));
  tr.setSelection(TextSelection.create(tr.doc, caret));
  view.dispatch(closeHistory(tr.setMeta(CONVERT_META, true)).scrollIntoView());
  return true;
}

function splitLine(
  view: EditorView,
  keys: ScreenplayKeysInput | undefined,
  autoContd: boolean,
): boolean {
  const { state } = view;
  const base = state.tr;
  if (!state.selection.empty) base.deleteSelection();
  const { $from } = base.selection;
  const node = $from.parent;
  const type = screenplayType(state.schema);
  if (!type || node.type.name !== "screenplayLine") return false;
  const pos = $from.before();
  let offset = $from.parentOffset;
  const kind = cleanLineKind(node.attrs.kind);
  const target = enterKind(kind, keys);
  let content = node.content;
  if (kind === "character" && node.attrs.autoContd && autoContd) {
    const range = contSuffixRange(node);
    if (range) {
      content = content.cut(0, range.baseEnd).append(content.cut(range.suffixEnd));
      if (offset > range.baseEnd) offset = range.baseEnd;
    }
  }
  let before = content.cut(0, offset);
  let cut = content.cut(offset);
  if (
    kind === "parenthetical" &&
    cut.size === 1 &&
    cut.firstChild?.isText &&
    cut.firstChild.text === ")"
  ) {
    before = content;
    cut = Fragment.empty;
  }
  if (kind === "parenthetical") {
    const wrapped = wrapParentheticalContent(before);
    if (wrapped) before = wrapped.content;
  }
  let after = keepsUppercase(target) ? upperInline(cut) : cut;
  let rightWrap: WrappedContent | null = null;
  if (target === "parenthetical") {
    rightWrap =
      after.size === 0 ? emptyParenthetical(type.schema) : wrapParentheticalContent(after);
    if (rightWrap) after = rightWrap.content;
  }
  const left = node.type.create(
    kind === "character" && node.attrs.autoContd && autoContd
      ? { ...node.attrs, autoContd: false }
      : node.attrs,
    before,
    node.marks,
  );
  const right = type.create(
    {
      ...node.attrs,
      kind: target,
      autoContd: false,
      autoParens:
        target === "parenthetical" && rightWrap
          ? autoParensValue(rightWrap.addedOpen, rightWrap.addedClose)
          : "",
    },
    after,
    node.marks,
  );
  base.replaceWith(pos, pos + node.nodeSize, [left, right]);
  const rightOffset = rightWrap ? rightWrap.mapOffset(0) : 0;
  base.setSelection(TextSelection.create(base.doc, pos + left.nodeSize + 1 + rightOffset));
  view.dispatch(closeHistory(base).scrollIntoView());
  return true;
}

function parenthetical(view: EditorView, from: number): boolean {
  const { state } = view;
  const { $from } = state.selection;
  const node = $from.parent;
  const type = screenplayType(state.schema);
  if (
    !type ||
    node.type.name !== "screenplayLine" ||
    cleanKind(node.attrs.kind) === "parenthetical" ||
    from !== $from.start() ||
    !state.selection.empty
  ) {
    return false;
  }
  const parts: ProseNode[] = [state.schema.text("(")];
  node.content.forEach((child) => parts.push(child));
  parts.push(state.schema.text(")"));
  const next = type.create(
    { ...node.attrs, kind: "parenthetical", autoParens: "both" },
    Fragment.fromArray(parts),
    node.marks,
  );
  const pos = $from.before();
  const tr = state.tr.replaceWith(pos, pos + node.nodeSize, next);
  tr.setSelection(TextSelection.create(tr.doc, pos + 2));
  view.dispatch(closeHistory(tr).scrollIntoView());
  return true;
}

function parentheticalTyped(view: EditorView, from: number, to: number, text: string): boolean {
  const { state } = view;
  const { $from } = state.selection;
  const node = $from.parent;
  if (node.type.name !== "screenplayLine" || cleanKind(node.attrs.kind) !== "parenthetical") {
    return false;
  }
  const start = $from.start();
  if (from < start || to > start + node.content.size) return false;
  const oldText = contentText(node);
  if (oldText.length === 0) {
    const missing = missingParenthetical(text);
    const canonical = ensureParenthetical(text);
    const shift = missing?.open ? 1 : 0;
    const caret = start + shift + text.length;
    const tr = state.tr.insertText(canonical, start, start);
    tr.setSelection(TextSelection.create(tr.doc, caret));
    view.dispatch(tr);
    return true;
  }
  if (!oldText.startsWith("(") || !oldText.endsWith(")")) return false;
  const min = 1;
  const max = oldText.length - 1;
  if (from === to) {
    const a = Math.max(min, Math.min(from - start, max));
    if (text === ")" && a === max) return true;
    if (text === "(" && a === min) return true;
    const insertAt = state.tr.insertText(text, start + a, start + a);
    insertAt.setSelection(TextSelection.create(insertAt.doc, start + a + text.length));
    view.dispatch(insertAt);
    return true;
  }
  const insertAt = state.tr.insertText(text, from, to);
  insertAt.setSelection(TextSelection.create(insertAt.doc, from + text.length));
  view.dispatch(insertAt);
  return true;
}

function parentheticalEditKey(view: EditorView, event: KeyboardEvent): boolean {
  const key = event.key;
  if (key !== "Backspace" && key !== "Delete") return false;
  const { state } = view;
  if (!state.selection.empty) return false;
  const { $from } = state.selection;
  const node = $from.parent;
  if (node.type.name !== "screenplayLine" || cleanKind(node.attrs.kind) !== "parenthetical") {
    return false;
  }
  const text = contentText(node);
  if (!text) return false;
  const start = $from.start();
  const offset = $from.parentOffset;
  if (/^[()]+$/.test(text)) {
    if (key === "Backspace" && offset === 0) return false;
    if (key === "Delete" && offset >= text.length) return false;
    const tr = state.tr.delete(start, start + node.content.size);
    tr.setSelection(TextSelection.create(tr.doc, start));
    view.dispatch(tr);
    return true;
  }
  const len = text.length;
  if (len < 3 || !text.startsWith("(") || !text.endsWith(")")) return false;
  if (key === "Backspace") {
    if (offset === len) {
      const tr = state.tr.delete(start + len - 2, start + len - 1);
      tr.setSelection(TextSelection.create(tr.doc, start + len - 2));
      view.dispatch(tr);
      return true;
    }
    return false;
  }
  if (offset === 0) {
    const tr = state.tr.delete(start + 1, start + 2);
    tr.setSelection(TextSelection.create(tr.doc, start + 1));
    view.dispatch(tr);
    return true;
  }
  return false;
}

function moveCaret(view: EditorView, pos: number): boolean {
  const tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, pos));
  tr.setMeta(CARET_META, true);
  view.dispatch(tr.scrollIntoView());
  return true;
}

function caretUnitKey(view: EditorView, event: KeyboardEvent, autoContd: boolean): boolean {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return false;
  if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false;
  const { state } = view;
  if (!state.selection.empty) return false;
  const { $from } = state.selection;
  const node = $from.parent;
  if (node.type.name !== "screenplayLine") return false;
  const kind = cleanKind(node.attrs.kind);
  const offset = $from.parentOffset;
  const start = $from.start();
  if (kind === "parenthetical") {
    const text = contentText(node);
    if (text.length < 2 || !text.startsWith("(") || !text.endsWith(")")) return false;
    if (event.key === "ArrowLeft" && offset === 1) return moveCaret(view, start);
    if (event.key === "ArrowRight" && offset === text.length - 1) {
      return moveCaret(view, start + text.length);
    }
    return false;
  }
  if (kind === "character" && node.attrs.autoContd && autoContd) {
    const range = contSuffixRange(node);
    if (!range) return false;
    if (event.key === "ArrowRight" && offset === range.baseEnd) {
      return moveCaret(view, start + range.suffixEnd);
    }
    if (event.key === "ArrowLeft" && offset === range.suffixEnd) {
      return moveCaret(view, start + range.baseEnd);
    }
  }
  return false;
}

function autoCueEditKey(view: EditorView, event: KeyboardEvent, autoContd: boolean): boolean {
  if (event.key !== "Backspace" && event.key !== "Delete") return false;
  const { state } = view;
  if (!state.selection.empty) return false;
  const { $from } = state.selection;
  const node = $from.parent;
  if (
    node.type.name !== "screenplayLine" ||
    cleanKind(node.attrs.kind) !== "character" ||
    !node.attrs.autoContd ||
    !autoContd
  ) {
    return false;
  }
  const range = contSuffixRange(node);
  if (!range) return false;
  const offset = $from.parentOffset;
  if (event.key === "Backspace" && offset === range.suffixEnd) return true;
  if (event.key === "Delete" && offset === range.baseEnd) return true;
  return false;
}

function clampOffset(node: ProseNode, offset: number, autoContd: boolean): number {
  if (node.type.name !== "screenplayLine") return offset;
  const kind = cleanKind(node.attrs.kind);
  if (kind === "parenthetical") {
    const text = contentText(node);
    if (text.length >= 2 && text.startsWith("(") && text.endsWith(")")) {
      return Math.max(1, Math.min(offset, text.length - 1));
    }
    return offset;
  }
  if (kind === "character" && node.attrs.autoContd && autoContd) {
    const range = contSuffixRange(node);
    if (range && offset > range.baseEnd && offset < range.suffixEnd) {
      return range.baseEnd;
    }
  }
  return offset;
}

function clampCaretSelection(tr: Transaction, autoContd: boolean): boolean {
  const selection = tr.selection;
  if (!(selection instanceof TextSelection) || !selection.empty) return false;
  const $from = selection.$from;
  const next = clampOffset($from.parent, $from.parentOffset, autoContd);
  if (next === $from.parentOffset) return false;
  tr.setSelection(TextSelection.create(tr.doc, $from.start() + next));
  return true;
}

function characterOpenParen(view: EditorView, from: number, to: number, text: string): boolean {
  if (text !== "(" || from !== to) return false;
  const { state } = view;
  const $from = state.doc.resolve(from);
  const node = $from.parent;
  if (node.type.name !== "screenplayLine" || cleanKind(node.attrs.kind) !== "character") {
    return false;
  }
  const offset = $from.parentOffset;
  if (offset <= 0) return false;
  const textInNode = contentText(node);
  if (textInNode.includes("(")) return false;
  const before = textInNode.slice(0, offset);
  if (!before || /\s$/.test(before) || before.endsWith("(")) return false;
  const tr = state.tr.insertText(" (", from, to);
  tr.setSelection(TextSelection.create(tr.doc, from + 2));
  view.dispatch(tr);
  return true;
}

function autoCueParenthetical(
  view: EditorView,
  from: number,
  to: number,
  text: string,
  autoContd: boolean,
): boolean {
  if (text !== "(" || from !== to) return false;
  const { state } = view;
  const $from = state.doc.resolve(from);
  const node = $from.parent;
  if (
    node.type.name !== "screenplayLine" ||
    cleanKind(node.attrs.kind) !== "character" ||
    !node.attrs.autoContd ||
    !autoContd
  ) {
    return false;
  }
  const range = contSuffixRange(node);
  if (!range) return false;
  const oldText = contentText(node);
  const shape = cueShape(node);
  const offset = from - $from.start();
  if (offset < shape.baseEnd || offset > range.baseEnd) return false;
  if (oldText.slice(shape.baseEnd, range.baseEnd).trim() !== "") return false;
  const needsSpace = offset > 0 && !/\s$/.test(oldText.slice(0, offset));
  const insert = needsSpace ? " (" : "(";
  const length = insert.length;
  const suffixOpen = range.baseEnd + (oldText[range.baseEnd] === " " ? 1 : 0);
  const start = $from.start();
  let tr = state.tr.insertText(insert, from, to);
  const removeFrom = start + offset + length;
  const removeTo = start + suffixOpen + length;
  if (removeTo > removeFrom) tr = tr.delete(removeFrom, removeTo);
  tr.setSelection(TextSelection.create(tr.doc, start + offset + length));
  view.dispatch(tr);
  return true;
}

function autoCueInput(
  view: EditorView,
  from: number,
  to: number,
  text: string,
  autoContd: boolean,
): boolean {
  if (from !== to || text === "(" || /\s/.test(text)) return false;
  const { state } = view;
  const { $from } = state.selection;
  const node = $from.parent;
  if (
    node.type.name !== "screenplayLine" ||
    cleanKind(node.attrs.kind) !== "character" ||
    !node.attrs.autoContd ||
    !autoContd
  ) {
    return false;
  }
  const range = contSuffixRange(node);
  if (!range) return false;
  const start = $from.start();
  if (from - start !== range.suffixEnd) return false;
  const at = start + cueShape(node).baseEnd;
  const upper = uppercaseText(text);
  const tr = state.tr.insertText(upper, at);
  tr.setSelection(TextSelection.create(tr.doc, at + upper.length));
  view.dispatch(tr);
  return true;
}

function uppercaseTyped(view: EditorView, from: number, to: number, text: string): boolean {
  const node = view.state.doc.resolve(from).parent;
  if (node.type.name !== "screenplayLine") return false;
  if (!keepsUppercase(cleanKind(node.attrs.kind))) return false;
  const upper = uppercaseText(text);
  if (upper === text) return false;
  const tr = view.state.tr.insertText(upper, from, to);
  view.dispatch(tr);
  return true;
}

function capitalizedTypedText(
  view: EditorView,
  from: number,
  text: string,
  enabled: boolean,
): string {
  if (!enabled || text.length !== 1 || !/\p{Ll}/u.test(text)) return text;
  const upper = text.toUpperCase();
  if (upper === text) return text;
  const $from = view.state.doc.resolve(from);
  const node = $from.parent;
  if (node.type.name !== "screenplayLine") return text;
  const kind = cleanKind(node.attrs.kind);
  if (keepsUppercase(kind) || kind === "parenthetical") return text;
  const before = contentText(node).slice(0, $from.parentOffset);
  const line = before.slice(before.lastIndexOf("\n") + 1);
  const trimmed = line.trimStart();
  const lineStart = trimmed.length === 0;
  const sentenceStart = /[.!?]["'\u2019\u201d)]*[ \t]+$/.test(before);
  return lineStart || sentenceStart ? upper : text;
}

export function normalizeScreenplay(state: EditorState): Transaction | null {
  const type = screenplayType(state.schema);
  if (!type) return null;
  const changes: LineChange[] = [];
  let pos = 0;
  let savedChange = false;
  state.doc.forEach((node, _offset, index) => {
    if (node.type.name === "paragraph" || node.type.name === "heading") {
      changes.push({
        index,
        oldStart: pos,
        oldNode: node,
        newNode: type.create({ kind: "action" }, node.content, node.marks),
        mapOffset: (offset) => offset,
      });
    } else if (node.type.name === "screenplayLine" && nodeKind(node) === "parenthetical") {
      const wrapped = wrapParentheticalContent(node.content);
      if (wrapped) {
        savedChange = true;
        changes.push({
          index,
          oldStart: pos,
          oldNode: node,
          newNode: lineNode(
            type,
            node,
            "parenthetical",
            wrapped.content,
            mergeAutoParens(node.attrs.autoParens, wrapped.addedOpen, wrapped.addedClose),
          ),
          mapOffset: wrapped.mapOffset,
        });
      }
    } else if (
      node.type.name === "screenplayLine" &&
      nodeKind(node) === "transition" &&
      !upperInline(node.content).eq(node.content)
    ) {
      savedChange = true;
      changes.push(uppercaseLineChange(type, node, index, pos, "transition"));
    }
    pos += node.nodeSize;
  });
  const tr = applyLineChanges(state, changes);
  if (tr) {
    if (!savedChange) tr.setMeta(NORMALIZE_META, true);
    tr.setMeta("addToHistory", false);
  }
  return tr;
}

function fixupTransaction(
  state: EditorState,
  convertLines = true,
  autoContd: () => boolean = () => true,
  deleting = false,
): Transaction | null {
  const type = screenplayType(state.schema);
  if (!type) return null;
  const changes: LineChange[] = [];
  const { selection } = state;
  let pos = 0;
  let previous: CueShape | null = null;
  state.doc.forEach((node, _offset, index) => {
    const change = convertLines ? fixupLineChange(type, node, index, pos) : null;
    if (change) {
      changes.push(change);
    } else if (convertLines && !deleting) {
      const spacing = dashSpacingChange(type, node, index, pos);
      if (spacing) changes.push(spacing);
    }
    if (node.type.name === "screenplayLine") {
      const kind = nodeKind(node);
      const selected = selection.from < pos + node.nodeSize && selection.to > pos;
      if (kind === "character") {
        const shape = cueShape(node);
        const needs = Boolean(shape.name) && previous !== null && sameCharacter(previous, shape);
        if (node.attrs.autoContd && !needs && !change) {
          if (autoContd() || !CONT_SUFFIX.test(contentText(node))) {
            changes.push(clearAutoContinuation(type, node, index, pos));
          }
        } else if (!selected && !change) {
          if (needs && !shape.hasContd && autoContd()) {
            const oldText = contentText(node);
            let end = oldText.length;
            while (end > 0 && /\s/.test(oldText[end - 1]!)) end -= 1;
            const hasExtension = shape.extStart < node.content.size;
            const suffix =
              hasExtension && oldText.slice(0, end).endsWith(")") ? "(CONT'D)" : " (CONT'D)";
            const content = node.content
              .cut(0, end)
              .append(Fragment.from(node.type.schema.text(suffix)));
            const newNode = type.create(
              { ...node.attrs, kind: "character", autoContd: true },
              content,
              node.marks,
            );
            changes.push({
              index,
              oldStart: pos,
              oldNode: node,
              newNode,
              mapOffset: (offset) => {
                const clamped = Math.max(0, Math.min(offset, node.content.size));
                const mapped = clamped <= end ? clamped : clamped + suffix.length;
                return Math.max(0, Math.min(mapped, newNode.content.size));
              },
            });
          }
        }
        if (shape.name) previous = shape;
      } else if (
        node.attrs.autoContd &&
        !selected &&
        !change &&
        (autoContd() || !CONT_SUFFIX.test(contentText(node)))
      ) {
        changes.push(clearAutoContinuation(type, node, index, pos));
      }
    }
    pos += node.nodeSize;
  });
  const tr = applyLineChanges(state, changes);
  if (!tr) return null;
  const convertedPrefix =
    convertLines &&
    changes.some((change) => {
      if (nodeKind(change.oldNode) !== "action") return false;
      const text = contentText(change.oldNode);
      return sceneHeadingPrefix(text) !== null || isTransitionPhrase(text);
    });
  return convertedPrefix ? closeHistory(tr) : tr;
}

export function screenplayKindAt(state: EditorState): ScreenplayLineKind {
  const node = state.selection.$from.parent;
  return node.type.name === "screenplayLine" ? cleanLineKind(node.attrs.kind) : "action";
}

export function setScreenplayKind(editor: Editor, target: ScreenplayKind): boolean {
  const { state, view } = editor;
  const autoContd = autoContdByEditor.get(editor)?.() ?? true;
  const type = screenplayType(state.schema);
  if (!type) return false;
  const { selection } = state;
  const changes: LineChange[] = [];
  let pos = 0;
  state.doc.forEach((node, _offset, index) => {
    const start = pos;
    const end = pos + node.nodeSize;
    const selected = selection.empty
      ? selection.from > start && selection.from < end
      : selection.from < end && selection.to > start;
    if (selected) {
      const change = convertLineNode(type, node, index, start, target, autoContd);
      if (change) changes.push(change);
    }
    pos = end;
  });
  const tr = applyLineChanges(state, changes);
  if (!tr) return false;
  view.dispatch(closeHistory(tr.setMeta(CONVERT_META, true)).scrollIntoView());
  view.focus();
  return true;
}

function plainInline(state: EditorState, text: string, uppercase: boolean): ProseNode[] {
  const normalized = (uppercase ? uppercaseText(text) : text).replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const nodes: ProseNode[] = [];
  lines.forEach((line, index) => {
    if (index > 0) nodes.push(state.schema.nodes.hardBreak!.create());
    if (line) nodes.push(state.schema.text(line));
  });
  return nodes;
}

function fountainLine(type: NodeType, element: FountainElement): ProseNode {
  const content = element.text ? Fragment.from(type.schema.text(element.text)) : Fragment.empty;
  return type.create(
    {
      kind: cleanLineKind(element.kind),
      autoContd: false,
      autoParens: "",
      spaced: element.spaced !== false,
    },
    content,
  );
}

function fountainFragmentLine(type: NodeType, source: ProseNode, content: Fragment): ProseNode {
  return type.create(
    { ...source.attrs, kind: nodeKind(source), autoContd: false, autoParens: "" },
    content,
    source.marks,
  );
}

function pasteFountain(view: EditorView, raw: string, type: NodeType): boolean {
  if (!looksLikeFountain(raw)) return false;
  const elements = parseFountain(raw);
  if (elements.length === 0) return false;
  const { state } = view;
  const { $from, $to } = state.selection;
  const startBlock = $from.parent;
  const endBlock = $to.parent;
  const parsed = elements.map((element) => fountainLine(type, element));
  const replacement: ProseNode[] = [];
  let parsedEnd = 0;
  if (state.selection.empty) {
    if (startBlock.content.size === 0) {
      replacement.push(...parsed);
    } else {
      const keep =
        startBlock.type.name === "screenplayLine"
          ? startBlock
          : fountainFragmentLine(type, startBlock, startBlock.content);
      replacement.push(keep, ...parsed);
    }
    parsedEnd = replacement.length;
  } else {
    const before = startBlock.content.cut(0, $from.parentOffset);
    const after = endBlock.content.cut($to.parentOffset);
    if (before.size > 0) replacement.push(fountainFragmentLine(type, startBlock, before));
    replacement.push(...parsed);
    parsedEnd = replacement.length;
    if (after.size > 0) replacement.push(fountainFragmentLine(type, endBlock, after));
  }
  const startPos = $from.before();
  const endPos = $to.after();
  const tr = state.tr.replaceWith(startPos, endPos, replacement);
  let caret = startPos;
  for (let index = 0; index < parsedEnd; index += 1) caret += replacement[index]!.nodeSize;
  caret -= 1;
  tr.setSelection(TextSelection.create(tr.doc, caret));
  tr.setMeta(PASTE_META, true);
  view.dispatch(closeHistory(tr).scrollIntoView());
  return true;
}

function pasteText(view: EditorView, raw: string): boolean {
  const { state } = view;
  const type = screenplayType(state.schema);
  if (!type) return false;
  const { $from, $to } = state.selection;
  const startBlock = $from.parent;
  const endBlock = $to.parent;
  const allowed = (name: string) =>
    name === "screenplayLine" || name === "paragraph" || name === "heading";
  if (!allowed(startBlock.type.name) || !allowed(endBlock.type.name)) return true;
  if (pasteFountain(view, raw, type)) return true;
  const kind: ScreenplayLineKind =
    startBlock.type.name === "screenplayLine" ? cleanLineKind(startBlock.attrs.kind) : "action";
  const inserted = plainInline(state, raw, keepsUppercase(kind));
  const insertedSize = inserted.reduce((sum, node) => sum + node.nodeSize, 0);
  const before = startBlock.content.cut(0, $from.parentOffset);
  const after = endBlock.content.cut($to.parentOffset);
  const parts: ProseNode[] = [];
  before.forEach((child) => parts.push(child));
  parts.push(...inserted);
  after.forEach((child) => parts.push(child));
  const fragment = Fragment.fromArray(parts);
  const wrapped = kind === "parenthetical" ? wrapParentheticalContent(fragment) : null;
  const next = type.create({ kind }, wrapped?.content ?? fragment);
  const startPos = $from.before();
  const endPos = $to.after();
  const tr = state.tr.replaceWith(startPos, endPos, next);
  const rawCaret = before.size + insertedSize;
  const caret = wrapped ? wrapped.mapOffset(rawCaret) : rawCaret;
  tr.setSelection(TextSelection.create(tr.doc, startPos + 1 + caret));
  tr.setMeta(PASTE_META, true);
  view.dispatch(tr.scrollIntoView());
  return true;
}

export interface ScreenplayOptions {
  bookId?: string | null;
  sceneId?: string | null;
  autoContd?: () => boolean;
  capitalizeSentences?: () => boolean;
  keys?: () => ScreenplayKeysInput;
}

export function screenplayMode(options: ScreenplayOptions = {}) {
  const autoContd = options.autoContd ?? (() => true);
  const capitalizeSentences = options.capitalizeSentences ?? (() => true);
  const keys = options.keys ?? (() => DEFAULT_SCREENPLAY_KEYS);
  let composing = false;
  return Extension.create({
    name: "screenplayMode",
    priority: SCREENPLAY_PRIORITY,
    onCreate() {
      const editor = this.editor;
      autoContdByEditor.set(editor, autoContd);
      const tr = normalizeScreenplay(editor.state);
      if (tr) editor.view.dispatch(tr);
    },
    addProseMirrorPlugins() {
      autoContdByEditor.set(this.editor, autoContd);
      let popup: CharacterCuePopup | null = null;
      let headingPopup: SceneHeadingPopup | null = null;
      return [
        new Plugin({
          key: screenplayKey,
          view(view) {
            const start = () => {
              composing = true;
            };
            const end = () => {
              composing = false;
            };
            view.dom.addEventListener("compositionstart", start);
            view.dom.addEventListener("compositionend", end);
            popup = new CharacterCuePopup(view, options.bookId ?? null);
            headingPopup = new SceneHeadingPopup(
              view,
              options.bookId ?? null,
              options.sceneId ?? null,
            );
            return {
              update(updated, previous) {
                popup?.update(updated);
                headingPopup?.update(updated, previous);
              },
              destroy() {
                view.dom.removeEventListener("compositionstart", start);
                view.dom.removeEventListener("compositionend", end);
                popup?.destroy();
                headingPopup?.destroy();
                popup = null;
                headingPopup = null;
              },
            };
          },
          props: {
            handleKeyDown(view, event) {
              if (event.isComposing || composing || view.composing) return false;
              if (event.ctrlKey || event.metaKey || event.altKey) return false;
              if (popup?.handleKey(view, event)) return true;
              if (
                (event.key === "Backspace" || event.key === "Delete") &&
                lineKindAt(view, view.state.selection.from) === "sceneHeading"
              ) {
                headingPopup?.noteTyping();
              }
              if (headingPopup?.handleKey(view, event)) return true;
              const auto = autoContd();
              if (caretUnitKey(view, event, auto)) return true;
              if (autoCueEditKey(view, event, auto)) return true;
              if (parentheticalEditKey(view, event)) return true;
              if (event.key === "Enter") {
                if (event.shiftKey) return false;
                return splitLine(view, keys(), autoContd());
              }
              if (isTabKey(event)) {
                const tr = view.state.tr;
                const line = currentLine(tr, view.state.schema);
                if (!line) return false;
                const target = nextTabKind(line.kind, event.shiftKey, keys());
                return convertLine(view, target, autoContd());
              }
              return false;
            },
            handleDOMEvents: {
              focus: () => {
                popup?.sync();
                headingPopup?.sync();
                return false;
              },
              blur: () => {
                popup?.hide();
                headingPopup?.hide();
                return false;
              },
            },
            handleTextInput(view, from, to, text) {
              if (composing || view.composing) return false;
              if (text && lineKindAt(view, from) === "sceneHeading") headingPopup?.noteTyping();
              const typed = capitalizedTypedText(view, from, text, capitalizeSentences());
              if (parentheticalTyped(view, from, to, typed)) return true;
              if (autoCueParenthetical(view, from, to, typed, autoContd())) return true;
              if (autoCueInput(view, from, to, typed, autoContd())) return true;
              if (typed !== text) {
                view.dispatch(view.state.tr.insertText(typed, from, to));
                return true;
              }
              if (characterOpenParen(view, from, to, typed)) return true;
              if (typed === "(" && parenthetical(view, from)) return true;
              return uppercaseTyped(view, from, to, typed);
            },
            handlePaste(view, event) {
              const text = event.clipboardData?.getData("text/plain") ?? "";
              return pasteText(view, text);
            },
          },
          appendTransaction(transactions, _previous, state) {
            const deleting = transactions.some((tr) =>
              tr.steps.some(
                (step) =>
                  step instanceof ReplaceStep && step.from < step.to && step.slice.size === 0,
              ),
            );
            const changed = transactions.some((tr) => tr.docChanged);
            const moved = transactions.some((tr) => tr.selectionSet);
            if (!changed && !moved) return null;
            if (composing) return null;
            if (
              transactions.some(
                (tr) =>
                  tr.getMeta(NORMALIZE_META) || tr.getMeta(PASTE_META) || tr.getMeta(CONVERT_META),
              )
            ) {
              return null;
            }
            if (transactions.some((tr) => isHistoryTransaction(tr))) {
              const tr = state.tr;
              return clampCaretSelection(tr, autoContd()) ? tr : null;
            }
            const keepCaret = transactions.some((tr) => tr.getMeta(CARET_META));
            const tr = fixupTransaction(state, changed, autoContd, deleting);
            if (keepCaret) return tr;
            const result = tr ?? state.tr;
            const clamped = clampCaretSelection(result, autoContd());
            return tr || clamped ? result : null;
          },
        }),
        new Plugin<DecorationSet>({
          key: screenplayPagesKey,
          state: {
            init: (_config, state) => screenplayPageDecorations(state.doc),
            apply: (tr, previous, _oldState, state) =>
              tr.docChanged ? screenplayPageDecorations(state.doc) : previous,
          },
          props: {
            decorations: (state) => screenplayPagesKey.getState(state) ?? DecorationSet.empty,
          },
        }),
      ];
    },
  });
}
