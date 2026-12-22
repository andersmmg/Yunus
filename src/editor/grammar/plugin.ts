import { Extension } from "@tiptap/core";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

import { useSettings } from "../../state/settings";
import { hemingwayModeOn, useUi } from "../../state/ui";
import { grammarText, MASK } from "../spellcheck/blockText";
import { grammarClient, type GrammarLint } from "./client";
import { closeGrammarMenu, openGrammarMenu, type GrammarTarget } from "./menu";

const CHECK_DELAY_MS = 250;

interface BlockUpdate {
  from: number;
  to: number;
  ranges: GrammarLint[];
  ignored: GrammarLint[];
}

type GrammarMeta = { updates: BlockUpdate[] } | { clear: true };

const key = new PluginKey<DecorationSet>("grammar");

function makeDecoration(from: number, lint: GrammarLint): Decoration {
  return Decoration.inline(
    from + lint.from,
    from + lint.to,
    { class: "grammar-error" },
    { grammar: true, lint, inclusiveStart: false, inclusiveEnd: false },
  );
}

function makeIgnoredDecoration(from: number, lint: GrammarLint): Decoration {
  return Decoration.inline(
    from + lint.from,
    from + lint.to,
    { class: "grammar-ignored" },
    { grammarIgnored: true, lint, inclusiveStart: false, inclusiveEnd: false },
  );
}

function applyUpdates(set: DecorationSet, doc: ProseNode, updates: BlockUpdate[]): DecorationSet {
  const stale: Decoration[] = [];
  const fresh: Decoration[] = [];
  for (const { from, to, ranges, ignored } of updates) {
    stale.push(...set.find(from, to));
    for (const lint of ranges) fresh.push(makeDecoration(from, lint));
    for (const lint of ignored) fresh.push(makeIgnoredDecoration(from, lint));
  }
  return set.remove(stale).add(doc, fresh);
}

function sameDecorations(set: DecorationSet, update: BlockUpdate): boolean {
  const current = set.find(update.from, update.to);
  if (current.length !== update.ranges.length + update.ignored.length) return false;
  const expected = new Set([
    ...update.ranges.map((lint) => `show:${update.from + lint.from}:${update.from + lint.to}`),
    ...update.ignored.map((lint) => `ignored:${update.from + lint.from}:${update.from + lint.to}`),
  ]);
  return current.every((deco) => {
    const kind = deco.spec.grammarIgnored === true ? "ignored" : "show";
    return expected.has(`${kind}:${deco.from}:${deco.to}`);
  });
}

class GrammarView {
  private view: EditorView;
  private timer: number | undefined;
  private refreshTimer: number | undefined;
  private done = new WeakMap<ProseNode, { version: number; count: number }>();
  private wasWanted = false;
  private unsubscribe: (() => void)[] = [];

  constructor(view: EditorView) {
    this.view = view;
    this.unsubscribe.push(grammarClient.subscribe(() => this.refresh()));
    this.unsubscribe.push(
      useSettings.subscribe((state, previous) => {
        const editor = state.settings.editor;
        const before = previous.settings.editor;
        if (
          editor.grammarCheck !== before.grammarCheck ||
          editor.grammarCheckInFocus !== before.grammarCheckInFocus ||
          editor.hemingwayMode !== before.hemingwayMode
        )
          this.refresh();
      }),
    );
    this.unsubscribe.push(
      useUi.subscribe((state, previous) => {
        if (state.focusMode !== previous.focusMode) this.refresh();
      }),
    );
    // Nothing can be dispatchd while the view is being built
    this.wasWanted = this.isWanted();
    if (this.wasWanted) this.schedule(0);
  }

  update(view: EditorView, previous: EditorState) {
    const wanted = this.isWanted();
    if (wanted !== this.wasWanted) {
      // Dispatching from inside a view update isn;t safe, so this waits for it to end
      window.clearTimeout(this.refreshTimer);
      this.refreshTimer = window.setTimeout(() => this.refresh(), 0);
      return;
    }
    if (wanted && view.state.doc !== previous.doc) this.schedule(CHECK_DELAY_MS);
  }

  destroy() {
    window.clearTimeout(this.timer);
    window.clearTimeout(this.refreshTimer);
    this.unsubscribe.forEach((stop) => stop());
    closeGrammarMenu();
  }

