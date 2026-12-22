import "../../styles/specialCharacters.scss";

import { subscribeLocale, t } from "../../lib/i18n";
import { registerCommands } from "../../shell/commands";
import { activeEditor } from "../ai/registry";
import { openSpecialCharacterPicker } from "./SpecialCharacterDialog";
import { insertSpecialCharacter } from "./insert";

export const SPECIAL_CHARACTER_SHORTCUT = "Ctrl+Alt+E";

function editableEditor() {
  const entry = activeEditor();
  return entry && !entry.editor.isDestroyed && entry.editor.isEditable ? entry : null;
}

export async function runSpecialCharacterCommand(): Promise<void> {
  const entry = editableEditor();
  if (!entry) return;
  const { from, to } = entry.editor.state.selection;
  const picked = await openSpecialCharacterPicker();
  if (!picked || entry.editor.isDestroyed || !entry.editor.isEditable) return;
  insertSpecialCharacter(entry.editor, picked, { from, to });
}

function registerSpecialCharacterCommands() {
  registerCommands([
    {
      id: "insert.specialCharacter",
      title: t("Special character…"),
      shortcut: SPECIAL_CHARACTER_SHORTCUT,
      menu: "Insert",
      order: 15,
      keywords: "special character symbol accent dash quote nbsp copyright ellipsis arrow",
      when: () => editableEditor() !== null,
      run: runSpecialCharacterCommand,
    },
  ]);
}

export function registerSpecialCharacters() {
  registerSpecialCharacterCommands();
  subscribeLocale(registerSpecialCharacterCommands);
}
