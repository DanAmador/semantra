// What the pane showed comes back (ticket 318): a note and a tag picked in Search, and a folder that holds only
// canvases, each after closing the pane and after a reload, with the same line and as many dots. On 28 notes.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { $, browser } from "@wdio/globals";

import { PLUGIN_ID } from "../scripts/plan.mjs";

const pluginId = PLUGIN_ID[process.env.SEMANTRA_E2E_EDITION];
const viewType = `${pluginId}-view`;

const CARDS = [
  { id: "a", type: "file", file: "Travel/Lisbon.md", x: 0, y: 0, width: 300, height: 200 },
  { id: "b", type: "text", text: "Next trip", x: 0, y: 300, width: 300, height: 100 },
];

/** The line's words and how many dots it speaks of; null with no line on screen. */
const onScreen = () =>
  browser.execute(() => {
    const line = document.querySelector(".semantra-root [data-vault-shown]");
    return line ? { line: line.textContent, drawn: Number(line.dataset.drawn) } : null;
  });

/** Waits until the pane says `words` and its count of dots has stood still for a while. */
const shows = async (words, when) => {
  let last = null;
  let since = Date.now();
  await browser
    .waitUntil(
      async () => {
        const now = await onScreen();
        if (JSON.stringify(now) !== JSON.stringify(last)) [last, since] = [now, Date.now()];
        return now?.line === words && Date.now() - since > 1_500;
      },
      { timeout: 60_000, interval: 250 },
    )
    .catch(() => {
      throw new Error(`${when}, the pane did not say ${JSON.stringify(words)}, it showed ${JSON.stringify(last)}.`);
    });
  return last.drawn;
};

const closePane = () => browser.executeObsidian(({ app }, type) => app.workspace.detachLeavesOfType(type), viewType);
const openPane = () => browser.executeObsidianCommand(`${pluginId}:open`);

/** Obsidian's own "Reload app without saving": the window loads anew, and brings the pane back. */
const reload = async () => {
  await browser.executeObsidian(async ({ app }) => {
    await app.workspace.saveLayout();
    window.semantraE2eOldPage = true;
    setTimeout(() => app.commands.executeCommandById("app:reload"), 100);
  });
  const back = () => !window.semantraE2eOldPage && window.app?.workspace?.layoutReady === true && Boolean(window.wdioObsidianService);
  await browser.waitUntil(() => browser.execute(back).catch(() => false), { timeout: 60_000, timeoutMsg: "Obsidian did not come back from its reload." });
};

/** A pane with nothing shown before: the start card, the vault read. */
const startOver = async () => {
  await closePane();
  await browser.executeObsidian(({ app }, type) => app.saveLocalStorage(`${type}:shown`, null), viewType);
  await reload();
  await openPane();
  await browser.waitUntil(() => browser.execute(() => /\d+ notes/.test(document.querySelector("[data-vault-start-card]")?.textContent ?? "")), {
    timeout: 60_000,
    timeoutMsg: "The start card never counted the notes.",
  });
};

/** Types into Semantra's own search, which "/" opens, and picks the row of this very node. */
const pickInSearch = async (words, id) => {
  await $(".semantra-root [data-scene-canvas]").waitForExist();
  await browser.execute(() => document.querySelector(".semantra-root [data-scene-canvas]").focus());
  await browser.keys("/");
  const input = await $('textarea[aria-label="Query composer"]');
  await input.waitForDisplayed({ timeoutMsg: "The search did not open." });
  await input.setValue(words);
  const row = await $(`[cmdk-item][data-value$=":${id}:${words}"]`);
  await row.waitForDisplayed({ timeout: 10_000 }).catch(async () => {
    const offered = await browser.execute(() => [...document.querySelectorAll("[cmdk-item]")].map((one) => one.dataset.value));
    throw new Error(`The search offered no row for ${id}, it offered ${JSON.stringify(offered)}.`);
  });
  await row.click();
  await input.waitForDisplayed({ reverse: true });
};

/** The messages that lie on the line or its cross, and how many messages are up. */
const onTheLine = () =>
  browser.execute(() => {
    const line = document.querySelector(".semantra-root [data-vault-shown]").getBoundingClientRect();
    const toasts = [...document.querySelectorAll(".semantra-root [data-sonner-toast]")];
    const covering = toasts.filter((toast) => {
      const box = toast.getBoundingClientRect();
      return box.top < line.bottom && box.bottom > line.top && box.left < line.right && box.right > line.left;
    });
    return { up: toasts.length, covering: covering.map((toast) => toast.textContent) };
  });

/**
 * The same words and dots after closing and reopening the pane and after a reload; then the cross.
 * With `message`, one must be up beside the line (Similar starting, on the first search pick; the store build says
 * nothing of Similar before a yes).
 */
const comesBack = async (words, picture, { message = false } = {}) => {
  const drawn = await shows(words, "First shown");
  await closePane();
  await openPane();
  assert.equal(await shows(words, "Reopened"), drawn, `Reopened, ${words} has other dots.`);
  await reload();
  assert.equal(await shows(words, "Reloaded"), drawn, `Reloaded, ${words} has other dots.`);
  console.log(`${words}: ${drawn} dots, the same after reopening and after a reload`);
  if (message) await $(".semantra-root [data-sonner-toast]").waitForExist({ timeout: 30_000, timeoutMsg: "No message came up." });
  await browser.pause(3_000);
  await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, `${picture}.png`));
  const { up, covering } = await onTheLine();
  if (message) assert.ok(up > 0, "The message left before the line was checked.");
  assert.deepEqual(covering, [], "A message lies on the line.");
  // The store build asks about Similar over the pane, at its own time.
  const dialog = await $(".modal*=Similar");
  if (await dialog.isExisting()) {
    await dialog.$("button=Not now").click();
    await dialog.waitForExist({ reverse: true });
  }
  await $('.semantra-root [data-vault-shown] button[aria-label="Show the whole vault"]').click();
  await browser.waitUntil(async () => (await onScreen()) === null, { timeoutMsg: `The cross did not leave ${words}.` });
  return drawn;
};

describe(`Semantra (${pluginId}) brings back what it showed`, function () {
  this.timeout(5 * 60_000);

  before(async () => {
    const vault = process.env.SEMANTRA_E2E_VAULT;
    mkdirSync(join(vault, "Boards"), { recursive: true });
    writeFileSync(join(vault, "Boards/Trip.canvas"), JSON.stringify({ nodes: CARDS, edges: [] }));
    await browser.executeObsidian(async ({ app }) => {
      await new Promise((done) => app.workspace.onLayoutReady(done));
      window.resizeTo(1440, 900);
    });
  });

  it("brings back a note picked in Search", async () => {
    await startOver();
    await pickInSearch("Harbour walks", "Travel/Harbour walks.md");
    await comesBack("Harbour walks and its links", "picked-note", { message: process.env.SEMANTRA_E2E_EDITION !== "public" });
  });

  it("brings back a tag picked in Search", async () => {
    await startOver();
    await pickInSearch("garden", "tag:garden");
    await comesBack("#garden and its links", "picked-tag");
  });

  it("brings back a folder that holds only canvases", async () => {
    await startOver();
    await browser.executeObsidian(({ app }) => app.workspace.revealLeaf(app.workspace.getLeavesOfType("file-explorer")[0]));
    await $('.nav-folder-title[data-path="Boards"]').click({ button: "right" });
    await $(".menu").$("div.menu-item-title=Show in Semantra").click();
    await comesBack("The Boards folder", "canvas-folder");
  });
});
