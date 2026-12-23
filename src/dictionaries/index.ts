import "../styles/dictionaries.scss";

import { subscribeLocale, t } from "../lib/i18n";
import { registerCommands } from "../shell/commands";
import { activeEditor } from "../editor/ai/registry";
import { openDictionaryLookup } from "./DictionaryLookupDialog";

export { DictionariesSettings } from "./DictionariesSettings";
export { openDictionaryLookup } from "./DictionaryLookupDialog";

function selectedWord(): string {
  const entry = activeEditor();
  if (!entry || entry.editor.isDestroyed) return "";
  const { from, to } = entry.editor.state.selection;
  if (from === to) return "";
  return entry.editor.state.doc.textBetween(from, to, " ").trim();
}

async function lookUpWord(): Promise<void> {
  await openDictionaryLookup(selectedWord());
}

function registerDictionaryCommands() {
  registerCommands([
    {
      id: "tools.lookUpWord",
      title: t("Look up a word…"),
      menu: "Tools",
      order: 45,
      keywords: "dictionary thesaurus definition synonym antonym define lookup word",
      when: () => true,
      run: lookUpWord,
    },
  ]);
}

export function registerDictionaries() {
  registerDictionaryCommands();
  subscribeLocale(registerDictionaryCommands);
}
