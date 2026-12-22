import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { startMockServer } from "../../scripts/mock-ai-server.mjs";
import { ARTIFACTS, createWorkspace, launch } from "./driver.mjs";

const SELF = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(SELF), "..", "..");
const OUT = join(ARTIFACTS, "trailer");
const ERR = "/tmp/yunus-trailer.err";
const ONLY = process.argv[2] ? Number(process.argv[2]) : null;

if (!process.env.YUNUS_E2E_XWFB) {
  const run = spawnSync(
    "xwfb-run",
    ["-e", ERR, "--", process.execPath, SELF, ...process.argv.slice(2)],
    { stdio: "inherit", env: { ...process.env, YUNUS_E2E_XWFB: "1" } },
  );
  if (run.error) console.error(`Could not start xwfb-run: ${run.error.message}`);
  else if (run.status !== 0 && existsSync(ERR))
    console.error(readFileSync(ERR, "utf8").slice(-4000));
  process.exit(run.status ?? 1);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const frames = [];
let scene = 0;
let page;

async function shot(ms) {
  await clearToasts();
  const file = `f${String(frames.length).padStart(4, "0")}.png`;
  copyFileSync(await page.screenshot(`film-${frames.length}`), join(OUT, file));
  frames.push({ file, ms, scene });
}

function newScene() {
  scene += 1;
}

async function caption(text, { top = false } = {}) {
  await page.evaluate(
    ([text, top]) => {
      let el = document.getElementById("trailer-caption");
      if (!el) {
        el = document.createElement("div");
        el.id = "trailer-caption";
        el.setAttribute("aria-hidden", "true");
        Object.assign(el.style, {
          position: "fixed",
          left: "50%",
          bottom: "28px",
          transform: "translateX(-50%)",
          zIndex: "2147483647",
          padding: "10px 22px",
          borderRadius: "10px",
          pointerEvents: "none",
          background: "var(--surface)",
          color: "var(--text)",
          border: "1px solid var(--border-strong)",
          borderLeft: "5px solid var(--accent)",
          boxShadow: "0 6px 24px var(--shadow)",
          font: "600 22px/1.3 var(--font-ui, var(--font-body, sans-serif))",
          whiteSpace: "nowrap",
        });
        document.body.appendChild(el);
      }
      el.textContent = text;
      el.style.top = top ? "70px" : "";
      el.style.bottom = top ? "" : "28px";
      el.style.display = text ? "block" : "none";
    },
    [text, top],
  );
}

async function hover(x, y) {
  await page.evaluate(
    ([x, y]) => {
      const el = document.elementFromPoint(x, y);
      if (!el) return;
      for (const type of ["pointerover", "mouseover", "pointerenter", "mouseenter", "mousemove"])
        el.dispatchEvent(
          new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, view: window }),
        );
    },
    [x, y],
  );
}

async function hoverOn(selector) {
  const box = await page.evaluate((selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.left + r.width / 2),
      y: Math.round(r.top + r.height / 2),
    };
  }, selector);
  if (!box) throw new Error(`Nothing to hover for ${selector}`);
  await hover(box.x, box.y);
}

async function typeFilmed(text, per = 4, ms = 80) {
  for (let i = 0; i < text.length; i += per) {
    await page.typeFocused(text.slice(i, i + per));
    await shot(ms);
  }
}

async function fillXPath(xpath, text) {
  await page.command("POST", `/element/${await page.findXPath(xpath)}/clear`, {});
  await page.typeElement(await page.findXPath(xpath), text);
}

async function clearToasts() {
  for (let guard = 0; guard < 10 && (await page.count(".toast")) > 0; guard += 1) {
    await page.click(".toast-close").catch(() => {});
    await sleep(150);
  }
}

const area = (name) =>
  page.clickXPath(`//button[contains(@class,'area-tab') and normalize-space(.)='${name}']`);

const mock = await startMockServer();
const workspace = createWorkspace();
const app = await launch(workspace);
page = app.page;

