import type { PmNode } from "../lib/types";
import { cleanKind } from "./model";

function inlineText(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const node = value as { type?: string; text?: string; content?: unknown[] };
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  return Array.isArray(node.content) ? node.content.map(inlineText).join("") : "";
}

function isHeading(block: unknown): boolean {
  if (!block || typeof block !== "object") return false;
  const node = block as { type?: string; attrs?: { kind?: unknown }; content?: unknown[] };
  if (node.type !== "screenplayLine" || cleanKind(node.attrs?.kind) !== "sceneHeading")
    return false;
  return inlineText(node).trim().length > 0;
}

export function splitScreenplayAtHeadings(doc: PmNode): PmNode[] | null {
  const blocks = (doc as { content?: unknown }).content;
  if (!Array.isArray(blocks)) return null;
  const starts: number[] = [];
  blocks.forEach((block, index) => {
    if (isHeading(block)) starts.push(index);
  });
  if (starts.length < 2) return null;
  const parts: PmNode[] = [];
  for (let at = 0; at < starts.length; at += 1) {
    const start = at === 0 ? 0 : starts[at]!;
    const end = starts[at + 1] ?? blocks.length;
    parts.push({ ...doc, content: blocks.slice(start, end) } as PmNode);
  }
  return parts;
}
