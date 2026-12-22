import type { Editor } from "@tiptap/core";
import { Selection } from "@tiptap/pm/state";

import { keepScroll } from "../keepScroll";
import { rememberSpecialCharacter } from "./characters";

export function insertSpecialCharacter(
  editor: Editor,
  character: string,
  range?: { from: number; to: number },
): void {
  if (editor.isDestroyed || !character) return;
  const size = editor.state.doc.content.size;
  const chosen = range ?? editor.state.selection;
  const from = Math.max(0, Math.min(chosen.from, size));
  const to = Math.max(from, Math.min(chosen.to, size));
  keepScroll(editor.view, () => {
    editor.view.dom.focus({ preventScroll: true });
    const tr = editor.state.tr.insertText(character, from, to);
    tr.setSelection(Selection.near(tr.doc.resolve(from + character.length)));
    editor.view.dispatch(tr);
  });
  rememberSpecialCharacter(character);
}