  private isWanted(): boolean {
    const editor = useSettings.getState().settings.editor;
    const inFocusMode = useUi.getState().focusMode;
    return (
      this.view.editable &&
      !hemingwayModeOn() &&
      (!inFocusMode || editor.grammarCheckInFocus) &&
      grammarClient.isActive()
    );
  }

  private refresh() {
    const { view } = this;
    if (view.isDestroyed) return;
    window.clearTimeout(this.timer);
    window.clearTimeout(this.refreshTimer);
    const wanted = this.isWanted();
    this.wasWanted = wanted;
    if (wanted) {
      this.schedule(0);
    } else {
      this.done = new WeakMap();
      closeGrammarMenu();
    }
    const hasMarks = key.getState(view.state) !== DecorationSet.empty;
    if (!wanted && hasMarks) this.dispatch({ clear: true });
  }

  private dispatch(meta: GrammarMeta) {
    const { view } = this;
    view.dispatch(view.state.tr.setMeta(key, meta).setMeta("addToHistory", false));
  }

  private schedule(delay: number) {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.reconcile(), delay);
  }

  private reconcile() {
    const { view } = this;
    if (view.isDestroyed || !this.isWanted()) return;
    // Redrawing under an input method can break the text being composed sometimes
    if (view.composing) {
      this.schedule(CHECK_DELAY_MS);
      return;
    }
    const version = grammarClient.version();
    const { doc } = view.state;
    const set = key.getState(view.state) ?? DecorationSet.empty;
    const updates: BlockUpdate[] = [];
    const unknown = new Set<string>();

    doc.descendants((node, pos) => {
      if (!node.isTextblock) return true;
      const from = pos + 1;
      const to = pos + 1 + node.content.size;
      const record = this.done.get(node);
      if (
        record?.version === version &&
        (record.count === 0 || set.find(from, to).length === record.count)
      ) {
        return false;
      }
      if (node.type.spec.code) {
        this.done.set(node, { version, count: 0 });
        const update = { from, to, ranges: [], ignored: [] };
        if (!sameDecorations(set, update)) updates.push(update);
        return false;
      }
      const text = grammarText(node);
      const found = grammarClient.lookup(text);
      if (!found) {
        unknown.add(text);
        return false;
      }
      const ranges: GrammarLint[] = [];
      const ignored: GrammarLint[] = [];
      for (const lint of found) {
        if (lint.to > text.length) continue;
        const phrase = text.slice(lint.from, lint.to);
        if (phrase.includes(MASK)) continue;
        if (grammarClient.isPhraseIgnored(phrase)) ignored.push(lint);
        else if (!grammarClient.isIgnored(lint.message)) ranges.push(lint);
      }
      this.done.set(node, { version, count: ranges.length + ignored.length });
      const update = { from, to, ranges, ignored };
      if (!sameDecorations(set, update)) updates.push(update);
      return false;
    });

    if (updates.length > 0) this.dispatch({ updates });
    if (unknown.size > 0) void grammarClient.check([...unknown]);
  }
}

function targetAt(view: EditorView, pos: number, ignored: boolean): GrammarTarget | null {
  const set = key.getState(view.state);
  const decoration = set?.find(pos, pos, (spec) =>
    ignored ? spec.grammarIgnored === true : spec.grammar === true,
  )[0];
  if (!decoration) return null;
  const { from, to } = decoration;
  return {
    from,
    to,
    text: view.state.doc.textBetween(from, to),
    lint: decoration.spec.lint as GrammarLint,
    ignored,
  };
}

export const grammarCheck = Extension.create({
  name: "grammar",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, set) => {
            const meta = tr.getMeta(key) as GrammarMeta | undefined;
            if (meta && "clear" in meta) return DecorationSet.empty;
            const mapped = tr.docChanged ? set.map(tr.mapping, tr.doc) : set;
            if (meta && "updates" in meta) return applyUpdates(mapped, tr.doc, meta.updates);
            return mapped;
          },
        },
        view: (view) => new GrammarView(view),
        props: {
          decorations: (state) => key.getState(state),
          handleDOMEvents: {
            contextmenu: (view, event) => {
              if (!view.editable) return false;
              const host = event.target as HTMLElement | null;
              const error = host?.closest?.(".grammar-error");
              const element = error ?? host?.closest?.(".grammar-ignored");
              if (!element) return false;
              const target = targetAt(view, view.posAtDOM(element, 0), !error);
              if (!target) return false;
              event.preventDefault();
              openGrammarMenu(view, target, event.clientX, event.clientY);
              return true;
            },
          },
        },
      }),
    ];
  },
});
