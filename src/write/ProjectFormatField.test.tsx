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

import { DEFAULT_FORMAT_KEY } from "./bookFormat";
import { ProjectFormatField } from "./BookFormatField";
import { useProject } from "../state/project";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("project default format field", () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    meta.values.clear();
    useProject.setState({ status: { open: true, name: "Test", path: null, dirty: false } });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("loads and saves the default format for new books", async () => {
    meta.values.set(DEFAULT_FORMAT_KEY, "screenplay");
    await act(async () => {
      root.render(<ProjectFormatField />);
      await Promise.resolve();
    });
    expect(host.textContent).toContain("Default format for new books");
    expect(host.textContent).toContain("New books use this format unless you choose another one.");
    const select = host.querySelector("select")!;
    expect(select.value).toBe("screenplay");
    await act(async () => {
      select.value = "prose";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });
    expect(select.value).toBe("prose");
    expect(meta.values.get(DEFAULT_FORMAT_KEY)).toBe("prose");
  });
});
