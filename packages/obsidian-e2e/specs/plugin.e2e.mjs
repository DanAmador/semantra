// packages/obsidian-e2e/specs/plugin.e2e.mjs
// The plugin in a real Obsidian: what only the app can show. Runs in order: each step uses the Obsidian the last one left.
import assert from "node:assert/strict";
import { join } from "node:path";

import { $, browser } from "@wdio/globals";

import { outsideOwnerVault, PLUGIN_ID } from "../scripts/plan.mjs";

import { drawnPixels } from "./drawnPixels.mjs";

const pluginId = PLUGIN_ID[process.env.SEMANTRA_E2E_EDITION];
const viewType = `${pluginId}-view`;

/** Every command the plugin gives Obsidian. A new one is added here too, so a lost one is noticed. */
const COMMANDS = {
  open: "Open Semantra",
  "show-active-note": "Show the open note",
  "local-view": "Local view of the open note",
  "show-vault": "Show the whole vault",
  "group-by-meaning": "Group notes by meaning",
  "check-links": "Check links against Obsidian",
};

const BIG = Boolean(process.env.SEMANTRA_E2E_BIG);

/** A note to open the menu on. */
const NOTE = BIG ? "area-00/topic-00/note-0.md" : "Travel/Lisbon.md";

/** The vault's links between notes that exist, each pair once: 6 from each of the 4 index notes, 4 from each of the other 24. */
const LINKS = 4 * 6 + 24 * 4;
/** The 5,000-note vault's links are drawn at random; it has at least this many. */
const LEAST_BIG_LINKS = 30_000;
/** 5,000 notes take longer to read, to lay out and to draw. */
const PATIENCE = BIG ? 180_000 : 20_000;

/** Coloured pixels a drawn graph has at least; an empty Scene has none. */
const LEAST_DRAWN = 2_000;

const sceneDraws = async (where) => {
  let drawn = 0;
  await browser.waitUntil(async () => (drawn = await browser.execute(drawnPixels)) >= LEAST_DRAWN, {
    timeout: PATIENCE,
    timeoutMsg: `The Scene drew no graph ${where}.`,
  });
  console.log(`Scene drawn ${where}: ${drawn} coloured pixels`);
};

/** Obsidian's own light and dark, as its settings switch them. */
const setTheme = async (theme) => {
  await browser.executeObsidian(({ app }, name) => app.changeTheme(name), theme === "dark" ? "obsidian" : "moonstone");
  await $(`body.theme-${theme}`).waitForExist();
};

/** Semantra as a tab of its own with both sidebars closed, the widest it gets. */
const openFullWidth = () =>
  browser.executeObsidian(async ({ app }, type) => {
    app.workspace.detachLeavesOfType(type);
    app.workspace.leftSplit.collapse();
    app.workspace.rightSplit.collapse();
    const leaf = app.workspace.getLeaf("tab");
    await leaf.setViewState({ type, active: true });
    await app.workspace.revealLeaf(leaf);
  }, viewType);

