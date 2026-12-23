// The plugin after a reload, on the 5,000-note vault: Obsidian brings the Semantra pane back, and the
// start card must count the vault's notes with nobody touching anything. Every reload finds all the notes
// changed and no index, as after a sync, so Obsidian is busy indexing while the plugin reads: a warm
// reload passes even when the plugin's read waits its turn behind that (ticket 308).
import { readdirSync, utimesSync } from "node:fs";
import { join } from "node:path";

import { browser } from "@wdio/globals";

import { PLUGIN_ID } from "../scripts/plan.mjs";

const pluginId = PLUGIN_ID[process.env.SEMANTRA_E2E_EDITION];
const viewType = `${pluginId}-view`;

const RELOADS = 5;
/** How long a reloaded Obsidian may take to count the notes: the bug showed "0 notes" for over this long. */
const PATIENCE = 45_000;

/** The start card's words, and whether its whole-vault button can be pressed. */
const readCard = () =>
  browser.execute(() => {
    const card = document.querySelector("[data-vault-start-card]");
    const whole = [...(card?.querySelectorAll("button") ?? [])].find((button) => button.textContent.startsWith("Show the whole vault"));
    return { text: card?.textContent ?? "", ready: Boolean(whole) && !whole.disabled, whole: whole?.textContent ?? "" };
  });

const cardCounts = async (when) => {
  const started = Date.now();
  let card;
  await browser
    .waitUntil(
      async () => {
        card = await readCard();
        return card.ready && /· 5.000 notes$/.test(card.whole);
      },
      { timeout: PATIENCE, interval: 250 },
    )
    .catch(() => {
      throw new Error(`${when}, the start card never counted 5,000 notes. It said: "${card?.text}"`);
    });
  console.log(`${when}: "${card.whole}" after ${((Date.now() - started) / 1000).toFixed(1)} s`);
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
  await browser.waitUntil(() => browser.execute(() => !window.semantraE2eOldPage && window.app?.workspace?.layoutReady === true).catch(() => false), {
    timeout: PATIENCE,
    timeoutMsg: "Obsidian did not come back from its reload.",
  });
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

  for (const [place, open] of Object.entries(PLACES)) {
    it(`counts the notes after each of ${RELOADS} reloads, in the ${place}`, async () => {
      // Closed, then reloaded: a pane opened again in the same session draws what it last had, not the card.
      await browser.executeObsidian(({ app }, type) => app.workspace.detachLeavesOfType(type), viewType);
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
