import type { EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

export function isTabKey(event: KeyboardEvent): boolean {
  return event.key === "Tab" || event.code === "Tab" || event.keyCode === 9;
}

export interface SuggestionQuery {
  blockPos: number;
  anchor: number;
  query: string;
}

export interface SuggestionConfig {
  className: string;
  idPrefix: string;
  ariaLabel: string;
}

let popupCount = 0;

export abstract class SuggestionPopup<Q extends SuggestionQuery = SuggestionQuery> {
  protected view: EditorView;
  protected readonly dom: HTMLDivElement;
  private active: (Q & { options: string[] }) | null = null;
  private selected = 0;
  private shownKey: string | null = null;
  private shownQuery: string | null = null;
  private shownBlock: number | null = null;
  private dismissedBlock: number | null = null;

  constructor(view: EditorView, config: SuggestionConfig) {
    this.view = view;
    popupCount += 1;
    this.dom = document.createElement("div");
    this.dom.className = `link-suggest ${config.className}`;
    this.dom.id = `${config.idPrefix}-${popupCount}`;
    this.dom.setAttribute("role", "listbox");
    this.dom.setAttribute("aria-label", config.ariaLabel);
    this.dom.hidden = true;
    // Keeps focus and the selection in the editor.
    this.dom.addEventListener("mousedown", this.onMouseDown);
    document.body.appendChild(this.dom);
    window.addEventListener("scroll", this.place, true);
    window.addEventListener("resize", this.place);
  }

  protected abstract activeQuery(state: EditorState): Q | null;
  protected abstract options(query: Q): string[];
  protected abstract acceptOption(option: string, query: Q): void;

  protected hasActiveList(): boolean {
    return this.active !== null && !this.dom.hidden;
  }

  update(view: EditorView) {
    this.view = view;
    this.sync();
  }

  destroy() {
    window.removeEventListener("scroll", this.place, true);
    window.removeEventListener("resize", this.place);
    this.dom.remove();
  }

  sync() {
    const { view } = this;
    const query = view.editable && view.hasFocus() ? this.activeQuery(view.state) : null;
    if (!query) {
      this.dismissedBlock = null;
      this.hide();
      return;
    }
    if (this.dismissedBlock !== null && this.dismissedBlock !== query.blockPos) {
      this.dismissedBlock = null;
    }
    if (this.dismissedBlock === query.blockPos) {
      this.hide();
      return;
    }
    const options = this.options(query);
    if (options.length === 0) {
      this.hide();
      return;
    }
    const key = `${query.blockPos}\u0000${query.query}\u0000${options.join("\u0000")}`;
    this.active = { ...query, options };
    if (key !== this.shownKey) {
      const reopen = this.dom.hidden;
      const changed =
        reopen || this.shownQuery !== query.query || this.shownBlock !== query.blockPos;
      this.shownKey = key;
      this.shownQuery = query.query;
      this.shownBlock = query.blockPos;
      if (changed) this.selected = 0;
      this.selected = Math.max(0, Math.min(this.selected, options.length - 1));
      this.render();
    }
    this.place();
  }

  hide() {
    this.active = null;
    this.shownKey = null;
    this.shownQuery = null;
    this.shownBlock = null;
    this.dom.hidden = true;
    for (const attr of ["aria-activedescendant", "aria-controls", "aria-autocomplete"]) {
      this.view.dom.removeAttribute(attr);
    }
  }

  handleKey(_view: EditorView, event: KeyboardEvent): boolean {
    if (!this.active || this.dom.hidden || event.isComposing) return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    switch (event.key) {
      case "ArrowDown":
        this.select(this.selected + 1);
        return true;
      case "ArrowUp":
        this.select(this.selected - 1);
        return true;
      case "Enter":
        if (event.shiftKey) return false;
        this.accept(this.active.options[this.selected], this.active);
        return true;
      case "Escape":
        this.dismissedBlock = this.active.blockPos;
        this.hide();
        return true;
      default:
        if (isTabKey(event) && !event.shiftKey) {
          this.accept(this.active.options[this.selected], this.active);
          return true;
        }
        return false;
    }
  }

  private select(index: number) {
    const count = this.active?.options.length ?? 0;
    if (count === 0) return;
    this.selected = (index + count) % count;
    this.showSelected();
  }

  private showSelected() {
    const items = this.dom.querySelectorAll<HTMLElement>('[role="option"]');
    items.forEach((item, i) => {
      const on = i === this.selected;
      item.classList.toggle("is-selected", on);
      item.setAttribute("aria-selected", String(on));
      if (on) {
        item.scrollIntoView({ block: "nearest" });
        this.view.dom.setAttribute("aria-activedescendant", item.id);
      }
    });
  }

  private render() {
    const items = (this.active?.options ?? []).map((name, index) => {
      const item = document.createElement("div");
      item.id = `${this.dom.id}-${index}`;
      item.setAttribute("role", "option");
      item.dataset.index = String(index);
      item.className = "link-suggest-item";
      const primary = document.createElement("span");
      primary.className = "link-suggest-primary";
      primary.textContent = name;
      item.append(primary);
      return item;
    });
    this.dom.replaceChildren(...items);
    this.dom.hidden = false;
    const dom = this.view.dom;
    dom.setAttribute("aria-autocomplete", "list");
    dom.setAttribute("aria-controls", this.dom.id);
    this.showSelected();
  }

  private readonly place = () => {
    if (!this.active || this.dom.hidden) return;
    const margin = 8;
    const gap = 4;
    const at = this.view.coordsAtPos(this.active.anchor);
    const { width, height } = this.dom.getBoundingClientRect();
    const below = at.bottom + gap;
    const top =
      below + height > window.innerHeight - margin
        ? Math.max(margin, at.top - height - gap)
        : below;
    const left = Math.max(margin, Math.min(at.left, window.innerWidth - width - margin));
    this.dom.style.top = `${top}px`;
    this.dom.style.left = `${left}px`;
  };

  private readonly onMouseDown = (event: MouseEvent) => {
    event.preventDefault();
    const item = (event.target as HTMLElement).closest<HTMLElement>('[role="option"]');
    const index = item ? Number(item.dataset.index) : NaN;
    if (this.active && Number.isInteger(index)) {
      this.accept(this.active.options[index], this.active);
    }
  };

  private accept(option: string | undefined, query: Q) {
    if (!option) return;
    this.hide();
    this.acceptOption(option, query);
    this.view.focus();
  }
}
