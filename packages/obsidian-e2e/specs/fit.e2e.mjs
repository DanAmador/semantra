// packages/obsidian-e2e/specs/fit.e2e.mjs
// Everything in Semantra's pane fits inside it (ticket 319), at the sidebar's own width and as a tab: no button or
// message reaches outside the pane or under Obsidian's status bar, and the whole graph is in view. A fresh Obsidian,
// so the start card is there. Runs in order.
import assert from "node:assert/strict";
import { join } from "node:path";

import { $, browser } from "@wdio/globals";

import { PLUGIN_ID } from "../scripts/plan.mjs";

import { drawnPixels } from "./drawnPixels.mjs";

const pluginId = PLUGIN_ID[process.env.SEMANTRA_E2E_EDITION];
const viewType = `${pluginId}-view`;
const BIG = Boolean(process.env.SEMANTRA_E2E_BIG);
const NOTE = BIG ? "area-00/topic-00/note-0.md" : "Travel/Lisbon.md";
const PATIENCE = BIG ? 180_000 : 30_000;
const SIDEBAR = 300;

const shot = (name) => browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, `fit-${name}.png`));

/** Semantra in the right sidebar at `width`, or with "full" as a tab with both sidebars closed. */
const setWidth = async (width) => {
  await browser.executeObsidian(
    async ({ app }, type, px) => {
      let leaf = app.workspace.getLeavesOfType(type)[0];
      const full = px === "full";
      if (!leaf || (leaf.getRoot() === app.workspace.rightSplit) === full) {
        app.workspace.detachLeavesOfType(type);
        leaf = full ? app.workspace.getLeaf("tab") : app.workspace.getRightLeaf(false);
        await leaf.setViewState({ type, active: true });
      }
      await app.workspace.revealLeaf(leaf);
      if (full) {
        app.workspace.leftSplit.collapse();
        app.workspace.rightSplit.collapse();
      } else app.workspace.rightSplit.setSize(px);
    },
    viewType,
    width,
  );
  // The pane, the chrome's folds and the camera come to rest.
  await browser.pause(2_500);
};

