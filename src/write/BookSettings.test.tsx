import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const meta = vi.hoisted(() => ({ values: new Map<string, string | null>() }));

vi.mock("../lib/api", () => ({
  project: {
    getMeta: vi.fn(async (key: string) => meta.values.get(key) ?? null),
    setMeta: vi.fn(async (key: string, value: string) => {
      meta.values.set(key, value);
      return true;
    }),
  },
}));
vi.mock("./api", () => ({
  books: {
    update: vi.fn(async () => ({})),
  },
}));
vi.mock("./store", () => ({
  deleteBook: vi.fn(async () => {}),
  useWrite: {
    getState: () => ({ books: [book], bookId: book.id }),
  },
}));
vi.mock("./CoverEditor", () => ({
  CoverPreview: () => null,
  editCover: vi.fn(async () => null),
}));
vi.mock("../shell/ColorPicker", () => ({ ColorPicker: () => null }));
vi.mock("../writingStyles/BookStyleField", () => ({
  BookStyleField: () => null,
}));
vi.mock("./BookVoiceField", () => ({
  BookVoiceField: () => <div data-testid="book-voice">Point of view Tense</div>,
}));

import * as writeApi from "./api";
import type { Book } from "../lib/types";
import { FORMAT_KEY } from "./bookFormat";
import { openBookSettings } from "./BookSettings";
import { DialogHost } from "../shell/dialogs";
import { useProject } from "../state/project";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const book: Book = {
  id: "b1",
  title: "Draft",
  subtitle: "",
  author: "",
  copyright: "",
  position: 0,
  targetWords: 0,
  createdAt: "",
  updatedAt: "",
  deletedAt: null,
  publishing: {},
  coverColor: "",
};

