import { Extension } from "@tiptap/core";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import { estimateScreenplayPages } from "./pages";

const readPagesKey = new PluginKey<DecorationSet>("screenplayReadPages");

export function screenplayPageDecorations(doc: ProseNode): DecorationSet {
  const { breaks } = estimateScreenplayPages(doc);
  if (breaks.length === 0) return DecorationSet.empty;
  return DecorationSet.create(
    doc,
    breaks.map((pageBreak) =>
      Decoration.node(pageBreak.from, pageBreak.to, {
        class: "screenplay-page-break",
        "data-screenplay-page": String(pageBreak.page),
      }),
    ),
  );
}

export function screenplayPageBreakMarks(): Extension {
  return Extension.create({
    name: "screenplayPageBreakMarks",
    addProseMirrorPlugins() {
      return [
        new Plugin<DecorationSet>({
          key: readPagesKey,
          state: {
            init: (_config, state) => screenplayPageDecorations(state.doc),
            apply: (tr, previous, _oldState, state) =>
              tr.docChanged ? screenplayPageDecorations(state.doc) : previous,
          },
          props: {
            decorations: (state) => readPagesKey.getState(state) ?? DecorationSet.empty,
          },
        }),
      ];
    },
  });
}