try {
  await page.waitForHeading("Yunus", 60_000);
  await page.evaluate((baseUrl) => {
    document.documentElement.dataset.theme = "encyclopedia";
    document.documentElement.dataset.mode = "dark";
    return baseUrl;
  }, `${mock.url}/v1`);
  await page.rpc("settings.update", {
    patch: {
      appearance: { theme: "encyclopedia", mode: "dark" },
      ai: {
        cloudWarningDismissed: true,
        profiles: [
          {
            id: "local",
            name: "Local model",
            kind: "openai-compatible",
            baseUrl: `${mock.url}/v1`,
            model: "mock-local",
            isCloud: false,
          },
        ],
        routing: { chat: "local", rewrite: "local", extract: "local", consistency: "local" },
      },
    },
  });
  await page.reload();
  await page.waitForHeading("Yunus", 60_000);
  await sleep(500);

  // 1. The start screen, then the main page.
  await shot(1600);
  await hoverOn(".start-actions .btn:last-child");
  await shot(500);
  await page.clickButton("Open sample world");
  await page.waitForHeading("The Saltmarch", 120_000);
  await clearToasts();
  newScene();
  await caption("A wiki for your world");
  await shot(2600);

  if (ONLY === 1) throw new Error("stop");

  // 2. A character page, and a link's hover card.
  newScene();
  await page.clickXPath("(//a[normalize-space(.)='Wren Halloway'])[1]");
  await page.waitForHeading("Wren Halloway");
  await caption("Every character, place and thing has a page");
  await sleep(500);
  await shot(1800);
  await hoverOn(".prose a[data-wiki-target]");
  await page.waitFor(".wiki-hovercard", "css selector", 5_000);
  await sleep(400);
  await caption("Hover a link to see its card");
  await shot(2200);
  await hover(5, 400);

  if (ONLY === 2) throw new Error("stop");

  // 3. A page from a red link.
  newScene();
  await page.clickXPath("(//button[normalize-space(.)='Main page'])[1]");
  await page.waitForHeading("The Saltmarch");
  const red = '.prose a[data-wiki-target="The Tithe Barges"]';
  await page.waitFor(red, "css selector", 10_000);
  await caption("Build lore fast");
  await hoverOn(red);
  await shot(1400);
  await page.click(red);
  await clearToasts();
  await sleep(700);
  await shot(900);
  await page.click('.ProseMirror[contenteditable="true"]');
  await page.pressFocused("Control+End");
  await typeFilmed(" Flat barges that carry the Lamp Tithe in oil casks across the marsh.", 6, 70);
  await shot(1600);

  if (ONLY === 3) throw new Error("stop");

  // 4. The writing view, with names recognized.
  newScene();
  await area("Write");
  await page.waitFor(".binder-tree", "css selector", 30_000);
  await page.clickXPath("//*[@data-row-id and contains(normalize-space(.), 'Eleven Dark Posts')]");
  await page.waitForText("lamps along the causeway", 30_000);
  await caption("Write your book beside it");
  await sleep(600);
  await shot(1800);
  await hoverOn(".prose-manuscript .name-mention");
  await page.waitFor(".wiki-hovercard", "css selector", 5_000);
  await sleep(400);
  await caption("Names link to your wiki as you write");
  await shot(2200);
  await hover(5, 400);

  if (ONLY === 4) throw new Error("stop");

  // 5. Ask AI on a selection, and accept its tracked suggestion.
  newScene();
  await caption("AI that suggests, never overwrites", { top: true });
  await page.click(".prose-manuscript p");
  await page.pressFocused("Control+Home");
  await page.pressFocused("Shift+End");
  const selected = await page.evaluate(() => window.getSelection()?.toString() ?? "");
  if (!selected.includes("lamps")) throw new Error(`Nothing was selected: "${selected}"`);
  await sleep(300);
  await shot(900);
  await page.clickButton("Ask AI");
  const box = "//*[@aria-label='What should change?']";
  await page.waitFor(box, "xpath", 10_000);
  await page.clickXPath(box);
  const ask = "Make the lamps feel weaker";
  for (let i = 4; i <= ask.length; i += 4) {
    await fillXPath(box, ask.slice(0, i));
    await shot(70);
  }
  await fillXPath(box, ask);
  await shot(900);
  await fillXPath(box, `${ask} [rewrite:lamps|last guttering lamps]`);
  await page.pressFocused("Enter");
  await page.waitFor(".ai-ins", "css selector", 40_000);
  await page.waitForGone(".ai-ins.is-pending", 40_000).catch(() => {});
  await page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.data.includes("[rewrite:"))
        node.data = node.data.replace(/\s*\[rewrite:[^\]”"]*\]?/g, "");
    }
  });
  await sleep(500);
  await shot(2600);
  await page.clickButton("Accept all");
  await sleep(700);
  await shot(1600);

  if (ONLY === 5) throw new Error("stop");

  // 6. Consistency checks find the planted mistakes.
  newScene();
  await page.clickXPath(`//*[@role='menuitem' and normalize-space(.)='Tools']`);
  await page.clickXPath(`//*[@role='menuitem' and normalize-space(.)='Consistency checks']`);
  await page.waitForHeading("Consistency", 30_000);
  await caption("Catch contradictions");
  const run =
    "//button[normalize-space(.)='Run rule checks' or normalize-space(.)='Run the checks']";
  if ((await page.count(run, "xpath")) > 0) await page.clickXPath(run);
  await page.waitFor('[data-testid="findings"] article', "css selector", 60_000);
  await sleep(900);
  await shot(3200);

  if (ONLY === 6) throw new Error("stop");

  // 7. Atlas: the relationship graph, the family tree and the timeline.
  newScene();
  await area("Atlas");
  await caption("See how it all connects");
  await page.clickXPath("(//button[normalize-space(.)='Relationship graph'])[1]");
  await page.waitFor('[data-testid="graph-canvas"]', "css selector", 30_000);
  await sleep(2600);
  await shot(2400);
  await page.clickXPath("(//button[normalize-space(.)='Family tree'])[1]");
  await page.waitFor(".family-card", "css selector", 30_000);
  await sleep(900);
  await shot(2200);
  await page.clickXPath("(//button[normalize-space(.)='Timeline'])[1]");
  await page.waitForText("The Long Flood", 30_000);
  await caption("A timeline from the dates on your pages");
  await sleep(900);
  await shot(2400);

  if (ONLY === 7) throw new Error("stop");

  // 8. A canvas: cards dropped in, then zoomed.
  newScene();
  await page.clickXPath(
    "(//button[@aria-label='New canvas' or @title='New canvas' or normalize-space(.)='New canvas'])[1]",
  );
  const dialogName = "//*[@data-dialog]//input";
  await page.waitFor(dialogName, "xpath", 10_000);
  await fillXPath(dialogName, "The missing oil");
  await page.pressFocused("Enter");
  await page.waitFor(".canvas-board", "css selector", 30_000);
  await caption("Brainstorm on an infinite canvas");
  await shot(900);
  await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 360;
    c.height = 240;
    const g = c.getContext("2d");
    g.fillStyle = "#20415e";
    g.fillRect(0, 0, 360, 240);
    g.fillStyle = "#b29e84";
    g.beginPath();
    g.ellipse(130, 120, 95, 70, 0.4, 0, Math.PI * 2);
    g.ellipse(270, 90, 60, 40, -0.3, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "#f2d16b";
    g.lineWidth = 4;
    g.setLineDash([10, 8]);
    g.beginPath();
    g.moveTo(60, 200);
    g.bezierCurveTo(140, 140, 200, 150, 290, 80);
    g.stroke();
    const png = await new Promise((r) => c.toBlob(r, "image/png"));
    const data = new DataTransfer();
    data.items.add(new File([png], "causeway-map.png", { type: "image/png" }));
    const el = document.querySelector(".canvas-board");
    const rect = el.getBoundingClientRect();
    const init = {
      dataTransfer: data,
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width * 0.62,
      clientY: rect.top + rect.height * 0.5,
    };
    el.dispatchEvent(new DragEvent("dragover", init));
    el.dispatchEvent(new DragEvent("drop", init));
  });
  await page.waitFor("img.canvas-media", "css selector", 30_000);
  await sleep(700);
  await shot(900);
  const board = await page.evaluate(() => {
    const el = document.querySelector(".canvas-board");
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  });
  await page.evaluate(
    ([x, y]) => {
      const el = document.elementFromPoint(x, y);
      el?.dispatchEvent(
        new MouseEvent("dblclick", { bubbles: true, cancelable: true, clientX: x, clientY: y }),
      );
    },
    [board.x + board.width * 0.15, board.y + board.height * 0.25],
  );
  const cardText = "//*[@aria-label='Card text']";
  await page.waitFor(cardText, "xpath", 10_000);
  await page.clickXPath(cardText);
  await page.pressFocused("Control+a");
  await typeFilmed("Who took the oil?", 5, 70);
  await page.pressFocused("Escape");
  await shot(700);
  const pageCard = await page.rpc("pages.getByTitle", { title: "Wren Halloway" });
  await page.evaluate((id) => {
    const data = new DataTransfer();
    data.setData("text/plain", "");
    data.setData("application/x-yunus-ref", `yunus:page/${id}`);
    const el = document.querySelector(".canvas-board");
    const rect = el.getBoundingClientRect();
    const init = {
      dataTransfer: data,
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width * 0.15,
      clientY: rect.top + rect.height * 0.62,
    };
    el.dispatchEvent(new DragEvent("dragover", init));
    el.dispatchEvent(new DragEvent("drop", init));
  }, pageCard.id);
  await sleep(1400);
  await shot(1200);
  for (let s = 0; s < 3; s += 1) {
    await page.evaluate(
      ([x, y]) => {
        document.elementFromPoint(x, y)?.dispatchEvent(
          new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            deltaY: -120,
            ctrlKey: true,
            clientX: x,
            clientY: y,
          }),
        );
      },
      [board.x + board.width * 0.4, board.y + board.height * 0.45],
    );
    await sleep(200);
    await shot(200);
  }
  await shot(1200);
  await page.clickButton("Fit all");
  await sleep(600);
  await shot(1600);

  if (ONLY === 8) throw new Error("stop");

  // 9. Themes: Lorekeeper for a moment, light, then back to the default.
  newScene();
  await area("Wiki");
  await page.clickXPath("(//button[normalize-space(.)='Main page'])[1]");
  await page.waitForHeading("The Saltmarch");
  await caption("Themes");
  await page.pressFocused("Control+k");
  await sleep(300);
  await page.typeFocused("Theme: Lorekeeper");
  await sleep(500);
  await page.pressFocused("Enter");
  await sleep(900);
  await caption("Themes, like Lorekeeper");
  await shot(2400);
  await page.pressFocused("Control+Shift+l");
  await sleep(800);
  await caption("Themes, light or dark");
  await shot(1800);
  await caption("");
  await page.pressFocused("Control+Shift+l");
  await sleep(800);
  await shot(900);

  await page.pressFocused("Control+k");
  await sleep(300);
  await page.typeFocused("Theme: Encyclopedia");
  await sleep(500);
  await page.pressFocused("Enter");
  await sleep(900);
  const restored = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    mode: document.documentElement.dataset.mode,
  }));
  if (restored.theme !== "encyclopedia" || restored.mode !== "dark")
    throw new Error(`Theme did not return to the default: ${JSON.stringify(restored)}`);
  await shot(1400);

  // 10. The end card.
  newScene();
  await caption("");
  const icon = readFileSync(join(ROOT, "docs", "brand", "yunus-icon.png")).toString("base64");
  await page.evaluate((icon) => {
    const card = document.createElement("div");
    Object.assign(card.style, {
      position: "fixed",
      inset: "0",
      zIndex: "2147483647",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      gap: "18px",
      background: "var(--bg)",
      color: "var(--text)",
      fontFamily: "var(--font-ui, var(--font-body, sans-serif))",
      textAlign: "center",
    });
    card.innerHTML = `
      <img src="data:image/png;base64,${icon}" width="220" height="220" alt="" style="border-radius:36px;box-shadow:0 10px 40px var(--shadow)">
      <div style="font:600 84px/1.1 var(--font-heading, serif);margin-top:14px">Yunus</div>
      <div style="font-style:italic;font-size:30px;color:var(--text-muted)">“For worlds too big to keep in your head.”</div>
      <div style="font-size:24px;color:var(--accent);margin-top:18px">Free and open source · AGPL-3.0</div>`;
    document.body.appendChild(card);
  }, icon);
  await sleep(800);
  await shot(4200);
  console.log(`${frames.length} frames in ${scene + 1} scenes`);
} finally {
  writeFileSync(
    join(OUT, "manifest.json"),
    JSON.stringify(
      {
        poster: Math.max(
          0,
          frames.findIndex((f) => f.scene === 1),
        ),
        frames,
      },
      null,
      1,
    ),
  );
  await app.kill().catch(() => {});
  workspace.cleanup();
  await mock.close();
}