describe("book settings format fields", () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    meta.values.clear();
    useProject.setState({
      status: { open: true, name: "Test", path: null, dirty: false },
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<DialogHost />));
  });

  afterEach(async () => {
    const cancel = [...document.querySelectorAll<HTMLButtonElement>(".dialog button")].find(
      (button) => button.textContent === "Cancel",
    );
    if (cancel) {
      await act(async () => {
        cancel.click();
        await Promise.resolve();
      });
    }
    act(() => root.unmount());
    host.remove();
  });

  async function open(target = book) {
    await act(async () => {
      void openBookSettings(target);
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
    });
  }

  function button(text: string): HTMLButtonElement | null {
    return (
      [...document.querySelectorAll<HTMLButtonElement>("button")].find(
        (item) => item.textContent?.trim() === text,
      ) ?? null
    );
  }

  it("hides point of view and tense for a screenplay book and keeps Format", async () => {
    meta.values.set(FORMAT_KEY, JSON.stringify({ b1: "screenplay" }));
    await open();
    expect(document.body.querySelector('[data-testid="book-voice"]')).toBeNull();
    expect(document.body.textContent).not.toContain("Point of view");
    expect(document.body.textContent).not.toContain("Tense");
    expect(document.body.textContent).toContain("Format");
    const metadataButton = button("Fountain metadata…");
    expect(metadataButton).not.toBeNull();
    const metadataRow = document.body.querySelector(".book-settings-fields .book-format-meta-row");
    expect(metadataRow).not.toBeNull();
    expect(metadataRow?.contains(metadataButton!)).toBe(true);
    const formatRow = document.body.querySelector(".book-settings-fields .book-format-row");
    expect(formatRow?.contains(metadataButton!)).toBe(false);
  });

  it("shows point of view and tense for a prose book", async () => {
    meta.values.set(FORMAT_KEY, JSON.stringify({ b1: "prose" }));
    await open();
    expect(document.body.querySelector('[data-testid="book-voice"]')).not.toBeNull();
    expect(button("Fountain metadata…")).toBeNull();
  });

  it("puts the cover on the left and the text fields on the right", async () => {
    meta.values.set(FORMAT_KEY, JSON.stringify({ b1: "prose" }));
    await open();
    const cover = document.body.querySelector(".book-settings-cover")!;
    const fields = document.body.querySelector(".book-settings-fields")!;
    expect(cover.textContent).toContain("Cover picture");
    expect(cover.textContent).toContain("Cover color");
    expect(fields.textContent).toContain("Title");
    expect(fields.textContent).toContain("Subtitle");
    expect(fields.textContent).not.toContain("Cover picture");
    expect(fields.textContent).not.toContain("Cover color");
    expect(cover.querySelector('select[aria-label="Format"]')).toBeNull();
    const formatRow = fields.querySelector(".book-format-row");
    expect(formatRow).not.toBeNull();
    expect(formatRow?.querySelector('select[aria-label="Format"]')).not.toBeNull();
    const targetField = [...fields.querySelectorAll("label.field")].find((label) =>
      label.textContent?.includes("Target words"),
    );
    expect(formatRow?.contains(targetField!)).toBe(true);
  });

  it("edits the Fountain metadata lines and saves them with the book", async () => {
    meta.values.set(FORMAT_KEY, JSON.stringify({ b1: "screenplay" }));
    const screenplayBook: Book = {
      ...book,
      publishing: {
        fountainTitlePage: [
          { key: "Title", value: "Old title" },
          { key: "Credit", value: "written by" },
          { key: "Contact", value: "A. Writer\nwriter@example.com" },
          { key: "Copyright", value: "© 2024 A. Writer" },
        ],
      },
    };
    await open(screenplayBook);
    await act(async () => {
      button("Fountain metadata…")!.click();
      for (let i = 0; i < 3; i += 1) await Promise.resolve();
    });
    const textarea = document.body.querySelector<HTMLTextAreaElement>(
      ".fountain-metadata textarea",
    )!;
    expect(textarea.value).toBe("Credit: written by\nContact: A. Writer\n    writer@example.com");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(
        textarea,
        "Credit: adapted by\nSource: A play\nContact: B. Writer\n    B. Street\nTitle: Ignored",
      );
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      await Promise.resolve();
    });
    const metadataForm = document.body.querySelector<HTMLFormElement>(".fountain-metadata")!;
    await act(async () => {
      metadataForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      for (let i = 0; i < 3; i += 1) await Promise.resolve();
    });
    expect(document.body.querySelector(".fountain-metadata")).toBeNull();
    const form = document.body.querySelector<HTMLFormElement>("form.book-settings")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      for (let i = 0; i < 3; i += 1) await Promise.resolve();
    });
    expect(writeApi.books.update).toHaveBeenCalledWith(
      "b1",
      expect.objectContaining({
        publishing: expect.objectContaining({
          fountainTitlePage: [
            { key: "Credit", value: "adapted by" },
            { key: "Source", value: "A play" },
            { key: "Contact", value: "B. Writer\nB. Street" },
          ],
        }),
      }),
    );
  });

  it("shows and saves the book copyright field", async () => {
    meta.values.set(FORMAT_KEY, JSON.stringify({ b1: "screenplay" }));
    await open();
    const field = [...document.body.querySelectorAll("label.field")].find((label) =>
      label.textContent?.includes("Copyright"),
    );
    expect(field).toBeTruthy();
    const input = field!.querySelector("input")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "© 2026 A. Writer");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await Promise.resolve();
    });
    const form = document.body.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      for (let i = 0; i < 3; i += 1) await Promise.resolve();
    });
    expect(writeApi.books.update).toHaveBeenCalledWith(
      "b1",
      expect.objectContaining({ copyright: "© 2026 A. Writer" }),
    );
  });

  it("hides the voice fields as soon as Format changes to screenplay", async () => {
    meta.values.set(FORMAT_KEY, JSON.stringify({ b1: "prose" }));
    await open();
    expect(document.body.querySelector('[data-testid="book-voice"]')).not.toBeNull();
    const format = document.body.querySelector<HTMLSelectElement>('select[aria-label="Format"]')!;
    await act(async () => {
      format.value = "screenplay";
      format.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });
    expect(document.body.querySelector('[data-testid="book-voice"]')).toBeNull();
    expect(button("Fountain metadata…")).not.toBeNull();
  });
});
