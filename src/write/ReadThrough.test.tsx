import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_SETTINGS } from "../lib/settings";
import { useSettings } from "../state/settings";
import { ReadThrough } from "./ReadThrough";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface MockChapter {
  id: string;
  title: string;
  kind: string;
  bookId: string;
}
interface MockScene {
  id: string;
  title: string;
  kind: string;
  wordCount: number;
  updatedAt: string;
}
interface MockIndex {
  byId: Map<string, MockChapter>;
  chapter: MockChapter | null;
  scenes: MockScene[];
}
interface MockNode extends MockScene {
  content: { type: string; content: unknown[] };
}
interface EditorProps {
  variant?: string;
  docKey: string;
  extensions?: unknown[];
}

const mocks = vi.hoisted(() => ({
  format: "prose" as "prose" | "screenplay" | null,
  editors: [] as EditorProps[],
  openScene: vi.fn(),
  index: { byId: new Map(), chapter: null, scenes: [] } as MockIndex,
  node: null as MockNode | null,
}));

vi.mock("./store", () => ({
  useWrite: (selector: (state: { index: MockIndex }) => unknown) =>
    selector({ index: mocks.index }),
  loadScene: async () => mocks.node,
  newScene: async () => {},
  openScene: mocks.openScene,
  openSceneAt: () => {},
}));
vi.mock("./useBookFormat", () => ({ useBookFormat: () => mocks.format }));
vi.mock("./shared", () => ({ useNodePatcher: () => ({ patch: () => {} }) }));
vi.mock("./SceneEditor", () => ({
  nameHighlightForScene: () => ({}),
  useNameHighlightSync: () => {},
}));
vi.mock("./tree", () => ({
  chapterOf: (index: MockIndex) => index.chapter,
  childrenOf: (index: MockIndex) => index.scenes,
  displayTitle: (node: { title: string }) => node.title,
}));
vi.mock("./WriteStatus", () => ({ wordsText: (words: number) => `${words} words` }));
vi.mock("../editor", () => ({
  RichEditor: (props: EditorProps) => {
    mocks.editors.push(props);
    return <div className="mock-editor" data-variant={props.variant} data-doc-key={props.docKey} />;
  },
}));

beforeEach(() => {
  mocks.format = "prose";
  mocks.editors = [];
  mocks.openScene.mockClear();
  useSettings.setState({ settings: DEFAULT_SETTINGS });
  const chapter = { id: "c1", title: "Chapter One", kind: "chapter", bookId: "b1" };
  const scene = {
    id: "s1",
    title: "Scene 1",
    kind: "scene",
    wordCount: 12,
    updatedAt: "1",
  };
  mocks.index = { byId: new Map([["c1", chapter]]), chapter, scenes: [scene] };
  mocks.node = {
    ...scene,
    content: {
      type: "doc",
      content: [
        {
          type: "screenplayLine",
          attrs: { kind: "sceneHeading" },
          content: [{ type: "text", text: "INT. HOME — DAY" }],
        },
      ],
    },
  };
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  document.body.innerHTML = "";
});

async function show(nodeId?: string) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<ReadThrough nodeId={nodeId} />);
    for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

describe("ReadThrough", () => {
  it("shows a screenplay book on the screenplay page and keeps the chapter controls", async () => {
    mocks.format = "screenplay";
    const view = await show("s1");
    const scroller = view.host.querySelector(".write-scroll")!;
    const page = view.host.querySelector(".write-page.read-page")!;
    expect(scroller.classList.contains("is-screenplay")).toBe(true);
    expect(page.classList.contains("is-screenplay")).toBe(true);
    expect(view.host.querySelector<HTMLTextAreaElement>(".read-chapter-title")!.value).toBe(
      "Chapter One",
    );
    expect(view.host.querySelector(".read-scene-title")!.textContent).toBe("Scene 1");
    expect(view.host.querySelector(".read-scene-words")!.textContent).toBe("12 words");
    expect(mocks.editors.at(-1)?.variant).toBe("screenplay");
    expect(mocks.editors.at(-1)?.docKey).toContain("screenplay");
    act(() => view.host.querySelector<HTMLButtonElement>(".read-scene-title")!.click());
    expect(mocks.openScene).toHaveBeenCalledWith("s1");
    view.unmount();
  });

  it("shows the screenplay page count and adds page break marks in the chapter view", async () => {
    mocks.format = "screenplay";
    mocks.node = {
      ...mocks.node!,
      content: {
        type: "doc",
        content: Array.from({ length: 30 }, (_, index) => ({
          type: "screenplayLine",
          attrs: { kind: "action" },
          content: [{ type: "text", text: `Action ${index + 1}.` }],
        })),
      },
    };
    const view = await show("s1");
    expect(view.host.querySelector(".read-scene-pages")!.textContent).toBe("About 2 pages");
    const extensions = mocks.editors.at(-1)?.extensions ?? [];
    expect(
      extensions.some(
        (extension) => (extension as { name?: string }).name === "screenplayPageBreakMarks",
      ),
    ).toBe(true);
    view.unmount();
  });

  it("adds the writing font class on the chapter read page when the setting is on", async () => {
    mocks.format = "screenplay";
    const view = await show("s1");
    const page = view.host.querySelector(".write-page.read-page")!;
    expect(page.classList.contains("is-writing-font")).toBe(false);
    act(() =>
      useSettings.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          screenplay: { ...DEFAULT_SETTINGS.screenplay, useWritingFont: true },
        },
      }),
    );
    expect(page.classList.contains("is-writing-font")).toBe(true);
    view.unmount();
  });

  it("leaves prose books on the manuscript page", async () => {
    const view = await show("s1");
    expect(view.host.querySelector(".write-scroll")!.classList.contains("is-screenplay")).toBe(
      false,
    );
    expect(
      view.host.querySelector(".write-page.read-page")!.classList.contains("is-screenplay"),
    ).toBe(false);
    expect(mocks.editors.at(-1)?.variant).toBe("manuscript");
    view.unmount();
  });

  it("waits for the book format before showing the page", async () => {
    mocks.format = null;
    const view = await show("s1");
    expect(view.host.querySelector(".write-loading")).not.toBeNull();
    expect(view.host.querySelector(".read-page")).toBeNull();
    view.unmount();
  });
});
