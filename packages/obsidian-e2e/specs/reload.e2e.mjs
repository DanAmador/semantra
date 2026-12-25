// The plugin after a reload, on the 5,000-note vault: Obsidian brings the Semantra pane back, and the
// start card must count the vault's notes with nobody touching anything. Every reload finds all the notes
// changed and no index, as after a sync, so Obsidian is busy indexing while the plugin reads: a warm
// reload passes even when the plugin's read waits its turn behind that (ticket 308).
import assert from "node:assert/strict";
import { readdirSync, utimesSync } from "node:fs";
import { join } from "node:path";

import { browser } from "@wdio/globals";

import { PLUGIN_ID } from "../scripts/plan.mjs";

import { drawnPixels } from "./drawnPixels.mjs";
import { menuKind, menuText, menuAt, rightClick } from "./menus.mjs";

const pluginId = PLUGIN_ID[process.env.SEMANTRA_E2E_EDITION];
const viewType = `${pluginId}-view`;

const RELOADS = 5;
/** How long a reloaded Obsidian may take to count the notes: the bug showed "0 notes" for over this long. */
const PATIENCE = 45_000;

/** The start card's words, and whether its whole-vault button can be pressed. */
const readCard = () =>
  browser.execute(() => {
    const card = document.querySelector("[data-vault-start-card]");
    const whole = [...(card?.querySelectorAll("button") ?? [])].find((button) => /^(?:Show all |Show the whole vault)/.test(button.textContent ?? ""));
    return { text: card?.textContent ?? "", ready: Boolean(whole) && !whole.disabled, whole: whole?.textContent ?? "" };
  });

const cardCounts = async (when) => {
  const started = Date.now();
  let card;
  await browser
    .waitUntil(
      async () => {
        card = await readCard();
        return card.ready && /5.000 notes$/.test(card.whole);
      },
      { timeout: PATIENCE, interval: 250 },
    )
    .catch(() => {
      throw new Error(`${when}, the start card never counted 5,000 notes. It said: "${card?.text}"`);
    });
  console.log(`${when}: "${card.whole}" after ${((Date.now() - started) / 1000).toFixed(1)} s`);
};

/** Coloured pixels a drawn graph has at least; an empty Scene has none. */
const LEAST_DRAWN = 2_000;

/** Sent once: nothing here asks a second time. */
const drawsWholeVault = async (when) => {
  const started = Date.now();
  await browser.waitUntil(async () => (await browser.execute(drawnPixels)) >= LEAST_DRAWN, {
    timeout: 3 * 60_000,
    timeoutMsg: `${when}, Show the whole vault drew no graph.`,
  });
  console.log(`${when}, the whole vault was drawn after ${((Date.now() - started) / 1000).toFixed(1)} s`);
  // The layout comes to rest, for the picture.
  await browser.pause(5_000);
  await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, `${when.toLowerCase().replaceAll(" ", "-")}.png`));
};

const layoutReady = () =>
  browser.executeObsidian(async ({ app }) => {
    await new Promise((done) => app.workspace.onLayoutReady(done));
  });

/** Every note looks changed, so the next start indexes the whole vault again. */
const touchNotes = () => {
  const now = new Date();
  const vault = process.env.SEMANTRA_E2E_VAULT;
  for (const path of readdirSync(vault, { recursive: true })) if (path.endsWith(".md")) utimesSync(join(vault, path), now, now);
};

/** Obsidian's own "Reload app without saving": the window loads anew, and brings the panes back. */
const reload = async () => {
  touchNotes();
  // Obsidian saves its layout a while after a change: saved now, so the reload brings the pane back.
  await browser.executeObsidian(async ({ app }) => {
    await app.workspace.saveLayout();
    // Its index too: dropped once the window lets it go.
    indexedDB.deleteDatabase(`${app.appId}-cache`);
    window.semantraE2eOldPage = true;
    setTimeout(() => app.commands.executeCommandById("app:reload"), 100);
  });
  // The plugins load after the layout, the test's own helper among them: nothing can be asked before it.
  const back = () => !window.semantraE2eOldPage && window.app?.workspace?.layoutReady === true && Boolean(window.wdioObsidianService);
  await browser.waitUntil(() => browser.execute(back).catch(() => false), {
    timeout: 3 * 60_000,
    timeoutMsg: "Obsidian did not come back from its reload.",
  });
};

/** Drops what the pane last showed, so the next start has the start card. */
const forgetShown = () => browser.executeObsidian(({ app }, type) => app.saveLocalStorage(`${type}:shown`, null), viewType);

const NOTE = "area-00/topic-00/note-0.md";

const showsTheNote = async (when) => {
  let said;
  await browser
    .waitUntil(
      async () => (said = await browser.execute(() => document.querySelector("[data-vault-shown]")?.textContent ?? "")) === "note-0 and its links" && (await browser.execute(drawnPixels)) >= LEAST_DRAWN / 4,
      { timeout: 3 * 60_000 },
    )
    .catch(() => {
      throw new Error(`${when}, the pane did not bring the note back. It said: "${said}"`);
    });
  console.log(`${when}: the pane shows "${said}"`);
};

const PLACES = {
  tab: () =>
    browser.executeObsidian(async ({ app }, type) => {
      app.workspace.detachLeavesOfType(type);
      app.workspace.leftSplit.collapse();
      app.workspace.rightSplit.collapse();
      const leaf = app.workspace.getLeaf("tab");
      await leaf.setViewState({ type, active: true });
      await app.workspace.revealLeaf(leaf);
    }, viewType),
  sidebar: async () => {
    await browser.executeObsidianCommand(`${pluginId}:open`);
  },
};

