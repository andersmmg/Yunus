import { act, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ format: "screenplay" as "prose" | "screenplay" | null }));

vi.mock("./useBookFormat", () => ({ useBookFormat: () => mocks.format }));
vi.mock("./store", () => ({
  useWrite: (selector: (state: unknown) => unknown) =>
    selector({ index: { byId: new Map() }, bookId: "b1" }),
  useLive: (selector: (state: unknown) => unknown) => selector({ sceneId: null, words: 0 }),
}));
vi.mock("./threadData", () => ({
  useThreadData: () => ({ threads: [], links: [], setLink: () => {} }),
  addThread: async () => null,
}));
vi.mock("./api", () => ({
  nodes: { cast: async () => [], setCast: async () => {} },
  sceneMentions: async () => [],
}));
vi.mock("../facts", () => ({
  useDateContext: () => ({ eras: [], calendar: null }),
  WhosHere: () => null,
}));
vi.mock("../writingStyles/SceneStyleField", () => ({ SceneStyleField: () => null }));
vi.mock("../state/project", () => ({
  useTitles: (selector: (state: unknown) => unknown) =>
    selector({ entries: [], byId: new Map() }),
}));
vi.mock("../state/nav", () => ({
  useNav: (selector: (state: unknown) => unknown) => selector({ go: () => {} }),
}));

import type { Node } from "../lib/types";
import { DetailsPanel } from "./DetailsPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const node: Node = {
  id: "s1",
  bookId: "b1",
  parentId: null,
  kind: "scene",
  title: "Scene",
  position: 0,
  status: "draft",
  povPageId: null,
  locationPageId: null,
  synopsis: "",
  wordCount: 0,
  targetWords: 0,
  storyDate: "",
  createdAt: "",
  updatedAt: "",
  deletedAt: null,
  content: { type: "doc" },
  notes: "",
};

describe("scene details panel", () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    mocks.format = "screenplay";
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  async function render() {
    await act(async () => {
      root.render(
        <DetailsPanel
          node={node}
          notesRef={{ current: "" } as RefObject<string>}
          patch={() => {}}
        />,
      );
      await Promise.resolve();
    });
  }

  it("hides only Point of view for a screenplay book", async () => {
    await render();
    expect(host.textContent).not.toContain("Point of view");
    for (const kept of ["Status", "Location", "Cast", "Synopsis", "In this scene"]) {
      expect(host.textContent).toContain(kept);
    }
  });

  it("keeps Point of view for a prose book", async () => {
    mocks.format = "prose";
    await render();
    expect(host.textContent).toContain("Point of view");
    expect(host.textContent).toContain("Location");
  });

  it("does not show Point of view before the format is known", async () => {
    mocks.format = null;
    await render();
    expect(host.textContent).not.toContain("Point of view");
    expect(host.textContent).toContain("Location");
  });
});