describe(`Semantra (${pluginId}) in Obsidian`, function () {
  if (BIG) this.timeout(2 * PATIENCE);

  before(async () => {
    await browser.executeObsidian(async ({ app }) => {
      await new Promise((done) => app.workspace.onLayoutReady(done));
      window.resizeTo(1440, 900);
    });
  });

  it("opens the throwaway vault, never the owner's", async () => {
    const opened = await browser.executeObsidian(({ app }) => app.vault.adapter.getBasePath());
    assert.equal(outsideOwnerVault(opened, process.env), outsideOwnerVault(process.env.SEMANTRA_E2E_VAULT, process.env));
  });

  it("registers each command", async () => {
    const commands = await browser.executeObsidian(
      ({ app }, prefix) => Object.fromEntries(Object.values(app.commands.commands).filter(({ id }) => id.startsWith(prefix)).map(({ id, name }) => [id.slice(prefix.length), name])),
      `${pluginId}:`,
    );
    assert.deepEqual(commands, Object.fromEntries(Object.entries(COMMANDS).map(([id, name]) => [id, `Semantra: ${name}`])));
  });

  it("draws the Scene in the sidebar", async () => {
    await browser.executeObsidianCommand(`${pluginId}:open`);
    const inSidebar = await browser.executeObsidian(({ app }, type) => app.workspace.getLeavesOfType(type)[0]?.getRoot() === app.workspace.rightSplit, viewType);
    assert.equal(inSidebar, true, "Open Semantra did not open it in the right sidebar.");
    // With no note open, Semantra draws nothing until it is told what to: the card that asks has this button.
    const wholeVault = await $("button*=Show the whole vault");
    await wholeVault.waitForClickable({ timeout: PATIENCE });
    await wholeVault.click();
    await sceneDraws("in the sidebar");
  });

  if (process.env.SEMANTRA_E2E_EDITION === "public") {
    it("asks before Similar downloads anything, and takes no for an answer", async () => {
      const dialog = await $(".modal*=Similar");
      await dialog.waitForDisplayed();
      await dialog.$("button=Not now").click();
      await dialog.waitForExist({ reverse: true });
    });
  }

  it("finds every link Obsidian finds", async () => {
    // Obsidian reads the notes' links in the background, and the plugin after it: ask until both have them all.
    let said = "";
    await browser.waitUntil(
      async () => {
        await browser.executeObsidianCommand(`${pluginId}:check-links`);
        said = await browser.execute(() => {
          const notices = [...document.querySelectorAll(".notice")].filter((one) => one.textContent.startsWith("Links checked:"));
          const text = notices.at(-1)?.textContent ?? "";
          for (const one of notices) one.click();
          return text;
        });
        const [, found, of, missing] = /^Links checked: ([\d,]+) of ([\d,]+) found, ([\d,]+) missing\./.exec(said) ?? [];
        const count = Number(of?.replaceAll(",", ""));
        const all = BIG ? count >= LEAST_BIG_LINKS : count === LINKS;
        return all && found === of && missing === "0";
      },
      { interval: 500, timeout: PATIENCE, timeoutMsg: "The link check never reported 0 missing." },
    ).catch((error) => {
      throw new Error(`${error.message} It should find ${BIG ? `at least ${LEAST_BIG_LINKS}` : LINKS} links. It last said: "${said}"`);
    });
    console.log(said);
  });

  it("puts Show in Semantra in a file's menu", async () => {
    const note = await $(`.nav-file-title[data-path="${NOTE}"]`);
    const parts = NOTE.split("/").slice(0, -1);
    for (let depth = 1; depth <= parts.length && !(await note.isExisting()); depth += 1) {
      const folder = await $(`.nav-folder-title[data-path="${parts.slice(0, depth).join("/")}"]`);
      const next = depth < parts.length ? `.nav-folder-title[data-path="${parts.slice(0, depth + 1).join("/")}"]` : `.nav-file-title[data-path="${NOTE}"]`;
      if (!(await $(next).isExisting())) await folder.click();
    }
    await note.waitForDisplayed();
    await note.click({ button: "right" });
    const row = await $(".menu").$("div.menu-item-title=Show in Semantra");
    await row.waitForDisplayed({ timeoutMsg: "The file menu has no Show in Semantra." });
    await browser.keys("Escape");
    await $(".menu").waitForExist({ reverse: true });
  });

  it("draws the Scene in the sidebar and at full width, light and dark", async () => {
    for (const width of ["sidebar", "full"]) {
      if (width === "full") await openFullWidth();
      for (const theme of ["light", "dark"]) {
        await setTheme(theme);
        await sceneDraws(`${width === "full" ? "at full width" : "in the sidebar"}, ${theme}`);
        // The layout and the theme's fade have come to rest by then, so the pictures of two runs compare.
        await browser.pause(2_000);
        await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, `${width}-${theme}.png`));
      }
    }
  });
});
