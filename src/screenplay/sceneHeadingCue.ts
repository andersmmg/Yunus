import { TextSelection, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

import { t } from "../lib/i18n";
import { cleanKind } from "./model";
import {
  cachedSceneHeadings,
  earlierSceneHeadings,
  loadSceneHeadings,
  sceneHeadingSuggestions,
  type SceneHeadingPhase,
} from "./sceneHeadings";
import { SuggestionPopup, type SuggestionQuery } from "./suggestionPopup";

interface ActiveHeading extends SuggestionQuery {
  phase: SceneHeadingPhase;
  text: string;
  replaceFrom: number;
  replaceTo: number;
}

const SCENE_PREFIX = /^(int\.\s*\/\s*ext\.|int\.|ext\.|i\/e\.?)(\s+)/i;
const SEPARATOR = /\s*[-–—]\s*/;

function activeHeading(state: EditorState): ActiveHeading | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const { $from } = selection;
  const node = $from.parent;
  if (node.type.name !== "screenplayLine" || cleanKind(node.attrs.kind) !== "sceneHeading") {
    return null;
  }
  const text = node.textContent;
  if (text.includes("[[")) return null;
  const caret = Math.max(0, Math.min($from.parentOffset, text.length));
  const before = text.slice(0, caret);
  const blockPos = $from.before();
  const anchor = $from.start();

  if (!/\s/.test(before)) {
    const token = /^\S*/.exec(text)?.[0] ?? "";
    return {
      blockPos,
      anchor,
      query: before.trim().toUpperCase(),
      phase: "prefix",
      text,
      replaceFrom: 0,
      replaceTo: token.length,
    };
  }

  const match = SCENE_PREFIX.exec(text);
  if (!match) return null;
  const headLength = match[0].length;
  if (caret < headLength) return null;
  const rest = text.slice(headLength);
  const separator = SEPARATOR.exec(rest);
  const separatorStart = separator ? headLength + separator.index : text.length;
  const timeStart = separator ? separatorStart + separator[0].length : text.length;

  if (separator && caret >= timeStart) {
    const query = text.slice(timeStart, Math.min(caret, text.length)).trim().toUpperCase();
    return {
      blockPos,
      anchor,
      query,
      phase: "time",
      text,
      replaceFrom: timeStart,
      replaceTo: text.length,
    };
  }
  const query = text.slice(headLength, Math.min(caret, separatorStart)).trim().toUpperCase();
  return {
    blockPos,
    anchor,
    query,
    phase: "location",
    text,
    replaceFrom: headLength,
    replaceTo: separatorStart,
  };
}

export class SceneHeadingPopup extends SuggestionPopup<ActiveHeading> {
  private readonly bookId: string | null;
  private readonly sceneId: string | null;
  private typing = false;

  constructor(view: EditorView, bookId: string | null, sceneId: string | null) {
    super(view, {
      className: "screenplay-scene-heading-suggest",
      idPrefix: "scene-heading-suggest",
      ariaLabel: t("Scene heading"),
    });
    this.bookId = bookId;
    this.sceneId = sceneId;
    if (this.bookId) {
      void loadSceneHeadings(this.bookId, this.sceneId, () => {
        if (!this.hasActiveList()) return;
        const wasTyping = this.typing;
        this.typing = true;
        this.sync();
        this.typing = wasTyping;
      });
    }
  }

  noteTyping(): void {
    this.typing = true;
  }

  update(view: EditorView, previous?: EditorState) {
    this.view = view;
    const wasTyping = this.typing;
    // Meta transactions from other plugins leave the line and caret alone.
    if (
      !wasTyping &&
      previous &&
      view.state.doc.eq(previous.doc) &&
      view.state.selection.eq(previous.selection)
    ) {
      return;
    }
    this.typing = wasTyping;
    this.sync();
    this.typing = false;
  }

  protected activeQuery(state: EditorState): ActiveHeading | null {
    return this.typing ? activeHeading(state) : null;
  }

  protected options(heading: ActiveHeading): string[] {
    const headings = earlierSceneHeadings(
      this.view.state.doc,
      heading.blockPos,
      cachedSceneHeadings(this.bookId, this.sceneId),
    );
    return sceneHeadingSuggestions(heading.phase, heading.query, headings);
  }

  protected acceptOption(option: string, heading: ActiveHeading): void {
    const { view } = this;
    const { state } = view;
    const { $from } = state.selection;
    const node = $from.parent;
    if (node.type.name !== "screenplayLine" || cleanKind(node.attrs.kind) !== "sceneHeading") {
      return;
    }
    let text: string;
    let caret: number;
    if (heading.phase === "prefix") {
      const rest = heading.text.slice(heading.replaceTo);
      const trimmed = rest.trimStart();
      const gap = rest.slice(0, rest.length - trimmed.length);
      const spacer = trimmed ? gap || " " : " ";
      text = `${option}${spacer}${trimmed}`;
      caret = option.length + spacer.length;
    } else {
      text = `${heading.text.slice(0, heading.replaceFrom)}${option}${heading.text.slice(heading.replaceTo)}`;
      caret = heading.replaceFrom + option.length;
    }
    const upper = text.toUpperCase();
    const start = $from.start();
    const tr = state.tr.replaceWith(start, start + node.content.size, state.schema.text(upper));
    tr.setSelection(TextSelection.create(tr.doc, start + Math.min(caret, upper.length)));
    view.dispatch(tr.scrollIntoView());
  }
}
