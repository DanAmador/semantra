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
/** The name the graph shows for it: its heading (`Note 0` in the big vault), which search and the Inspector go by. */
const NOTE_TITLE = BIG ? "Note 0" : "Lisbon";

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

/** The Panels of the pane's strip whose contents must be whole at every width (ticket 309). */
const PANELS = [
  ["node-details", "Inspector"],
  ["datasets", "Datasets"],
  ["hierarchy-explorer", "Queries"],
];

/** The pane widths a sidebar is checked at; "full" is Semantra as a tab of its own. */
const WIDTHS = [300, 400, 520, "full", 300];

/**
 * Runs inside Obsidian: what is wrong with the open Panel `id`'s layout, in words; empty when nothing is. Its whole
 * box is inside the pane, nothing else is drawn over any part of it, and nothing in it is wider than its room.
 */
const panelFaults = (id) => {
  const panel = document.querySelector(`.semantra-root [data-semantra-panel="${id}"]`);
  if (!panel?.checkVisibility()) return ["it is not open"];
  const pane = panel.closest("[data-docked-layout]").getBoundingClientRect();
  const box = panel.getBoundingClientRect();
  const faults = [];
  // Beside the graph it gets at least 240 px less the 35 px strip; covering it, the pane less the strip.
  if (box.width < Math.min(240, pane.width) - 36) faults.push(`it is only ${Math.round(box.width)} px wide`);
  if (box.left < pane.left - 1 || box.right > pane.right + 1) faults.push("it sticks out of the pane");
  if (panel.scrollWidth > panel.clientWidth + 1) faults.push(`its contents are ${panel.scrollWidth} px in ${panel.clientWidth}`);
  const over = new Set();
  for (let x = box.left + 2; x < box.right - 1; x += 8) {
    for (let y = box.top + 2; y < box.bottom - 1; y += 16) {
      const top = document.elementFromPoint(x, y);
      // Obsidian's own notices, status bar and sidebar resize handle float over every pane.
      if (!top || panel.contains(top) || top.closest(".notice, .status-bar, .workspace-leaf-resize-handle, [data-sonner-toaster]")) continue;
      over.add(`${top.tagName.toLowerCase()} at ${Math.round(x - pane.left)}px`);
    }
  }
  if (over.size) faults.push(`under ${[...over].slice(0, 3).join(", ")}`);
  // A value squeezed to a letter a line.
  for (const value of panel.querySelectorAll("[data-triple-value] > :first-child")) {
    if (value.textContent.trim().length > 4 && value.getBoundingClientRect().width < 40) faults.push(`"${value.textContent}" is squeezed`);
  }
  // A row's name squeezed into a thread of letters.
  for (const name of panel.querySelectorAll("[data-dataset-row] button[data-pane-opener], [data-query-row-id] button[aria-expanded]")) {
    if (name.getBoundingClientRect().width < 90) faults.push(`"${name.textContent}" is squeezed`);
  }
  // A name or a detail cut off with an ellipsis.
  for (const line of panel.querySelectorAll("*")) {
    if (line.clientWidth === 0 || line.scrollWidth <= line.clientWidth + 1) continue;
    const { textOverflow, overflowX } = getComputedStyle(line);
    if (textOverflow === "ellipsis") faults.push(`"${line.textContent}" is cut short`);
    // A list that scrolls sideways hides the end of its rows.
    else if (overflowX === "auto" || overflowX === "scroll") faults.push(`a list is ${line.scrollWidth} px in ${line.clientWidth}`);
  }
  return faults;
};

const panelTab = (label) => $(`.semantra-root .dv-tab[aria-label="${label}"]`);

/** A tab's icon is its upper half; an open tab has its close cross under it, at the middle. */
const clickTab = async (label) => (await panelTab(label)).click({ y: -12 });

/** Unfolds the strip on this Panel; a click on the tab already showing would fold it again. */
const openPanel = async (id, label) => {
  // A notice lies over the strip's top tabs until it is clicked away.
  await browser.execute(() => document.querySelectorAll(".notice").forEach((notice) => notice.click()));
  await $(".notice").waitForExist({ reverse: true });
  const panel = await $(`.semantra-root [data-semantra-panel="${id}"]`);
  if (!(await panel.isExisting()) || !(await panel.isDisplayed())) await clickTab(label);
  await panel.waitForDisplayed();
};

/** Picks NOTE's node through Semantra's own search, which "/" opens. */
const selectNote = async () => {
  // The pane hears its keys only while the focus is inside it.
  await $(".semantra-root [data-scene-canvas]").waitForExist();
  await browser.execute(() => document.querySelector(".semantra-root [data-scene-canvas]").focus());
  await browser.keys("/");
  const input = await $('textarea[aria-label="Query composer"]');
  await input.waitForDisplayed({ timeoutMsg: "The search did not open." });
  await input.setValue(NOTE_TITLE);
  // The row of this very file: other names match too, and 5,000 notes take a while to be searched.
  const row = await $(`[cmdk-item][data-value^="scene-node:"][data-value$="${NOTE}"]`);
  await row.waitForDisplayed({ timeout: PATIENCE, timeoutMsg: `The search offered no row for ${NOTE}.` });
  await row.click();
  await input.waitForDisplayed({ reverse: true });
};

