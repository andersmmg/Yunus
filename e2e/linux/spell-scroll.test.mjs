import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { createProject, createWorkspace, launch, waitUntil } from "./driver.mjs";

const SEARCH = "input[aria-label='Search this project']";
const EDIT_TAB = `//button[contains(@class, 'wiki-tab') and normalize-space(.)='Edit']`;
const EDITOR = '.ProseMirror[contenteditable="true"]';

function longDoc() {
  const lines = [
    "She did recieve a qwertyz letter and waited.",
    "This is an test.",
    "That was an mistake.",
    ...Array.from(
      { length: 160 },
      (_, i) =>
        `Paragraph ${i} has a line of words long enough to make the page scroll a long way.`,
    ),
  ];
  return {
    type: "doc",
    content: lines.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
  };
}

async function openEditor(page, title) {
  await page.fill(SEARCH, title);
  await page.pressFocused("Enter");
  await page.waitForHeading(title);
  await page.clickXPath(EDIT_TAB);
  await page.waitFor(EDITOR);
}

async function scrollTop(page) {
  return page.evaluate(() => {
    const pm = document.querySelector(".ProseMirror");
    let el = pm?.parentElement;
    while (el) {
      const style = getComputedStyle(el);
      if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 10) {
        return el.scrollTop;
      }
      el = el.parentElement;
    }
    return document.scrollingElement.scrollTop;
  });
}

async function markedCount(page, selector, text) {
  return page.evaluate(
    ([targetSelector, wanted]) =>
      [...document.querySelectorAll(targetSelector)].filter((node) => node.textContent === wanted)
        .length,
    [selector, text],
  );
}

async function paragraphText(page, index) {
  return page.evaluate(
    (at) => document.querySelectorAll(".ProseMirror p")[at]?.textContent ?? "",
    index,
  );
}

async function openMenuAt(page, selector, word, menuTestId, itemName) {
  await page.evaluate(() => {
    const pm = document.querySelector(".ProseMirror");
    let el = pm?.parentElement;
    while (el) {
      const style = getComputedStyle(el);
      if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 10) {
        el.scrollTop = 0;
        return;
      }
      el = el.parentElement;
    }
    document.scrollingElement.scrollTop = 0;
  });
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(await scrollTop(page), 0, "the test starts at the top of the page");
  await page.evaluate(
    ([targetSelector, targetWord]) => {
      const element = [...document.querySelectorAll(targetSelector)].find(
        (node) => node.textContent === targetWord,
      );
      if (!element) throw new Error(`no ${targetSelector} with text ${targetWord}`);
      const rect = element.getBoundingClientRect();
      element.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: rect.left + 3,
          clientY: rect.top + 3,
        }),
      );
    },
    [selector, word],
  );
  await page.waitFor(`[data-testid="${menuTestId}"]`);
  await waitUntil(
    async () =>
      await page.evaluate(
        ([id, name]) =>
          [...document.querySelectorAll(`[data-testid="${id}"] button`)].some(
            (button) => button.textContent === name,
          ),
        [menuTestId, itemName],
      ),
    10_000,
    `the menu item ${itemName}`,
  );
}

async function chooseMenuItem(page, menuTestId, itemName) {
  await page.evaluate(
    ([id, name]) => {
      const button = [...document.querySelectorAll(`[data-testid="${id}"] button`)].find(
        (candidate) => candidate.textContent === name,
      );
      if (!button) throw new Error(`no menu item ${name}`);
      button.click();
    },
    [menuTestId, itemName],
  );
  await page.waitForGone(`[data-testid="${menuTestId}"]`);
  await new Promise((resolve) => setTimeout(resolve, 300));
}

describe("spelling and grammar menus keep the reading position", () => {
  let workspace;
  let app;

  beforeEach(() => {
    workspace = createWorkspace();
  });

  afterEach(async () => {
    if (app) await app.kill().catch(() => {});
    app = null;
    workspace.cleanup();
  });

  it(
    "stays on the page for apply and ignore, while the caret is far away",
    { timeout: 120_000 },
    async () => {
      app = await launch(workspace);
      await app.page.waitForText("New project");
      await app.page.rpc("settings.update", { patch: { editor: { grammarCheck: true } } });
      await app.kill();
      app = await launch(workspace);
      const { page } = app;

      await createProject(page, "Spelling");
      await page.rpc("pages.create", { title: "Scratch", content: longDoc() });
      await openEditor(page, "Scratch");
      await waitUntil(
        async () => (await page.count(".ProseMirror .spell-error")) === 2,
        20_000,
        "the misspellings to be underlined",
      );
      await waitUntil(
        async () => (await markedCount(page, ".ProseMirror .grammar-error", "an")) === 2,
        20_000,
        "the grammar slips to be underlined",
      );

      await page.click(EDITOR);
      await page.pressFocused("Control+End");
      await new Promise((resolve) => setTimeout(resolve, 250));
      assert.ok((await scrollTop(page)) > 1000, "the caret is far from the top");

      await openMenuAt(page, ".spell-error", "recieve", "spell-menu", "receive");
      await chooseMenuItem(page, "spell-menu", "receive");
      assert.equal(await scrollTop(page), 0, "applying a spelling fix stays on the page");
      assert.match(await paragraphText(page, 0), /She did receive a qwertyz/);

      await openMenuAt(page, ".spell-error", "qwertyz", "spell-menu", "Ignore in this session");
      await chooseMenuItem(page, "spell-menu", "Ignore in this session");
      assert.equal(await scrollTop(page), 0, "ignoring a spelling stays on the page");
      await waitUntil(
        async () => (await page.count(".ProseMirror .spell-error")) === 0,
        10_000,
        "the ignored misspelling to go",
      );

      await openMenuAt(page, ".grammar-error", "an", "grammar-menu", "a");
      await chooseMenuItem(page, "grammar-menu", "a");
      assert.equal(await scrollTop(page), 0, "applying a grammar fix stays on the page");
      assert.match(await paragraphText(page, 1), /This is a test\./);

      await openMenuAt(page, ".grammar-error", "an", "grammar-menu", "Ignore in this session");
      await chooseMenuItem(page, "grammar-menu", "Ignore in this session");
      assert.equal(await scrollTop(page), 0, "ignoring a grammar slip stays on the page");
      await waitUntil(
        async () => (await markedCount(page, ".ProseMirror .grammar-error", "an")) === 0,
        10_000,
        "the ignored grammar slip to go",
      );
    },
  );
});