/** Runs inside Obsidian: every button, message and card of the pane that sticks out of it or lies under the status bar. */
const misfits = () => {
  const root = document.querySelector(".semantra-root:not(.semantra-portals)");
  const pane = root.closest(".view-content").getBoundingClientRect();
  const bar = document.querySelector(".status-bar")?.getBoundingClientRect();
  const controls = "button, [role=button], [role=switch], [data-sonner-toast], [data-vault-start-card], [data-vault-shown], [data-scene-chrome] > *";
  const faults = [];
  for (const one of root.querySelectorAll(controls)) {
    if (!one.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    let { left, top, right, bottom } = one.getBoundingClientRect();
    if (right - left <= 1 || bottom - top <= 1) continue;
    // A row scrolled out of a list is not on screen; what is merely cut off (overflow hidden) still counts.
    for (let up = one.parentElement; up && up !== root; up = up.parentElement) {
      const { overflowY, overflowX } = getComputedStyle(up);
      if (!/auto|scroll/.test(`${overflowY} ${overflowX}`)) continue;
      const box = up.getBoundingClientRect();
      [left, top, right, bottom] = [Math.max(left, box.left), Math.max(top, box.top), Math.min(right, box.right), Math.min(bottom, box.bottom)];
    }
    if (right <= left || bottom <= top) continue;
    const name = `"${(one.getAttribute("aria-label") || one.textContent || one.tagName).trim().slice(0, 40)}"`;
    if (left < pane.left - 1 || right > pane.right + 1 || top < pane.top - 1 || bottom > pane.bottom + 1) {
      faults.push(`${name} reaches outside the pane (${Math.round(left - pane.left)} to ${Math.round(right - pane.left)} of ${Math.round(pane.width)})`);
    }
    if (bar && bar.width && left < bar.right - 1 && right > bar.left + 1 && top < bar.bottom - 1 && bottom > bar.top + 1) {
      faults.push(`${name} lies under the status bar`);
    }
  }
  // The start card's own buttons stay on the card.
  const card = root.querySelector("[data-vault-start-card]")?.getBoundingClientRect();
  for (const button of root.querySelectorAll("[data-vault-start-card] button")) {
    const box = button.getBoundingClientRect();
    if (box.left < card.left || box.right > card.right) faults.push(`"${button.textContent}" runs off the start card`);
    if (button.scrollWidth > button.clientWidth + 1) faults.push(`"${button.textContent}" is cut`);
  }
  // No message is cut short with an ellipsis.
  for (const one of root.querySelectorAll('[data-sonner-toast] *, [data-scene-chrome="run-feedback"] *')) {
    if (getComputedStyle(one).textOverflow === "ellipsis" && one.scrollWidth > one.clientWidth + 1) faults.push(`"${one.textContent}" is cut`);
  }
  // The layout pill does not lie on the Filters.
  const filters = root.querySelector('[data-scene-chrome="kind-legend"] > *')?.getBoundingClientRect();
  const pill = root.querySelector('[data-scene-chrome="simulation"] > *')?.getBoundingClientRect();
  if (filters && pill && filters.left < pill.right && filters.right > pill.left && filters.top < pill.bottom && filters.bottom > pill.top) {
    faults.push("the layout controls lie on the Filters");
  }
  return faults;
};

const fits = async (what) => {
  assert.deepEqual(await browser.execute(misfits), [], `${what}: not everything is inside the pane.`);
};

/** Coloured spots on the canvas, and how many of them touch its edge, where a cropped graph runs on. */
const framing = async () => {
  const spots = await browser.execute(drawnPixels, true);
  const box = await browser.execute(() => {
    const canvas = document.querySelector(".semantra-root canvas[data-engine]");
    if (!canvas) return null;
    const { left, top, right, bottom } = canvas.getBoundingClientRect();
    return { left, top, right, bottom };
  });
  if (!box) return { spots: 0, edge: 0, canvas: false };
  const EDGE = 8;
  const at = spots.filter(({ x, y }) => x < box.left + EDGE || x > box.right - EDGE || y < box.top + EDGE || y > box.bottom - EDGE);
  return { spots: spots.length, edge: at.length };
};

/** The graph drawn and wholly in view; waits for the camera, which follows the layout. */
const graphInView = async (what) => {
  let seen = { spots: 0, edge: 0 };
  await browser
    .waitUntil(async () => (seen = await framing()).spots > 0 && seen.edge <= seen.spots * 0.01, { timeout: PATIENCE, interval: 1_000 })
    .catch(async () => {
      await shot("not-in-view");
      const pane = await browser.execute(() => document.querySelector(".semantra-root:not(.semantra-portals)")?.innerText.slice(0, 600));
      console.log("ERRS", (await browser.execute(() => window.__errs)).slice(0, 4).join("\n----\n"));
      console.log("The pane says:", pane, "canvas:", seen.canvas !== false);
      throw new Error(`${what}: the graph is not wholly in view, ${seen.edge} of ${seen.spots} spots touch the canvas's edge.`);
    });
  console.log(`${what}: ${seen.spots} spots, ${seen.edge} at the edge`);
};

/**
 * A message of the app's own, raised for real: an Obsidian drag that says it is a note when it arrives and nothing
 * when it is read is one the app cannot read, and says so.
 */
const raiseMessage = async () => {
  await browser.executeObsidian(({ app }, path) => {
    const target = document.querySelector(".semantra-root [data-scene-canvas]");
    const file = app.vault.getFileByPath(path);
    let reads = 0;
    Object.defineProperty(app.dragManager, "draggable", { configurable: true, get: () => (reads++ ? null : { type: "file", file }) });
    target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
    delete app.dragManager.draggable;
    app.dragManager.draggable = null;
  }, NOTE);
  await browser.waitUntil(
    () => browser.execute(() => document.querySelector(".semantra-root [data-sonner-toast]")?.textContent.includes("could not be read") === true),
    { timeoutMsg: "The app raised no message." },
  );
  await browser.pause(700);
};

describe(`Semantra (${pluginId}) fits its pane, ${BIG ? "5,000" : "28"} notes`, function () {
  this.timeout(2 * PATIENCE);

  before(async () => {
    // Kept for a failure: a crashed Scene says why only on the console.
    await browser.execute(() => {
      window.__errs = [];
      const log = console.error.bind(console);
      console.error = (...args) => {
        window.__errs.push(args.map((a) => String(a?.stack ?? a)).join(" ").slice(0, 1500));
        log(...args);
      };
    });
    await browser.executeObsidian(async ({ app }, path) => {
      await new Promise((done) => app.workspace.onLayoutReady(done));
      window.resizeTo(1440, 900);
      await app.workspace.getLeaf(false).openFile(app.vault.getFileByPath(path));
    }, NOTE);
    await browser.executeObsidianCommand(`${pluginId}:open`);
  });

  it("keeps the start card and a message inside the pane", async () => {
    await $(".semantra-root [data-vault-start-card] button:not([disabled])").waitForDisplayed({ timeout: PATIENCE });
    for (const width of ["full", SIDEBAR]) {
      await setWidth(width);
      await fits(`The start card, at ${width}`);
      await raiseMessage();
      await fits(`A message, at ${width}`);
      await shot(`${width}-start-card-and-message`);
      await browser.execute(() => document.querySelectorAll(".semantra-root [data-sonner-toast] [data-close-button]").forEach((one) => one.click()));
      await $(".semantra-root [data-sonner-toast]").waitForExist({ reverse: true });
      await shot(`${width}-start-card`);
    }
  });

  it("shows the whole vault in view, its controls clear of the status bar", async () => {
    await $(".semantra-root [data-vault-start-card]").$("button*=Show the whole vault").click();
    await $(".semantra-root [data-vault-start-card]").waitForExist({ reverse: true });
    // The store build asks about Similar once something is drawn.
    if (process.env.SEMANTRA_E2E_EDITION === "public") {
      const dialog = await $(".modal*=Similar");
      await dialog.waitForDisplayed({ timeout: PATIENCE });
      await dialog.$("button=Not now").click();
      await dialog.waitForExist({ reverse: true });
    }
    await graphInView(`The whole vault when first shown, at ${SIDEBAR}`);
    await fits(`The whole vault, at ${SIDEBAR}`);
    await shot(`${SIDEBAR}-whole-vault`);
    // The Filters unfolded: their last rows stay clear of the layout controls and the status bar.
    await $('.semantra-root button[aria-label^="Filters."]').click();
    await $('.semantra-root button[aria-label="Fold the Filters"]').waitForDisplayed();
    await browser.pause(1_000);
    await shot(`${SIDEBAR}-filters-open`);
    await fits(`The Filters unfolded, at ${SIDEBAR}`);
    await $('.semantra-root button[aria-label="Fold the Filters"]').click();
    await setWidth("full");
    await graphInView("The whole vault, after the pane grew to a tab");
    await fits("The whole vault, at full width");
    await shot("full-whole-vault");
    await setWidth(SIDEBAR);
    await graphInView("The whole vault, back in the sidebar");
    await fits(`The whole vault, back at ${SIDEBAR}`);
  });

  it("fits the graph again once it is grouped", async () => {
    const group = await $('.semantra-root button[aria-label="Group on or off"], .semantra-root button[aria-label="Group"]');
    await group.click();
    // Past the layout's first moves, which carry the graph off the frame it had.
    await browser.pause(BIG ? 20_000 : 5_000);
    await graphInView(`The grouped vault, at ${SIDEBAR}`);
    await fits(`The grouped vault, at ${SIDEBAR}`);
    await shot(`${SIDEBAR}-grouped`);
  });
});