const setWidth = async (width) => {
  if (width === "full") return openFullWidth();
  await browser.executeObsidian(async ({ app }, type, px) => {
    let leaf = app.workspace.getLeavesOfType(type)[0];
    if (leaf?.getRoot() !== app.workspace.rightSplit) {
      app.workspace.detachLeavesOfType(type);
      leaf = app.workspace.getRightLeaf(false);
      await leaf.setViewState({ type, active: true });
    }
    await app.workspace.revealLeaf(leaf);
    app.workspace.rightSplit.setSize(px);
  }, viewType, width);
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

/** Nothing on screen asks about Similar or speaks of it: a pass that was going to would have by now. */
const noSimilarMessage = async (when) => {
  await browser.pause(5_000);
  const said = await browser.execute(() =>
    [...document.querySelectorAll(".modal, .notice, [data-sonner-toast]:not([data-removed='true'])")].map((one) => one.textContent).filter((text) => text.includes("Similar")),
  );
  await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, `similar-${when.toLowerCase().replaceAll(" ", "-")}.png`));
  assert.deepEqual(said, [], `A Similar message is on screen ${when}.`);
};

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

  it("shows the whole vault for a command sent from a closed pane", async () => {
    const open = () => browser.executeObsidian(({ app }, type) => app.workspace.getLeavesOfType(type).length, viewType);
    assert.equal(await open(), 0, "The pane was open before the command.");
    // Nothing has been read yet: the command opens the pane and has to be kept until the vault is in.
    await browser.executeObsidianCommand(`${pluginId}:show-vault`);
    const inSidebar = await browser.executeObsidian(({ app }, type) => app.workspace.getLeavesOfType(type)[0]?.getRoot() === app.workspace.rightSplit, viewType);
    assert.equal(inSidebar, true, "Show the whole vault did not open the pane in the right sidebar.");
    await sceneDraws("in the sidebar");
  });

  if (process.env.SEMANTRA_E2E_EDITION === "public") {
    it("asks about Similar only when it is needed, and takes no for an answer", async () => {
      await noSimilarMessage("after Show the whole vault");
      await browser.executeObsidianCommand(`${pluginId}:group-by-meaning`);
      const dialog = await $(".modal*=Similar");
      await dialog.waitForDisplayed({ timeout: PATIENCE, timeoutMsg: "Group notes by meaning did not ask about Similar." });
      await dialog.$("button=Not now").click();
      await dialog.waitForExist({ reverse: true });
      await noSimilarMessage("after Not now");
    });

    it("says nothing of Similar after a no and a reload", async () => {
      // Obsidian saves its layout a while after a change: saved now, so the reload brings the pane back.
      await browser.executeObsidian(async ({ app }) => {
        await app.workspace.saveLayout();
        window.semantraE2eOldPage = true;
        setTimeout(() => app.commands.executeCommandById("app:reload"), 100);
      });
      await browser.waitUntil(() => browser.execute(() => !window.semantraE2eOldPage && window.app?.workspace?.layoutReady === true).catch(() => false), {
        timeout: PATIENCE,
        timeoutMsg: "Obsidian did not come back from its reload.",
      });
      await browser.executeObsidianCommand(`${pluginId}:show-vault`);
      await sceneDraws("after a reload");
      await noSimilarMessage("after a reload");
    });

    it("gives the message that needs Similar a button to the setting that turns it on", async () => {
      await browser.executeObsidianCommand(`${pluginId}:group-by-meaning`);
      const message = await $("[data-sonner-toast]*=cannot be grouped by meaning");
      await message.waitForDisplayed({ timeout: PATIENCE, timeoutMsg: "Nothing said why the notes were not grouped." });
      // The message slides in.
      await browser.pause(1_000);
      await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "similar-off-message.png"));
      const button = await message.$("button=Open settings");
      // The whole button is inside the pane with nothing over it: in a sidebar a wide message cuts it off.
      const whole = await browser.execute((one) => {
        const pane = one.closest(".semantra-root").getBoundingClientRect();
        const box = one.getBoundingClientRect();
        const reached = [box.left + 2, box.right - 2].every((x) => one.contains(document.elementFromPoint(x, box.top + box.height / 2)));
        return reached && box.left >= pane.left && box.right <= pane.right;
      }, button);
      assert.equal(whole, true, "The button is cut off or covered.");
      const main = await browser.getWindowHandle();
      await button.click();
      // Obsidian shows its settings in a window of their own, or over this one: a person's setting decides.
      await browser.waitUntil(
        async () => (await browser.getWindowHandles()).length > 1 || (await $(".modal.mod-settings").isExisting()),
        { timeoutMsg: "The button did not open Obsidian's settings." },
      );
      const settingsWindow = (await browser.getWindowHandles()).find((handle) => handle !== main);
      if (settingsWindow) await browser.switchToWindow(settingsWindow);
      try {
        const turnOn = await $(".modal.mod-settings").$("button=Turn on and download");
        await turnOn.waitForDisplayed({ timeoutMsg: "The button did not open the settings that turn Similar on." });
        await turnOn.scrollIntoView({ block: "center" });
        await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "similar-settings.png"));
      } finally {
        await browser.switchToWindow(main);
        await browser.executeObsidian(({ app }) => app.setting.close());
      }
      await browser.waitUntil(async () => (await browser.getWindowHandles()).length === 1, { timeoutMsg: "The settings stayed open." });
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

  it("sends typed words to Wikidata only when its row is picked", async () => {
    // Every request the window makes is recorded: fetch as it is called, everything else as the browser logs it.
    await browser.execute(() => {
      window.semantraSent = [];
      const send = window.fetch;
      window.fetch = (input, init) => {
        window.semantraSent.push(String(input?.url ?? input));
        return send.call(window, input, init);
      };
    });
    const toWikimedia = () =>
      browser.execute(() => {
        const outside = /^https?:\/\/([\w-]+\.)*(wikidata\.org|wikimedia\.org|wikipedia\.org|wmcloud\.org)\//;
        const logged = performance.getEntriesByType("resource").map(({ name }) => name);
        return { asked: window.semantraSent.filter((url) => outside.test(url)), logged: logged.filter((url) => outside.test(url)) };
      });

    await $(".semantra-root [data-scene-canvas]").waitForExist();
    await browser.execute(() => document.querySelector(".semantra-root [data-scene-canvas]").focus());
    await browser.keys("/");
    const input = await $('textarea[aria-label="Query composer"]');
    await input.waitForDisplayed({ timeoutMsg: "The search did not open." });
    await input.click();
    await browser.keys([..."Travel"]);
    const row = await $("[cmdk-item]*=Search Wikidata for");
    await row.waitForDisplayed({ timeoutMsg: "The search has no Search Wikidata row." });
    // Longer than the search's own waits, so a request on its way would be in the record.
    await browser.pause(2_000);
    assert.deepEqual(await toWikimedia(), { asked: [], logged: [] }, "Typing sent a request.");
    // The vault's search names each note; its own `find` row does not say it a second time.
    if (!BIG) assert.equal(await $("[cmdk-item]*=Bring Travel into").isExisting(), false, "A note is offered twice.");
    await row.scrollIntoView({ block: "end" });
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "search-typed.png"));

    await row.click();
    await browser.waitUntil(async () => (await toWikimedia()).asked.length > 0, { timeoutMsg: "Picking the row sent nothing." });
    await $("[cmdk-item]*=Search Wikidata for").waitForExist({ reverse: true });
    await $("[cmdk-item]*=Searching Wikidata").waitForExist({ reverse: true, timeout: PATIENCE });
    await browser.pause(1_000);
    const { asked } = await toWikimedia();
    assert.equal(asked.length, 1, `Picking the row sent ${asked.length} requests: ${asked.join(", ")}`);
    assert.match(asked[0], /wikidata\.org\/.*search=Travel/);
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "search-wikidata.png"));
    await browser.keys("Escape");
    await input.waitForDisplayed({ reverse: true });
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

  it("shows each Panel whole, beside the graph or over it, at every width", async () => {
    const bad = [];
    for (const [step, width] of WIDTHS.entries()) {
      await setWidth(width);
      // The Inspector with a note in it: its name, its values, its date.
      await selectNote();
      for (const [id, label] of PANELS) {
        await openPanel(id, label);
        // dockview and the pane's own resize come to rest.
        await browser.pause(700);
        const faults = await browser.execute(panelFaults, id);
        if (id === "node-details") {
          const text = await $(`.semantra-root [data-semantra-panel="${id}"]`).getText();
          // A crashed Panel says why under its folded Details, which only textContent reads.
          const said = () => browser.execute((panel) => document.querySelector(`.semantra-root [data-semantra-panel="${panel}"]`)?.closest(".dv-view")?.textContent.slice(0, 900), id);
          if (!text.includes(NOTE_TITLE)) faults.push(`it does not show the chosen note, it says: ${await said()}`);
          if (/\b\d{12,}\b/.test(text)) faults.push("it shows a raw time");
          if (/imported-[\w-]+/.test(text)) faults.push("it shows the source's id");
        }
        if (faults.length) bad.push(`${label} at ${width}: ${faults.join("; ")}`);
        await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, `panel-${step}-${width}-${id}.png`));
      }
    }
    assert.deepEqual(bad, []);
    // Fold the strip again: the next check looks at the graph.
    await clickTab(PANELS.at(-1)[1]);
  });

  it("draws the Scene in the sidebar and at full width, light and dark", async () => {
    // A note left picked by the checks above dims the rest to about the floor counted here.
    await browser.execute(() => document.querySelector(".semantra-root [data-scene-canvas]").focus());
    await browser.keys("Escape");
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
