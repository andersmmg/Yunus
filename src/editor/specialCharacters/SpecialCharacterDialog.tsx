/** Searchable picker for a curated set of writing characters. */

import { useEffect, useId, useState } from "react";

import { t } from "../../lib/i18n";
import { showDialog } from "../../shell/dialogs";
import { useLocale } from "../../state/language";
import {
  CHARACTER_CATEGORIES,
  SPECIAL_CHARACTERS,
  characterFor,
  recentCharacters,
  searchSpecialCharacters,
  type CharacterCategory,
  type SpecialCharacter,
} from "./characters";

function categoryLabel(category: CharacterCategory): string {
  switch (category) {
    case "Dashes and punctuation":
      return t("Dashes and punctuation");
    case "Quotes":
      return t("Quotes");
    case "Spaces":
      return t("Spaces");
    case "Accented letters":
      return t("Accented letters");
    case "Currency":
      return t("Currency");
    case "Symbols":
      return t("Symbols");
    case "Arrows":
      return t("Arrows");
  }
}

interface Row {
  item: SpecialCharacter;
  index: number;
}

interface Group {
  label: string;
  rows: Row[];
}

function groupsFor(query: string, recent: readonly string[]): Group[] {
  let index = 0;
  if (!query.trim()) {
    const groups: Group[] = [];
    const recentItems = recent
      .map((char) => characterFor(char))
      .filter((item): item is SpecialCharacter => !!item);
    if (recentItems.length > 0) {
      groups.push({
        label: t("Recent"),
        rows: recentItems.map((item) => ({ item, index: index++ })),
      });
    }
    const shown = new Set(recent);
    for (const category of CHARACTER_CATEGORIES) {
      const items = SPECIAL_CHARACTERS.filter(
        (item) => item.category === category && !shown.has(item.char),
      );
      if (items.length > 0) {
        groups.push({
          label: categoryLabel(category),
          rows: items.map((item) => ({ item, index: index++ })),
        });
      }
    }
    return groups;
  }

  const grouped = new Map<CharacterCategory, SpecialCharacter[]>();
  for (const item of searchSpecialCharacters(query)) {
    const list = grouped.get(item.category) ?? [];
    list.push(item);
    grouped.set(item.category, list);
  }
  return CHARACTER_CATEGORIES.filter((category) => grouped.has(category)).map((category) => ({
    label: categoryLabel(category),
    rows: grouped.get(category)!.map((item) => ({ item, index: index++ })),
  }));
}

function glyphFor(char: string): string {
  if (char === "\u200b") return "\u2205";
  if (/\s/.test(char)) return "\u2423";
  return char;
}

function SpecialCharacterDialog({ close }: { close: (value: string | null) => void }) {
  useLocale();
  const [query, setQuery] = useState("");
  const [recent] = useState(recentCharacters);
  const [index, setIndex] = useState(0);
  const listId = useId();
  const groups = groupsFor(query, recent);
  const items = groups.flatMap((group) => group.rows.map((row) => row.item));
  const active = items.length === 0 ? -1 : Math.min(index, items.length - 1);

  useEffect(() => {
    setIndex(0);
  }, [query]);

  useEffect(() => {
    const chosen = document.getElementById(`${listId}-option-${active}`);
    if (chosen && typeof chosen.scrollIntoView === "function")
      chosen.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  const move = (step: number) => {
    if (items.length === 0) return;
    setIndex((current) => {
      const at = Math.min(current, items.length - 1);
      return Math.max(0, Math.min(items.length - 1, at + step));
    });
  };

  return (
    <div className="special-characters">
      <h2 id="dialog-title" className="dialog-title">
        {t("Special character")}
      </h2>
      <input
        className="input special-characters-input"
        type="search"
        autoFocus
        spellCheck={false}
        aria-label={t("Search characters")}
        aria-controls={`${listId}-list`}
        aria-activedescendant={active >= 0 ? `${listId}-option-${active}` : undefined}
        placeholder={t("Search by name or keyword…")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            move(1);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            move(-1);
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (active >= 0) close(items[active]!.char);
          }
        }}
      />
      <div
        className="special-characters-list"
        id={`${listId}-list`}
        role="listbox"
        aria-label={t("Matching characters")}
      >
        {items.length === 0 && (
          <p className="special-characters-empty" role="status">
            {t("No characters match.")}
          </p>
        )}
        {groups.map((group) => (
          <div key={group.label} role="presentation">
            <div className="palette-group" role="presentation" aria-hidden="true">
              {group.label}
            </div>
            {group.rows.map(({ item, index: rowIndex }) => (
              <button
                key={`${group.label}:${item.char}`}
                id={`${listId}-option-${rowIndex}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={rowIndex === active}
                className={`special-characters-item${rowIndex === active ? " is-selected" : ""}`}
                onMouseMove={() => setIndex(rowIndex)}
                onClick={() => close(item.char)}
              >
                <span className="special-characters-glyph" aria-hidden="true">
                  {glyphFor(item.char)}
                </span>
                <span className="special-characters-name">{item.name}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function openSpecialCharacterPicker(): Promise<string | null> {
  return showDialog<string | null>((close) => <SpecialCharacterDialog close={close} />, null, {
    wide: false,
  });
}
