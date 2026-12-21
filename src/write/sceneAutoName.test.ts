import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  stats: vi.fn(async () => ({
    words: 0,
    writtenToday: 0,
    days: [],
  })),
}));

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    nodes: {
      ...actual.nodes,
      update: mocks.update,
      stats: mocks.stats,
    },
  };
});

vi.mock("./bookFormat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./bookFormat")>();
  return { ...actual, loadBookFormat: vi.fn(async () => "screenplay") };
});

import { DEFAULT_SETTINGS } from "../lib/settings";
import { useSettings } from "../state/settings";
import { saveSceneContent, renameNode, useWrite, writeNode } from "./store";
import { indexTree } from "./tree";
import type { NodeMeta } from "../lib/types";

function scene(title = "Scene 1"): NodeMeta {
  return {
    id: "s1",
    bookId: "b1",
    parentId: "ch1",
    kind: "scene",
    title,
    position: 0,
    status: "draft",
    povPageId: null,
    locationPageId: null,
    synopsis: "",
    wordCount: 0,
    targetWords: 0,
    storyDate: "",
    titleAuto: true,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    deletedAt: null,
  };
}

function content(kind: string, text: string) {
  return {
    type: "doc",
    content: [
      {
        type: "screenplayLine",
        attrs: { kind },
        ...(text ? { content: [{ type: "text", text }] } : {}),
      },
    ],
  } as never;
}

function setUp(node: NodeMeta = scene()) {
  useWrite.setState({
    books: [],
    bookId: "b1",
    ready: true,
    base: [node],
    index: indexTree([node]),
    collapsed: new Set(),
    stats: null,
    undo: null,
  });
}

beforeEach(() => {
  mocks.update.mockReset();
  mocks.update.mockImplementation(async (id: string, patch: Record<string, unknown>) => {
    const current = useWrite.getState().base.find((node) => node.id === id) ?? scene();
    const next: NodeMeta = {
      ...current,
      ...(patch.title !== undefined ? { title: String(patch.title) } : {}),
      ...(patch.titleAuto !== undefined
        ? { titleAuto: Boolean(patch.titleAuto) }
        : patch.title !== undefined
          ? { titleAuto: false }
          : {}),
    };
    return next;
  });
  useSettings.setState({ settings: structuredClone(DEFAULT_SETTINGS) });
  setUp();
});

describe("scene auto naming in the store", () => {
  it("names a scene from its first scene heading and updates when the heading changes", async () => {
    await saveSceneContent("s1", content("sceneHeading", "INT. KITCHEN - DAY"));
    expect(mocks.update).toHaveBeenLastCalledWith(
      "s1",
      expect.objectContaining({ title: "KITCHEN - DAY", titleAuto: true }),
    );
    expect(useWrite.getState().index.byId.get("s1")?.title).toBe("KITCHEN - DAY");

    await saveSceneContent("s1", content("sceneHeading", "EXT. STREET - NIGHT"));
    expect(mocks.update).toHaveBeenLastCalledWith(
      "s1",
      expect.objectContaining({ title: "STREET - NIGHT", titleAuto: true }),
    );
    expect(useWrite.getState().index.byId.get("s1")?.title).toBe("STREET - NIGHT");
  });

  it("keeps INT./EXT. when the sub-setting is on", async () => {
    useSettings.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        screenplay: { ...DEFAULT_SETTINGS.screenplay, includeIntExt: true },
      },
    });
    await saveSceneContent("s1", content("sceneHeading", "INT. KITCHEN - DAY"));
    expect(mocks.update).toHaveBeenLastCalledWith(
      "s1",
      expect.objectContaining({ title: "INT. KITCHEN - DAY", titleAuto: true }),
    );
  });

  it("does not name scenes when the main setting is off", async () => {
    useSettings.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        screenplay: { ...DEFAULT_SETTINGS.screenplay, autoNameScenes: false },
      },
    });
    await saveSceneContent("s1", content("sceneHeading", "INT. KITCHEN - DAY"));
    const patch = mocks.update.mock.calls.at(-1)?.[1] as Record<string, unknown>;
    expect(patch.title).toBeUndefined();
    expect(useWrite.getState().index.byId.get("s1")?.title).toBe("Scene 1");
  });

  it("keeps the default name when there is no scene heading yet", async () => {
    await saveSceneContent("s1", content("action", "A quiet room."));
    const patch = mocks.update.mock.calls.at(-1)?.[1] as Record<string, unknown>;
    expect(patch.title).toBeUndefined();
    expect(useWrite.getState().index.byId.get("s1")?.title).toBe("Scene 1");
  });

  it("does not overwrite a scene renamed by hand", async () => {
    await renameNode("s1", "My Kitchen");
    expect(useWrite.getState().index.byId.get("s1")?.title).toBe("My Kitchen");

    await saveSceneContent("s1", content("sceneHeading", "INT. OTHER ROOM - DAY"));
    const patch = mocks.update.mock.calls.at(-1)?.[1] as Record<string, unknown>;
    expect(patch.title).toBeUndefined();
    expect(useWrite.getState().index.byId.get("s1")?.title).toBe("My Kitchen");
  });

  it("treats a direct title update without titleAuto as a manual rename", async () => {
    await writeNode("s1", { title: "Hand named" });
    await saveSceneContent("s1", content("sceneHeading", "EXT. PARK - DAY"));
    const patch = mocks.update.mock.calls.at(-1)?.[1] as Record<string, unknown>;
    expect(patch.title).toBeUndefined();
    expect(useWrite.getState().index.byId.get("s1")?.title).toBe("Hand named");
  });
});
