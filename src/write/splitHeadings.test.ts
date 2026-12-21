import { beforeEach, describe, expect, it, vi } from "vitest";

import type { NodeMeta, PmNode } from "../lib/types";

const mocks = vi.hoisted(() => ({
  format: { value: "screenplay" as "prose" | "screenplay" },
  treeNodes: [] as NodeMeta[],
  get: vi.fn(),
  splitHeadings: vi.fn(),
  mergeScene: vi.fn(),
  booksList: vi.fn(async () => [{ id: "b1", title: "Book" }]),
  tree: vi.fn(async () => mocks.treeNodes),
  stats: vi.fn(async () => ({ words: 0, writtenToday: 0, days: [] })),
  toast: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    books: { ...actual.books, list: mocks.booksList },
    nodes: {
      ...actual.nodes,
      get: mocks.get,
      tree: mocks.tree,
      stats: mocks.stats,
    },
  };
});

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    splitSceneAtHeadings: mocks.splitHeadings,
    mergeScene: mocks.mergeScene,
  };
});

vi.mock("./bookFormat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./bookFormat")>();
  return { ...actual, loadBookFormat: vi.fn(async () => mocks.format.value) };
});

vi.mock("../shell/toasts", () => ({ toast: mocks.toast }));

import { DEFAULT_SETTINGS } from "../lib/settings";
import { registerWrite } from "./commands";
import { getCommand, isEnabled } from "../shell/commands";
import { useNav } from "../state/nav";
import { useProject } from "../state/project";
import { useSettings } from "../state/settings";
import { rememberBookFormat } from "./bookFormat";
import { splitSceneAtHeadings, useWrite } from "./store";
import { indexTree } from "./tree";

function node(
  id: string,
  kind: NodeMeta["kind"],
  title: string,
  parentId: string | null,
  position: number,
): NodeMeta {
  return {
    id,
    bookId: "b1",
    parentId,
    kind,
    title,
    position,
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

function line(kind: string, text: string): PmNode {
  return { type: "screenplayLine", attrs: { kind }, content: [{ type: "text", text }] };
}

function content(): PmNode {
  return {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Before." }] },
      line("sceneHeading", "INT. ONE - DAY"),
      line("action", "First."),
      line("sceneHeading", "EXT. TWO - NIGHT"),
      line("action", "Second."),
      line("sceneHeading", "INT. THREE - DAY"),
      line("action", "Third."),
    ],
  };
}

const chapter = node("ch1", "chapter", "Chapter 1", null, 0);
const scene = node("s1", "scene", "Scene 1", "ch1", 0);
const madeOne = node("s2", "scene", "TWO - NIGHT", "ch1", 1);
const madeTwo = node("s3", "scene", "THREE - DAY", "ch1", 2);

beforeEach(() => {
  mocks.format.value = "screenplay";
  mocks.toast.mockReset();
  mocks.get.mockReset();
  mocks.splitHeadings.mockReset();
  mocks.mergeScene.mockReset();
  mocks.get.mockResolvedValue({ ...scene, notes: "", content: content() });
  mocks.splitHeadings.mockResolvedValue([madeOne, madeTwo]);
  mocks.treeNodes = [chapter, scene, madeOne, madeTwo];
  useProject.setState({ status: { open: true, name: "Project", path: null, dirty: false } });
  useNav.getState().resetLayout();
  useNav.getState().go({ view: "write", bookId: "b1", nodeId: "s1" });
  useSettings.setState({ settings: structuredClone(DEFAULT_SETTINGS) });
  rememberBookFormat("b1", "screenplay");
  useWrite.setState({
    books: [{ id: "b1", title: "Book" } as never],
    bookId: "b1",
    ready: true,
    base: [chapter, scene],
    index: indexTree([chapter, scene]),
    collapsed: new Set(),
    stats: { words: 0, writtenToday: 0, days: [] },
    undo: null,
  });
});

describe("splitting a scene by scene headings", () => {
  it("sends every part in order and names the new scenes from their headings", async () => {
    await splitSceneAtHeadings("s1");
    expect(mocks.splitHeadings).toHaveBeenCalledTimes(1);
    const [id, parts, titles] = mocks.splitHeadings.mock.calls[0]! as [string, PmNode[], string[]];
    expect(id).toBe("s1");
    expect(parts.map((part) => part.content?.map((block) => block.type))).toEqual([
      ["paragraph", "screenplayLine", "screenplayLine"],
      ["screenplayLine", "screenplayLine"],
      ["screenplayLine", "screenplayLine"],
    ]);
    expect(parts[0]!.content?.[0]).toEqual({
      type: "paragraph",
      content: [{ type: "text", text: "Before." }],
    });
    expect(titles).toEqual(["TWO - NIGHT", "THREE - DAY"]);
    expect(useWrite.getState().undo).toMatchObject({
      kind: "split",
      id: "s3",
      original: "s1",
      ids: ["s2", "s3"],
      label: "Split the scene by scene headings.",
    });
  });

  it("uses the Include INT./EXT. setting for new scene names", async () => {
    useSettings.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        screenplay: { ...DEFAULT_SETTINGS.screenplay, includeIntExt: true },
      },
    });
    await splitSceneAtHeadings("s1");
    const [, , titles] = mocks.splitHeadings.mock.calls[0]! as [string, PmNode[], string[]];
    expect(titles).toEqual(["EXT. TWO - NIGHT", "INT. THREE - DAY"]);
  });

  it("uses default scene names when automatic naming is off", async () => {
    useSettings.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        screenplay: { ...DEFAULT_SETTINGS.screenplay, autoNameScenes: false },
      },
    });
    await splitSceneAtHeadings("s1");
    const [, , titles] = mocks.splitHeadings.mock.calls[0]! as [string, PmNode[], string[]];
    expect(titles).toEqual(["Scene 2", "Scene 3"]);
  });

  it("does nothing when the scene has only one heading", async () => {
    mocks.get.mockResolvedValue({
      ...scene,
      notes: "",
      content: {
        type: "doc",
        content: [line("sceneHeading", "INT. ONE - DAY"), line("action", "Only one.")],
      },
    });
    await splitSceneAtHeadings("s1");
    expect(mocks.splitHeadings).not.toHaveBeenCalled();
    expect(useWrite.getState().undo).toBeNull();
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});

describe("the split by headings command", () => {
  it("is offered in screenplay books and hidden in prose books", () => {
    registerWrite();
    const command = getCommand("write.splitSceneAtHeadings")!;
    expect(command.menu).toBe("Edit");
    useWrite.setState({ bookId: "b1" });
    rememberBookFormat("b1", "prose");
    expect(isEnabled(command)).toBe(false);
    rememberBookFormat("b1", "screenplay");
    expect(isEnabled(command)).toBe(true);
  });
});
