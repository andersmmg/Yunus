import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const meta = vi.hoisted(() => ({ values: new Map<string, string | null>() }));

vi.mock("../lib/api", () => ({
  project: {
    getMeta: vi.fn(async (key: string) => meta.values.get(key) ?? null),
  },
}));
vi.mock("../ai/enabled", () => ({ useAiEnabled: () => false }));

import { useProject } from "../state/project";
import { VOICE_KEY } from "./bookVoice";
import { BookVoiceField } from "./BookVoiceField";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GUIDE_KEY = "writingStyles.guide";

describe("book voice fields", () => {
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

  async function show() {
    await act(async () => {
      root.render(<BookVoiceField bookId="b1" />);
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    });
    return [...document.querySelectorAll<HTMLSelectElement>(".book-voice select")];
  }

  it("names the project's point of view and tense in the empty choices", async () => {
    meta.values.set(
      GUIDE_KEY,
      JSON.stringify({ project: { pov: "Third person", tense: "Present tense" } }),
    );
    meta.values.set(VOICE_KEY, JSON.stringify({}));
    const selects = await show();
    expect(selects).toHaveLength(2);
    expect(selects[0]!.options[0]!.textContent).toBe("From project (third person)");
    expect(selects[1]!.options[0]!.textContent).toBe("From project (present tense)");
  });

  it("uses the project's own words when the guide holds a custom answer", async () => {
    meta.values.set(GUIDE_KEY, JSON.stringify({ project: { pov: "Second-person plural" } }));
    const selects = await show();
    expect(selects[0]!.options[0]!.textContent).toBe("From project (second-person plural)");
  });

  it("keeps Not set when the project has none", async () => {
    meta.values.set(GUIDE_KEY, JSON.stringify({ project: { spelling: "UK English" } }));
    const selects = await show();
    expect(selects[0]!.options[0]!.textContent).toBe("Not set");
    expect(selects[1]!.options[0]!.textContent).toBe("Not set");
  });

  it("shows not set when the project has no style guide", async () => {
    const selects = await show();
    expect(selects[0]!.options[0]!.textContent).toBe("Not set");
    expect(selects[1]!.options[0]!.textContent).toBe("Not set");
  });
});
