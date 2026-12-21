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
import { promptNewBook } from "./NewBookDialog";
import { DialogHost } from "../shell/dialogs";
import { useProject } from "../state/project";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function choose(select: HTMLSelectElement, value: string) {
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("new book dialog", () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    meta.values.clear();
    useProject.setState({ status: { open: true, name: "Test", path: null, dirty: false } });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<DialogHost />));
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("opens on the project default format and returns the chosen format", async () => {
    meta.values.set(DEFAULT_FORMAT_KEY, "screenplay");
    let pending!: Promise<Awaited<ReturnType<typeof promptNewBook>>>;
    await act(async () => {
      pending = promptNewBook();
      await Promise.resolve();
    });
    const title = document.querySelector<HTMLInputElement>(".dialog input")!;
    const format = document.querySelector<HTMLSelectElement>(".dialog select")!;
    expect(format.value).toBe("screenplay");
    await act(async () => {
      typeInto(title, "The Film");
      choose(format, "prose");
    });
    const create = [...document.querySelectorAll<HTMLButtonElement>(".dialog button")].find(
      (button) => button.textContent === "Create",
    )!;
    await act(async () => {
      create.click();
      await pending;
    });
    await expect(pending).resolves.toEqual({
      title: "The Film",
      action: "create",
      format: "prose",
    });
  });

  it("uses a format given by the opener and sends it to the planner", async () => {
    let pending!: Promise<Awaited<ReturnType<typeof promptNewBook>>>;
    await act(async () => {
      pending = promptNewBook({ format: "screenplay" });
      await Promise.resolve();
    });
    const title = document.querySelector<HTMLInputElement>(".dialog input")!;
    const format = document.querySelector<HTMLSelectElement>(".dialog select")!;
    expect(format.value).toBe("screenplay");
    await act(async () => typeInto(title, "The Film"));
    const plan = [...document.querySelectorAll<HTMLButtonElement>(".dialog button")].find(
      (button) => button.textContent === "Plan a story…",
    )!;
    await act(async () => {
      plan.click();
      await pending;
    });
    await expect(pending).resolves.toEqual({
      title: "The Film",
      action: "plan",
      format: "screenplay",
    });
  });
});
