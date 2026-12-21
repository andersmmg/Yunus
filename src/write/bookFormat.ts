import * as api from "../lib/api";
import { useProject } from "../state/project";

export const FORMATS = ["prose", "screenplay"] as const;
export type BookFormat = (typeof FORMATS)[number];

export const FORMAT_KEY = "books.format";

export const DEFAULT_FORMAT_KEY = "books.defaultFormat";

export function isBookFormat(value: unknown): value is BookFormat {
  return value === "prose" || value === "screenplay";
}

export function cleanFormat(value: unknown): BookFormat {
  return value === "screenplay" ? "screenplay" : "prose";
}

export function parseFormats(stored: string | null | undefined): Record<string, BookFormat> {
  if (!stored) return {};
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, BookFormat> = {};
    for (const [bookId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (isBookFormat(value)) out[bookId] = value;
    }
    return out;
  } catch {
    return {};
  }
}

const hasProject = () => useProject.getState().status.open;

const known = new Map<string, BookFormat>();

export function knownBookFormat(bookId: string | null | undefined): BookFormat | null {
  return bookId ? (known.get(bookId) ?? null) : null;
}

export function rememberBookFormat(bookId: string, format: BookFormat): void {
  known.set(bookId, cleanFormat(format));
}

export async function loadBookFormat(bookId: string): Promise<BookFormat> {
  if (!hasProject()) return "prose";
  const formats = parseFormats(await api.project.getMeta(FORMAT_KEY));
  const format = cleanFormat(formats[bookId]);
  rememberBookFormat(bookId, format);
  return format;
}

export async function loadDefaultBookFormat(): Promise<BookFormat> {
  if (!hasProject()) return "prose";
  try {
    return cleanFormat(await api.project.getMeta(DEFAULT_FORMAT_KEY));
  } catch {
    return "prose";
  }
}

export async function saveDefaultBookFormat(format: BookFormat): Promise<void> {
  await api.project.setMeta(DEFAULT_FORMAT_KEY, cleanFormat(format));
}

export async function createBook(title: string, format?: BookFormat): Promise<{ id: string }> {
  const chosen = format ?? (await loadDefaultBookFormat());
  const made = await api.books.create(title);
  await saveBookFormat(made.id, chosen);
  return made;
}

let queue: Promise<unknown> = Promise.resolve();

export function saveBookFormat(bookId: string, format: BookFormat): Promise<void> {
  rememberBookFormat(bookId, format);
  const work = async () => {
    const all = parseFormats(await api.project.getMeta(FORMAT_KEY));
    all[bookId] = cleanFormat(format);
    await api.project.setMeta(FORMAT_KEY, JSON.stringify(all));
  };
  const result = queue.then(work, work);
  queue = result.catch(() => {});
  return result;
}
