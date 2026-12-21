import { beforeEach, describe, expect, it, vi } from "vitest";

const meta = vi.hoisted(() => ({
  values: new Map<string, string | null>(),
  create: vi.fn(async (_title: string) => ({ id: "new1" })),
}));

vi.mock("../lib/api", () => ({
  project: {
    getMeta: vi.fn(async (key: string) => meta.values.get(key) ?? null),
    setMeta: vi.fn(async (key: string, value: string) => {
      meta.values.set(key, value);
      return true;
    }),
  },
  books: {
    create: meta.create,
  },
}));

import {
  cleanFormat,
  createBook,
  DEFAULT_FORMAT_KEY,
  FORMAT_KEY,
  loadBookFormat,
  loadDefaultBookFormat,
  parseFormats,
  saveBookFormat,
  saveDefaultBookFormat,
} from "./bookFormat";
import { useProject } from "../state/project";

beforeEach(() => {
  meta.values.clear();
  meta.create.mockClear();
  useProject.setState({ status: { open: true, name: "Test", path: null, dirty: false } });
});

describe("book format", () => {
  it("reads missing and damaged values as prose", () => {
    expect(cleanFormat(undefined)).toBe("prose");
    expect(cleanFormat("screenplay")).toBe("screenplay");
    expect(parseFormats(null)).toEqual({});
    expect(parseFormats("not json")).toEqual({});
    expect(parseFormats("[]")).toEqual({});
    expect(parseFormats('{"b1":"screenplay","b2":"other","b3":"prose"}')).toEqual({
      b1: "screenplay",
      b3: "prose",
    });
  });

  it("defaults a book without a stored format to prose", async () => {
    expect(await loadBookFormat("b1")).toBe("prose");
    await expect(saveBookFormat("b1", "screenplay")).resolves.toBeUndefined();
    expect(await loadBookFormat("b1")).toBe("screenplay");
    expect(JSON.parse(meta.values.get(FORMAT_KEY)!)).toEqual({ b1: "screenplay" });
  });

  it("keeps the other books when one changes", async () => {
    await saveBookFormat("b1", "screenplay");
    await saveBookFormat("b2", "prose");
    expect(JSON.parse(meta.values.get(FORMAT_KEY)!)).toEqual({
      b1: "screenplay",
      b2: "prose",
    });
    expect(await loadBookFormat("b3")).toBe("prose");
  });

  it("stores and reads the project default format", async () => {
    expect(await loadDefaultBookFormat()).toBe("prose");
    await expect(saveDefaultBookFormat("screenplay")).resolves.toBeUndefined();
    expect(await loadDefaultBookFormat()).toBe("screenplay");
    expect(meta.values.get(DEFAULT_FORMAT_KEY)).toBe("screenplay");
  });

  it("gives a new book without a chosen format the project default", async () => {
    await saveDefaultBookFormat("screenplay");
    const made = await createBook("Film");
    expect(made).toEqual({ id: "new1" });
    expect(meta.create).toHaveBeenCalledWith("Film");
    expect(JSON.parse(meta.values.get(FORMAT_KEY)!)).toEqual({ new1: "screenplay" });
    expect(await loadBookFormat("new1")).toBe("screenplay");
  });

  it("uses the chosen format over the project default", async () => {
    await saveDefaultBookFormat("screenplay");
    await createBook("Novel", "prose");
    expect(await loadBookFormat("new1")).toBe("prose");
  });
});
