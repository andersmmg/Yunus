import type { EditorView } from "@tiptap/pm/view";

import { t } from "../../lib/i18n";
import { errorMessage } from "../../lib/rpc";
import { toast } from "../../shell/toasts";
import { keepScroll } from "../keepScroll";
import { grammarClient, type GrammarLint } from "./client";

export interface GrammarTarget {
  from: number;
  to: number;
  text: string;
  lint: GrammarLint;
  ignored?: boolean;
}

let closeOpenMenu: (() => void) | null = null;

export function closeGrammarMenu() {
  closeOpenMenu?.();
}

function item(label: string, onChoose: () => void, className = ""): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `menu-item ${className}`.trim();
  button.setAttribute("role", "menuitem");
  button.textContent = label;
  button.addEventListener("mousedown", (e) => e.preventDefault());
  button.addEventListener("click", onChoose);
  return button;
}

function separator(): HTMLElement {
  const line = document.createElement("div");
  line.className = "menu-sep";
  return line;
}

export function openGrammarMenu(view: EditorView, target: GrammarTarget, x: number, y: number) {
  closeGrammarMenu();

  const menu = document.createElement("div");
  menu.className = "menu-popup grammar-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", t("Grammar: {message}", { message: target.lint.message }));
  menu.dataset.testid = "grammar-menu";

  const close = (refocus = true) => {
    if (closeOpenMenu !== closeThis) return;
    closeOpenMenu = null;
    menu.remove();
    window.removeEventListener("mousedown", onOutside, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("resize", onBlur);
    window.removeEventListener("scroll", onBlur, true);
    if (refocus && !view.isDestroyed) keepScroll(view, () => view.focus());
  };
  const closeThis = () => close(false);

  const place = () => {
    const rect = menu.getBoundingClientRect();
    const margin = 8;
    menu.style.left = `${Math.max(margin, Math.min(x, window.innerWidth - rect.width - margin))}px`;
    menu.style.top = `${Math.max(margin, Math.min(y, window.innerHeight - rect.height - margin))}px`;
  };

  const unchanged = (): boolean => {
    if (view.isDestroyed) return false;
    const { doc } = view.state;
    return target.to <= doc.content.size && doc.textBetween(target.from, target.to) === target.text;
  };

  const replaceWith = (text: string) => {
    close();
    if (!unchanged()) return;
    keepScroll(view, () => view.dispatch(view.state.tr.insertText(text, target.from, target.to)));
  };

  const insertAfter = (text: string) => {
    close();
    if (!unchanged()) return;
    keepScroll(view, () => view.dispatch(view.state.tr.insertText(text, target.to)));
  };

  const remove = () => {
    close();
    if (!unchanged()) return;
    keepScroll(view, () => view.dispatch(view.state.tr.delete(target.from, target.to)));
  };

  const message = document.createElement("div");
  message.className = "menu-label grammar-message";
  if (target.ignored) {
    message.textContent = t("Ignored for this project");
    menu.append(message, separator());
    menu.append(
      item(t("Stop ignoring for this project"), () => {
        close();
        grammarClient.stopIgnoringPhraseForProject(target.text).catch((e) => {
          toast(
            t("Could not stop ignoring the phrase: {error}", { error: errorMessage(e) }),
            "error",
          );
        });
      }),
    );
  } else {
    message.textContent = target.lint.message;
    menu.append(message, separator());

    const { replacements, insertions } = target.lint;
    if (replacements.length === 0 && insertions.length === 0 && !target.lint.remove) {
      const none = document.createElement("div");
      none.className = "menu-label";
      none.textContent = t("No automatic fix");
      menu.append(none);
    }
    for (const replacement of replacements) {
      const label =
        target.lint.rule === "Spaces" || target.lint.rule === "NoFrenchSpaces"
          ? t("Use one space")
          : replacement;
      menu.append(item(label, () => replaceWith(replacement), "grammar-suggestion"));
    }
    for (const insertion of insertions) {
      menu.append(
        item(
          t("Insert “{text}”", { text: insertion }),
          () => insertAfter(insertion),
          "grammar-suggestion",
        ),
      );
    }
    if (target.lint.remove) menu.append(item(t("Remove these words"), remove));
    menu.append(separator());
    if (target.lint.rule) {
      menu.append(
        item(t("Disable rule “{rule}”", { rule: target.lint.rule }), () => {
          close();
          grammarClient.setRuleEnabled(target.lint.rule, false).catch((e) => {
            toast(t("Could not change the rule: {error}", { error: errorMessage(e) }), "error");
          });
        }),
      );
    }
    menu.append(
      item(t("Ignore for this project"), () => {
        close();
        grammarClient.ignorePhraseForProject(target.text).catch((e) => {
          toast(t("Could not ignore the phrase: {error}", { error: errorMessage(e) }), "error");
        });
      }),
    );
    menu.append(
      item(t("Ignore in this session"), () => {
        close();
        grammarClient.ignore(target.lint.message);
      }),
    );
    if (grammarClient.hasIgnoredPhrases()) {
      menu.append(
        item(t("Clear ignored phrases for this project"), () => {
          close();
          grammarClient.clearIgnoredPhrasesForProject().catch((e) => {
            toast(
              t("Could not clear ignored phrases: {error}", { error: errorMessage(e) }),
              "error",
            );
          });
        }),
      );
    }
  }

  const items = () => [...menu.querySelectorAll<HTMLButtonElement>("button")];

  const onOutside = (e: MouseEvent) => {
    if (!menu.contains(e.target as Node)) close(false);
  };
  const onBlur = () => close(false);
  const onKey = (e: KeyboardEvent) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    let next: HTMLButtonElement | undefined;
    if (e.key === "Escape") {
      close();
    } else if (e.key === "ArrowDown") {
      next = list[(at + 1) % list.length];
    } else if (e.key === "ArrowUp") {
      next = list[(at - 1 + list.length) % list.length];
    } else if (e.key === "Home") {
      next = list[0];
    } else if (e.key === "End") {
      next = list[list.length - 1];
    } else if (e.key === "Tab") {
      close();
    } else if (e.key === "Enter" || e.key === " ") {
      return;
    } else {
      close();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    next?.focus();
  };

  closeOpenMenu = closeThis;
  document.body.append(menu);
  place();
  items()[0]?.focus();
  window.addEventListener("mousedown", onOutside, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("blur", onBlur);
  window.addEventListener("resize", onBlur);
  window.addEventListener("scroll", onBlur, true);
}
