/**
 * The suggestion list under a character cue. It offers the book's character pages and
 * the names already used in the script, and after `(` the common and used parentheticals.
 */

import { TextSelection, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

import { t } from "../lib/i18n";
import { useTitles } from "../state/project";
import {
  cachedScriptCharacters,
  cachedScriptParentheticals,
  characterSuggestions,
  loadScriptCharacters,
  loadScriptParentheticals,
  parentheticalSuggestions,
  previousSpeakerNames,
  scriptCharactersForCue,
  scriptParentheticalsFromDoc,
} from "./characters";
import { cleanKind } from "./model";
import { SuggestionPopup, type SuggestionQuery } from "./suggestionPopup";

interface ActiveCue extends SuggestionQuery {
  mode: "name" | "parenthetical";
  replaceFrom?: number;
  replaceTo?: number;
}

function activeCue(state: EditorState): ActiveCue | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const { $from } = selection;
  const node = $from.parent;
  if (node.type.name !== "screenplayLine" || cleanKind(node.attrs.kind) !== "character")
    return null;
  const text = node.textContent;
  if (text.includes("[[")) return null;
  const caret = Math.max(0, Math.min($from.parentOffset, text.length));
  const before = text.slice(0, caret);
  const open = before.lastIndexOf("(");
  if (open >= 0 && !before.slice(open + 1).includes(")")) {
    const closing = text.indexOf(")", caret);
    const end = closing >= 0 ? closing + 1 : text.length;
    const start = $from.start();
    return {
      blockPos: $from.before(),
      anchor: start + open,
      query: before.slice(open + 1).trim(),
      mode: "parenthetical",
      replaceFrom: start + open,
      replaceTo: start + end,
    };
  }
  const query = text.trim();
  if (!query) return null;
  return { blockPos: $from.before(), anchor: $from.start(), query, mode: "name" };
}

export class CharacterCuePopup extends SuggestionPopup<ActiveCue> {
  private readonly bookId: string | null;

  constructor(view: EditorView, bookId: string | null) {
    super(view, {
      className: "screenplay-character-suggest",
      idPrefix: "character-suggest",
      ariaLabel: t("Character"),
    });
    this.bookId = bookId;
    if (this.bookId) {
      void loadScriptCharacters(this.bookId, () => this.sync());
      void loadScriptParentheticals(this.bookId, () => this.sync());
    }
  }

  protected activeQuery(state: EditorState): ActiveCue | null {
    return activeCue(state);
  }

  protected options(cue: ActiveCue): string[] {
    if (cue.mode === "parenthetical") {
      return parentheticalSuggestions(cue.query, [
        ...scriptParentheticalsFromDoc(this.view.state.doc),
        ...cachedScriptParentheticals(this.bookId),
      ]);
    }
    const entries = useTitles.getState().entries;
    const scriptNames = scriptCharactersForCue(
      this.view.state.doc,
      cue.blockPos,
      cachedScriptCharacters(this.bookId),
      cue.query,
    );
    const lastSpeaker = previousSpeakerNames(this.view.state.doc, cue.blockPos);
    return characterSuggestions(cue.query, entries, scriptNames, lastSpeaker);
  }

  protected acceptOption(option: string, cue: ActiveCue): void {
    const { view } = this;
    const { state } = view;
    if (cue.mode === "parenthetical") {
      const from = cue.replaceFrom ?? state.selection.from;
      const to = cue.replaceTo ?? state.selection.to;
      const tr = state.tr.replaceWith(from, to, state.schema.text(option));
      tr.setSelection(TextSelection.create(tr.doc, from + option.length));
      view.dispatch(tr.scrollIntoView());
      return;
    }
    const { $from } = state.selection;
    const node = $from.parent;
    if (node.type.name !== "screenplayLine" || cleanKind(node.attrs.kind) !== "character") return;
    const start = $from.start();
    const tr = state.tr.replaceWith(start, start + node.content.size, state.schema.text(option));
    tr.setSelection(TextSelection.create(tr.doc, start + option.length));
    view.dispatch(tr.scrollIntoView());
  }
}
