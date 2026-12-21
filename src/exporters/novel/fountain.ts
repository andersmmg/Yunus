/** A screenplay scene or book as Fountain text. */

import {
  docToFountain,
  formatFountainTitlePage,
  titlePageFieldsForBook,
} from "../../screenplay/fountain";
import type { Node } from "../../lib/types";
import { childrenByParent } from "../scope";
import type { ExportInput } from "../types";
import { utf8 } from "../util";

export function scenesInOrder(nodes: Node[]): Node[] {
  const children = childrenByParent(nodes);
  const out: Node[] = [];
  const seen = new Set<string>();
  const visit = (parentId: string | null) => {
    for (const node of children.get(parentId) ?? []) {
      if (node.kind === "scene") {
        seen.add(node.id);
        out.push(node);
      } else visit(node.id);
    }
  };
  visit(null);
  for (const node of nodes) {
    if (node.kind === "scene" && !seen.has(node.id)) out.push(node);
  }
  return out;
}

export function exportFountain(input: ExportInput): Uint8Array {
  const scenes = scenesInOrder(input.snapshot.nodes);
  const script = scenes.map((scene) => docToFountain(scene.content)).join("\n\n");
  const titlePage =
    input.options.scope === "scene"
      ? ""
      : formatFountainTitlePage(titlePageFieldsForBook(input.snapshot.books[0]));
  const text = [titlePage, script].filter(Boolean).join("\n\n");
  return utf8(text ? `${text}\n` : "");
}
