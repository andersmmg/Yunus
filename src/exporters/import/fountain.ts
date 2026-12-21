/** Fountain text, pasted or from a file, as a scene or a book of scenes. */

import { t } from "../../lib/i18n";
import {
  docFromElements,
  parseFountain,
  parseFountainScenes,
  parseFountainTitlePage,
} from "../../screenplay/fountain";
import { documentProblem } from "./schemaCheck";
import {
  emptyPayload,
  type ConflictPolicy,
  type ImportProblem,
  type Normalized,
  type PayloadNode,
} from "./types";

export interface FountainImportOptions {
  mode: "scene" | "book";
  title?: string;
  bookId?: string;
  chapterId?: string;
}

export function normalizeFountain(
  text: string,
  options: FountainImportOptions,
  policy: ConflictPolicy = "skip",
): Normalized {
  const payload = emptyPayload(policy);
  const problems: ImportProblem[] = [];
  const baseTitle = options.title?.trim() || t("Untitled screenplay");
  const titlePage = parseFountainTitlePage(text);
  const keyOf = (key: string) => key.trim().toLowerCase().replace(/\s+/g, " ");
  const titleField = titlePage.fields.find((field) => keyOf(field.key) === "title")?.value ?? "";
  const author = titlePage.fields
    .filter((field) => ["author", "authors"].includes(keyOf(field.key)))
    .map((field) => field.value.trim())
    .filter(Boolean)
    .join("\n");
  const copyright = titlePage.fields
    .filter((field) => keyOf(field.key) === "copyright")
    .map((field) => field.value.trim())
    .filter(Boolean)
    .join("\n");
  const remaining = titlePage.fields.filter(
    (field) => !["title", "author", "authors", "copyright"].includes(keyOf(field.key)),
  );
  const bookTitle = titleField.trim() || baseTitle;
  const metadata = {
    ...(titleField.trim() ? { title: titleField.trim() } : {}),
    ...(author ? { author } : {}),
    ...(copyright ? { copyright } : {}),
    ...(remaining.length ? { publishing: { fountainTitlePage: remaining } } : {}),
  };
  const parsed =
    options.mode === "book"
      ? parseFountainScenes(text, bookTitle)
      : [{ title: baseTitle, elements: [], doc: docFromElements(parseFountain(text)) }];

  const nodes: PayloadNode[] = [];
  parsed.forEach((scene, index) => {
    const problem = documentProblem(scene.doc);
    if (problem) {
      problems.push({
        severity: "error",
        item: scene.title || baseTitle,
        field: "content",
        message: problem,
      });
      return;
    }
    let title = scene.title.trim();
    if (!title)
      title = parsed.length === 1 ? baseTitle : t("Scene {number}", { number: index + 1 });
    nodes.push({
      source: baseTitle,
      kind: "scene",
      title,
      content: scene.doc,
    });
  });
  if (nodes.length > 0) {
    if (options.mode === "scene") {
      const scene = { ...nodes[0]!, title: baseTitle };
      if (options.chapterId) {
        payload.books.push({
          source: baseTitle,
          ...metadata,
          intoBookId: options.bookId,
          intoParentId: options.chapterId,
          format: "screenplay",
          children: [scene],
        });
      } else if (options.bookId) {
        payload.books.push({
          source: baseTitle,
          ...metadata,
          intoBookId: options.bookId,
          format: "screenplay",
          children: [{ kind: "chapter", title: baseTitle, children: [scene] }],
        });
      } else {
        payload.books.push({
          source: baseTitle,
          ...metadata,
          title: bookTitle,
          format: "screenplay",
          children: [{ kind: "chapter", title: baseTitle, children: [scene] }],
        });
      }
    } else if (options.chapterId) {
      payload.books.push({
        source: baseTitle,
        ...metadata,
        intoBookId: options.bookId,
        intoParentId: options.chapterId,
        format: "screenplay",
        children: nodes,
      });
    } else if (options.bookId) {
      payload.books.push({
        source: baseTitle,
        ...metadata,
        intoBookId: options.bookId,
        format: "screenplay",
        children: [{ kind: "chapter", title: baseTitle, children: nodes }],
      });
    } else {
      payload.books.push({
        source: baseTitle,
        ...metadata,
        title: bookTitle,
        format: "screenplay",
        children: [{ kind: "chapter", title: baseTitle, children: nodes }],
      });
    }
  }
  return { payload, problems };
}