describe(`Semantra (${pluginId}) after a reload, 5,000 notes`, function () {
  this.timeout(10 * 60_000);

  before(async () => {
    await layoutReady();
    await browser.execute(() => window.resizeTo(1440, 900));
  });

  it("shows the whole vault for a command sent right after a start, with the pane closed", async () => {
    await browser.executeObsidian(({ app }, type) => app.workspace.detachLeavesOfType(type), viewType);
    await reload();
    await browser.executeObsidianCommand(`${pluginId}:show-vault`);
    await drawsWholeVault("Sent with the pane closed");
  });

  it("opens the graph's menu on a right-click between notes", async () => {
    // What the Scene says as it crashes, so a crash here names its cause.
    await browser.execute(() => {
      const say = console.error;
      window.semantraE2eErrors = [];
      console.error = (...args) => {
        window.semantraE2eErrors.push(args.map((arg) => arg?.stack ?? String(arg)).join(" ").slice(0, 2_000));
        say(...args);
      };
    });
    await PLACES.tab();
    await drawsWholeVault("As a tab for the right-clicks");
    // A first run asks about Similar over the graph, where no right-click gets past it.
    const dialog = await browser.$(".modal*=Similar");
    if (await dialog.isExisting()) {
      await dialog.$("button=Not now").click();
      await dialog.waitForExist({ reverse: true });
    }
    await browser.pause(2_000);
    const errors = await browser.execute(() => (document.body.textContent.includes("The 3D scene crashed") ? window.semantraE2eErrors : null));
    assert.equal(errors, null, `The 3D scene crashed: ${(errors ?? []).join("\n")}`);
    // Zoomed in, as someone reading a big vault is: the graph fills the pane, its links between the notes.
    const box = await browser.execute(() => {
      const canvas = [...document.querySelectorAll("canvas[data-engine]")].find((one) => one.checkVisibility() && one.clientWidth > 0);
      const { left, top, width, height } = canvas.getBoundingClientRect();
      return { left, top, width, height };
    });
    const middle = { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
    for (let notch = 0; notch < 3; notch += 1) await browser.action("wheel").scroll({ ...middle, deltaY: -240, origin: "viewport" }).perform();
    await browser.pause(3_000);
    const HELD = 200;
    // A grid over the pane's middle, clear of the bars round its edges.
    const counts = {};
    let shown = null;
    for (let row = 2; row <= 8; row += 1) {
      for (let column = 2; column <= 8; column += 1) {
        const point = { x: Math.round(box.left + (box.width * column) / 10), y: Math.round(box.top + (box.height * row) / 10) };
        const text = await menuAt(point, HELD);
        if (text === null) continue;
        const kind = menuKind(text);
        counts[kind] = (counts[kind] ?? 0) + 1;
        if (kind === "graph" || kind === "group") shown = point;
      }
    }
    console.log(`Right-clicks on the zoomed-in vault: ${JSON.stringify(counts)}`);
    // Between notes: every spot that is no note. A Group's menu carries the graph's own.
    const { graph = 0, group = 0, link = 0 } = counts;
    assert.ok(graph + group >= 10, "Too few right-clicks between notes opened the graph's menu.");
    assert.ok(graph + group >= 4 * link, `Between notes, links still take the right-click: ${link} of ${graph + group + link}.`);
    await rightClick(shown, HELD);
    await browser.waitUntil(async () => (await browser.execute(menuText)) !== null);
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "menu-between-notes.png"));
    await browser.keys("Escape");
  });

  it("shows the whole vault for a command sent right after a start, with the pane open", async () => {
    // The reload saves the layout, and so brings the pane back.
    await browser.executeObsidian(({ app }, type) => app.workspace.detachLeavesOfType(type), viewType);
    await PLACES.sidebar();
    await forgetShown();
    await reload();
    // Sent from inside the page the moment the pane says it is reading, before the vault is in.
    await browser.waitUntil(
      () =>
        browser.execute((id) => {
          const card = document.querySelector("[data-vault-start-card]");
          if (!card?.textContent.includes("Reading your vault")) return false;
          return window.app.commands.executeCommandById(id);
        }, `${pluginId}:show-vault`),
      { timeout: PATIENCE, interval: 50, timeoutMsg: "The restored pane never said it was reading the vault." },
    );
    await drawsWholeVault("Sent with the pane open");
  });

  it("brings back what was shown, after closing the pane and after a reload", async () => {
    await browser.executeObsidian(async ({ app }, path) => app.workspace.getLeaf("tab").openFile(app.vault.getFileByPath(path)), NOTE);
    await browser.executeObsidianCommand(`${pluginId}:show-active-note`);
    await showsTheNote("Asked for");
    await browser.executeObsidian(({ app }, type) => app.workspace.detachLeavesOfType(type), viewType);
    await PLACES.sidebar();
    await showsTheNote("Reopened");
    await reload();
    // Obsidian brings the pane back with its layout.
    await showsTheNote("Reloaded");
    await browser.pause(5_000);
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "one-note-after-reload.png"));
  });

  for (const [place, open] of Object.entries(PLACES)) {
    it(`counts the notes after each of ${RELOADS} reloads, in the ${place}`, async () => {
      // Closed, then reloaded: a pane opened again in the same session draws what it last had, not the card.
      await browser.executeObsidian(({ app }, type) => app.workspace.detachLeavesOfType(type), viewType);
      await forgetShown();
      await reload();
      await open();
      await cardCounts(`First opened in the ${place}`);
      for (let turn = 1; turn <= RELOADS; turn += 1) {
        await reload();
        await cardCounts(`Reload ${turn}, ${place}`);
      }
      await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, `after-reloads-${place}.png`));
    });
  }
});
