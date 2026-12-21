import type { PmNode } from "../lib/types";
import { cleanKind, sceneHeadingPrefix } from "./model";

function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function inlineText(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const value = node as { type?: string; text?: string; content?: unknown[] };
  if (value.type === "text") return value.text ?? "";
  if (value.type === "hardBreak") return "\n";
  return Array.isArray(value.content) ? value.content.map(inlineText).join("") : "";
}

export function firstSceneHeading(doc: PmNode): string | null {
  const content = (doc as { content?: unknown }).content;
  if (!Array.isArray(content)) return null;
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const node = block as { type?: string; attrs?: { kind?: unknown }; content?: unknown[] };
    if (node.type !== "screenplayLine" || cleanKind(node.attrs?.kind) !== "sceneHeading") continue;
    const heading = tidy(inlineText(node));
    if (heading) return heading;
  }
  return null;
}

export function sceneNameFromHeading(heading: string, includeIntExt: boolean): string | null {
  const clean = tidy(heading);
  if (!clean) return null;
  if (includeIntExt) return clean;
  const prefix = sceneHeadingPrefix(clean);
  const name = tidy(prefix ? clean.slice(prefix.length) : clean);
  return name || null;
}
