// packages/obsidian-e2e/specs/plugin.e2e.mjs
// The plugin in a real Obsidian: what only the app can show. Runs in order: each step uses the Obsidian the last one left.
import assert from "node:assert/strict";
import { join } from "node:path";

import { $, browser } from "@wdio/globals";

import { outsideOwnerVault, PLUGIN_ID } from "../scripts/plan.mjs";

import { drawnPixels } from "./drawnPixels.mjs";
import { menuAt, menuKind, menuText, rightClick } from "./menus.mjs";
import { MESSAGES_GONE, messagesGone } from "./messages.mjs";

const pluginId = PLUGIN_ID[process.env.SEMANTRA_E2E_EDITION];
const viewType = `${pluginId}-view`;

/** Every command the plugin gives Obsidian. A new one is added here too, so a lost one is noticed. */
const COMMANDS = {
  open: "Open",
  "show-active-note": "Show the open note",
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

/** Coloured pixels a drawn graph has at least; an empty Scene has none. A graph small in the sidebar has about 2,000. */
const LEAST_DRAWN = 500;

/** The download of Similar's runtime and model, and one pass over the small vault. */
const SIMILAR_PATIENCE = 360_000;

/** The other notes of the small vault's Garden folder, its index note included. */
const GARDEN = ["Garden", "Compost", "Bees", "Watering", "Seed swap", "Herb spiral"];
const NOTE_NAMES = [
  ...GARDEN,
  "Tomatoes",
  ...["Travel", "Lisbon", "Kyoto", "Night trains", "Packing list", "Coffee houses", "Harbour walks"],
  ...["Music", "Fado", "Counterpoint", "Tuning", "Listening diary", "Choir", "Field recordings"],
  ...["Reading", "Slow reading", "Marginalia", "Library days", "Essays", "Rereading", "Book club"],
];
/** The vault's notes a Panel's text names, one a line, but `title` itself. */
const neighbours = (title, text) => [...new Set(text.split("\n").map((line) => line.trim()))].filter((line) => line !== title && NOTE_NAMES.includes(line));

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

/** Waits until the thing is on screen, looked up anew each time: the app replaces a page's parts as it loads, and one found early never shows. */
const appears = (selector, options) => browser.waitUntil(() => $(selector).isDisplayed(), options);

/**
 * Runs inside Obsidian: the middle of the purple ring the picked note wears, in a picture of the window. It is not always
 * in the middle of the graph: an open Panel moves it, and so does the magnet of a Similar search.
 */
const pickedNote = async (picture) => {
  const image = new Image();
  image.src = `data:image/png;base64,${picture}`;
  await image.decode();
  const canvas = Object.assign(document.createElement("canvas"), { width: innerWidth, height: innerHeight });
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0, innerWidth, innerHeight);
  const { data } = context.getImageData(0, 0, innerWidth, innerHeight);
  const xs = [];
  const ys = [];
  for (let at = 0; at < data.length; at += 4) {
    const [red, green, blue] = [data[at], data[at + 1], data[at + 2]];
    if (red < 110 || red > 165 || green < 60 || green > 125 || blue < 215) continue;
    const x = (at / 4) % innerWidth;
    const y = Math.floor(at / 4 / innerWidth);
    // Semantra's own buttons are purple too.
    if (document.elementFromPoint(x, y)?.tagName !== "CANVAS") continue;
    xs.push(x);
    ys.push(y);
  }
  const middle = (all) => all.sort((a, b) => a - b)[Math.floor(all.length / 2)];
  const mean = (all) => (Math.min(...all) + Math.max(...all)) / 2;
  if (xs.length < 12) return null;
  // The points far from most of them are something else.
  const [x, y] = [middle([...xs]), middle([...ys])];
  const near = xs.map((one, at) => [one, ys[at]]).filter(([left, top]) => Math.hypot(left - x, top - y) < 80);
  return { x: Math.round(mean(near.map(([left]) => left))), y: Math.round(mean(near.map(([, top]) => top))) };
};

/** Clicks a toolbar button once it stands still: in a pane just opened the bar is still taking in its buttons. */
const clickInBar = async (selector) => {
  let last = null;
  await browser.waitUntil(
    async () => {
      const spot = await browser.execute((one) => {
        const box = document.querySelector(one)?.getBoundingClientRect();
        return box?.width ? `${box.left} ${box.top}` : null;
      }, selector);
      const still = spot !== null && spot === last;
      last = spot;
      return still;
    },
    { interval: 500, timeoutMsg: `${selector} never stood still.` },
  );
  await $(selector).click();
};

/**
 * Opens a Panel from the corner's Panels list: the only way to one the strip has no tab for yet (in Obsidian the strip
 * starts with the Inspector and Queries). The list closes again.
 */
const openFromList = async (label) => {
  // In a narrow pane an open Panel covers the corner.
  const back = await $(".semantra-root").$("button*=Back to graph");
  if (await back.isDisplayed()) await back.click();
  await clickInBar('.semantra-root button[aria-label="Panels"], .semantra-root button[aria-label="Arrangement and Panels"]');
  const list = await $('ul[aria-label="Panels"]');
  await list.waitForDisplayed({ timeoutMsg: "The Panels list did not open." });
  await list.$(`button*=${label}`).click();
  await browser.keys("Escape");
  await list.waitForDisplayed({ reverse: true });
};

/** Unfolds the strip on this Panel; a click on the tab already showing would fold it again. */
const openPanel = async (id, label) => {
  // A notice lies over the strip's top tabs until it is clicked away.
  await browser.execute(() => document.querySelectorAll(".notice").forEach((notice) => notice.click()));
  await $(".notice").waitForExist({ reverse: true });
  const panel = `.semantra-root [data-semantra-panel="${id}"]`;
  // Back from a page, the strip comes back with its Panel a moment after the page has gone.
  if (!(await appears(panel, { timeout: 500 }).catch(() => false))) {
    if (await panelTab(label).isExisting()) await clickTab(label);
    else await openFromList(label);
  }
  await appears(panel, { timeoutMsg: `The ${label} Panel did not open.` });
};

/** Semantra's own search, which "/" opens. */
const openSearch = async () => {
  // The pane hears its keys only while the focus is inside it.
  await $(".semantra-root [data-scene-canvas]").waitForExist();
  await browser.execute(() => document.querySelector(".semantra-root [data-scene-canvas]").focus());
  await browser.keys("/");
  const input = await $('textarea[aria-label="Query composer"]');
  await input.waitForDisplayed({ timeoutMsg: "The search did not open." });
  return input;
};

/** Picks a note's node through the search: it is selected and framed, in the middle of the graph. */
const selectNote = async (title = NOTE_TITLE, path = NOTE) => {
  const input = await openSearch();
  await input.setValue(title);
  // The row of this very file: other names match too, and 5,000 notes take a while to be searched.
  const row = await $(`[cmdk-item][data-value^="scene-node:"][data-value$="${path}"]`);
  await row.waitForDisplayed({ timeout: PATIENCE, timeoutMsg: `The search offered no row for ${path}.` });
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

/** Points to right-click: what is drawn (notes and links), and a grid over the canvas for Groups and empty space. */
const canvasPoints = async () => {
  const drawn = await browser.execute(drawnPixels, true);
  const box = await browser.execute(() => {
    const { left, top, width, height } = document.querySelector(".semantra-root canvas[data-engine]").getBoundingClientRect();
    return { left, top, width, height };
  });
  const grid = [];
  for (let row = 1; row < 8; row += 1) {
    for (let column = 1; column < 10; column += 1) {
      grid.push({ x: Math.round(box.left + (box.width * column) / 10), y: Math.round(box.top + (box.height * row) / 8) });
    }
  }
  // Every third drawn spot: a note is some spots wide, and most of the rest are links.
  return [...grid, ...drawn.filter((_, at) => at % 3 === 0)];
};

/** Obsidian's key for opening, as WebDriver names it: ⌘ on a Mac, Ctrl elsewhere. */
const MOD = process.platform === "darwin" ? "\uE03D" : "\uE009";
const MOD_CLICK = process.platform === "darwin" ? "⌘ Click" : "Ctrl Click";

const modClick = async ({ x, y }) => {
  await browser.action("key").down(MOD).perform(true);
  await browser.action("pointer").move({ x, y, origin: "viewport" }).pause(100).down({ button: 0 }).up({ button: 0 }).perform(true);
  await browser.action("key").up(MOD).perform();
};

describe(`Semantra (${pluginId}) in Obsidian`, function () {
  if (BIG) this.timeout(2 * PATIENCE);

  before(async () => {
    await browser.executeObsidian(async ({ app }) => {
      await new Promise((done) => app.workspace.onLayoutReady(done));
      window.resizeTo(1440, 900);
    });
  });

  // The stand-in in a browser (pnpm e2e:browser) opens no vault on disk.
  if (!process.env.SEMANTRA_E2E_BROWSER) {
    it("opens the throwaway vault, never the owner's", async () => {
      const opened = await browser.executeObsidian(({ app }) => app.vault.adapter.getBasePath());
      assert.equal(outsideOwnerVault(opened, process.env), outsideOwnerVault(process.env.SEMANTRA_E2E_VAULT, process.env));
    });
  }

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

    it("asks again when Group by meaning is picked after a no, and has the button that turns Similar on in its settings", async () => {
      // Picking it is the ask: a no stands only until then.
      await browser.executeObsidianCommand(`${pluginId}:group-by-meaning`);
      const dialog = await $(".modal*=Similar");
      await dialog.waitForDisplayed({ timeout: PATIENCE, timeoutMsg: "Group notes by meaning did not ask about Similar again." });
      await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "similar-asks-again.png"));
      await dialog.$("button=Not now").click();
      await dialog.waitForExist({ reverse: true });
      await noSimilarMessage("after a second Not now");

      const main = await browser.getWindowHandle();
      await browser.executeObsidian(({ app }, id) => {
        app.setting.open();
        app.setting.openTabById(id);
      }, pluginId);
      // Obsidian shows its settings in a window of their own, or over this one: a person's setting decides.
      await browser.waitUntil(
        async () => (await browser.getWindowHandles()).length > 1 || (await $(".modal.mod-settings").isExisting()),
        { timeoutMsg: "Obsidian's settings did not open." },
      );
      const settingsWindow = (await browser.getWindowHandles()).find((handle) => handle !== main);
      if (settingsWindow) await browser.switchToWindow(settingsWindow);
      try {
        const turnOn = await $(".modal.mod-settings").$("button=Turn on and download");
        await turnOn.waitForDisplayed({ timeoutMsg: "Semantra's settings have no button that turns Similar on." });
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
    // Every request the window makes is recorded: fetch and Obsidian's own requestUrl as they are called, everything
    // else as the browser logs it. requestUrl hands its request to Obsidian's main process, so it is seen on the way there.
    await browser.execute(() => {
      window.semantraSent = [];
      const send = window.fetch;
      window.fetch = (input, init) => {
        window.semantraSent.push(String(input?.url ?? input));
        return send.call(window, input, init);
      };
      const ipc = window.electron?.ipcRenderer;
      if (!ipc) return;
      for (const name of ["send", "invoke"]) {
        const pass = ipc[name];
        ipc[name] = (channel, ...args) => {
          const url = args.map((arg) => arg?.url).find((one) => typeof one === "string");
          if (url) window.semantraSent.push(url);
          return pass.call(ipc, channel, ...args);
        };
      }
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
    // Fold the strip again before judging: the next checks look at the graph, a failure here or not.
    await clickTab(PANELS.at(-1)[1]);
    assert.deepEqual(bad, []);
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

  it("closes each right-click menu on Esc and stays in Semantra", async () => {
    // A note's tab behind Semantra's: that is where Obsidian's own Escape would go back to.
    await browser.executeObsidian(async ({ app }, path) => {
      app.workspace.detachLeavesOfType("markdown");
      await app.workspace.getLeaf("tab").openFile(app.vault.getFileByPath(path));
    }, NOTE);
    await openFullWidth();
    await sceneDraws("in a tab of its own");
    const inFront = () => browser.executeObsidian(({ app }) => app.workspace.activeLeaf?.view.getViewType());
    assert.equal(await inFront(), viewType);
    const left = new Set(["graph", "note", "group"]);
    for (const point of await canvasPoints()) {
      await rightClick(point);
      // The menu opens on the button's release; a point over a Panel or a button opens none.
      const text = await browser.waitUntil(() => browser.execute(menuText), { timeout: 500, interval: 50 }).catch(() => null);
      if (text === null) continue;
      const kind = menuKind(text);
      const first = left.has(kind);
      if (first) await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, `menu-${kind}.png`));
      await browser.keys("Escape");
      await browser.waitUntil(async () => (await browser.execute(menuText)) === null, { timeout: 5_000, timeoutMsg: `Esc left the ${kind} menu open.` });
      // Obsidian would have changed tabs by now.
      await browser.pause(300);
      assert.equal(await inFront(), viewType, `Esc on the ${kind} menu left Semantra.`);
      if (first) {
        await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, `menu-${kind}-after-esc.png`));
        left.delete(kind);
        console.log(`Esc closed the ${kind} menu and Semantra stayed in front`);
      }
      if (left.size === 0) break;
    }
    assert.deepEqual([...left], [], "No point of the Scene opened these menus.");
  });

  it("opens a note on Cmd-click (Ctrl off a Mac), from the sidebar and from a tab, the graph still in view", async () => {
    for (const where of ["sidebar", "tab"]) {
      // From a tab: Semantra lies over a note's tab, in the same tab group, which is where a new tab would go.
      await browser.executeObsidian(async ({ app }, path, over) => {
        app.workspace.detachLeavesOfType("markdown");
        if (over) await app.workspace.getLeaf("tab").openFile(app.vault.getFileByPath(path));
      }, NOTE, where === "tab");
      await setWidth(where === "tab" ? "full" : 400);
      await sceneDraws(`before the click, in the ${where}`);
      await browser.pause(3_000);
      // 5,000 notes drift for minutes, so the note under a point becomes its neighbour: they are held still.
      await $('.semantra-root button[aria-label="Pause simulation"]').click();

      const noteAt = async (point) => {
        const text = await menuAt(point, BIG ? 200 : 0);
        return text !== null && menuKind(text) === "note" && text.includes("Open note") ? { point, text } : null;
      };
      // On a loaded machine the view may still be zooming out: a note counts once the same spot has it twice.
      let found = null;
      for (let attempt = 0; attempt < 5 && !found; attempt += 1) {
        for (const point of await canvasPoints()) {
          const first = await noteAt(point);
          if (!first) continue;
          await browser.pause(2_000);
          const again = await noteAt(point);
          if (again?.text === first.text) found = again;
          break;
        }
      }
      assert.ok(found, `No point of the Scene is a note, in the ${where}.`);
      assert.ok(found.text.includes(`Open note${MOD_CLICK}`), `The menu row shows no shortcut: ${found.text}`);

      // Which markdown files are on screen in the main area, by every name the graph could give them.
      const inView = () =>
        browser.executeObsidian(({ app }) =>
          app.workspace
            .getLeavesOfType("markdown")
            .filter((leaf) => leaf.getRoot() === app.workspace.rootSplit && leaf.view.file && leaf.view.containerEl.checkVisibility())
            .map(({ view }) => [view.file.basename, app.metadataCache.getFileCache(view.file)?.headings?.[0]?.heading].filter(Boolean)),
        );
      assert.deepEqual(await inView(), [], `A note was on screen before the click, in the ${where}.`);
      if (where === "tab") {
        // The row that names the click, for the picture: taken once the menu has faded in.
        await rightClick(found.point);
        await browser.pause(1_000);
        await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "mod-click-menu.png"));
        await browser.keys("Escape");
        await browser.waitUntil(async () => (await browser.execute(menuText)) === null);
      }
      await modClick(found.point);
      let shown = [];
      await browser.waitUntil(async () => (shown = await inView()).length > 0, { timeout: PATIENCE, timeoutMsg: `Cmd-click opened no note, from the ${where}.` });
      assert.equal(shown.length, 1, `Cmd-click opened ${shown.length} notes, from the ${where}.`);
      assert.ok(shown[0].some((name) => found.text.startsWith(name)), `It opened ${shown[0].join(" / ")}, the note was ${found.text}`);
      // Off the graph, so no preview lies over it.
      await browser.action("pointer").move({ x: 2, y: 2, origin: "viewport" }).perform();
      assert.equal(
        await browser.executeObsidian(({ app }, type) => app.workspace.getLeavesOfType(type)[0].view.containerEl.checkVisibility(), viewType),
        true,
        `The note opened over the graph, from the ${where}.`,
      );
      await sceneDraws(`beside the note, from the ${where}`);
      await browser.pause(2_000);
      await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, `mod-click-${where}.png`));
      await $('.semantra-root button[aria-label="Resume simulation"]').click();
    }
  });

  // On 28 notes; the other side, between the notes of 5,000, is in reload.e2e.mjs.
  if (!BIG) {
    it("still opens a connection's menu on the connection", async () => {
      await browser.executeObsidian(({ app }) => app.workspace.detachLeavesOfType("markdown"));
      await openFullWidth();
      await sceneDraws("for the right-clicks");
      await browser.pause(3_000);
      const seen = new Set();
      // Links are grey lines, so they are looked for among what is lit and has no colour: all over the graph rather than row
      // by row, which starts along a Group's edge, and with the button held as a hand does, so the link under it is read.
      const lit = await browser.execute(drawnPixels, true, true);
      const spread = lit.map((point, at) => ({ point, turn: (at * 37) % lit.length })).sort((a, b) => a.turn - b.turn);
      for (const { point } of spread) {
        const text = await menuAt(point, 200);
        if (text === null) continue;
        seen.add(menuKind(text));
        if (seen.has("link")) break;
      }
      assert.ok(seen.has("link"), `No point of the Scene opened a connection's menu, only: ${[...seen].join(", ")}`);
    });
  }

  it("says what it shows, and one click leads from one note and from one folder to the whole vault", async () => {
    await setWidth(300);
    const line = () => browser.execute(() => document.querySelector(".semantra-root [data-vault-shown]")?.textContent ?? null);
    const says = async (words) => {
      let said;
      await browser.waitUntil(async () => (said = await line()) === words, { timeout: PATIENCE }).catch(() => {
        throw new Error(`The pane never said ${JSON.stringify(words)}, it said ${JSON.stringify(said)}.`);
      });
    };
    const remembered = () => browser.executeObsidian(({ app }, type) => app.loadLocalStorage(`${type}:shown`), viewType);
    // A toast may be up (Similar starting): none may lie on the line or its cross.
    const covered = () =>
      browser.execute(() => {
        const line = document.querySelector(".semantra-root [data-vault-shown]").getBoundingClientRect();
        return [...document.querySelectorAll(".semantra-root [data-sonner-toast]")]
          .filter((toast) => {
            const box = toast.getBoundingClientRect();
            return box.top < line.bottom && box.bottom > line.top && box.left < line.right && box.right > line.left;
          })
          .map((toast) => toast.textContent);
      });
    const backToWholeVault = async () => {
      assert.deepEqual(await covered(), [], "A toast lies on the line.");
      await $('.semantra-root [data-vault-shown] button[aria-label="Show the whole vault"]').click();
      await says(null);
      await browser.waitUntil(async () => (await remembered())?.kind === "whole", { timeout: PATIENCE, timeoutMsg: "The cross did not lead to the whole vault." });
      await sceneDraws("after the cross");
    };

    await browser.executeObsidian(async ({ app }, path) => app.workspace.getLeaf("tab").openFile(app.vault.getFileByPath(path)), NOTE);
    await browser.executeObsidianCommand(`${pluginId}:show-active-note`);
    await says(`${NOTE.split("/").at(-1).replace(/\.md$/, "")} and its links`);
    await sceneDraws("with one note");
    // The camera and the names come to rest, for the picture.
    await browser.pause(5_000);
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "one-note.png"));
    await backToWholeVault();
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "whole-after-cross.png"));

    const folder = NOTE.split("/")[0];
    await browser.executeObsidian(async ({ app }) => {
      app.workspace.leftSplit.expand();
      await app.workspace.revealLeaf(app.workspace.getLeavesOfType("file-explorer")[0]);
    });
    await $(`.nav-folder-title[data-path="${folder}"]`).click({ button: "right" });
    const row = await $(".menu").$("div.menu-item-title=Show in Semantra");
    await row.waitForDisplayed({ timeoutMsg: "The folder menu has no Show in Semantra." });
    await row.click();
    await says(`The ${folder} folder`);
    await sceneDraws("with one folder");
    await browser.pause(3_000);
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "one-folder.png"));
    await backToWholeVault();
  });

  it("searches from the magnifier, the notes by their names", async () => {
    await setWidth("full");
    await sceneDraws("before the magnifier");
    await clickInBar('.semantra-root button[aria-label="Search"]');
    const input = await $('textarea[aria-label="Query composer"]');
    await input.waitForDisplayed({ timeoutMsg: "The magnifier opened no search." });
    await input.setValue(NOTE_TITLE);
    await $(`[cmdk-item][data-value^="scene-node:"][data-value$="${NOTE}"]`).waitForDisplayed({ timeout: PATIENCE, timeoutMsg: `The search offered no row for ${NOTE}.` });
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "magnifier-search.png"));
    await browser.keys("Escape");
    // The first Escape may only empty the field.
    if (await input.isDisplayed()) await browser.keys("Escape");
    await input.waitForDisplayed({ reverse: true });
  });

  it("offers Group by meaning in the Group menu", async () => {
    await clickInBar('.semantra-root button[aria-label="Grouping options"]');
    // With a grouping on, the choices are behind the word for what groups now.
    const key = await $('button[aria-label^="Group by key:"]');
    await key.waitForDisplayed({ timeoutMsg: "The Group menu did not open." });
    await key.click();
    const menu = await $('[role="menu"][aria-label="Group by"]');
    await menu.waitForDisplayed({ timeoutMsg: "The group keys did not open." });
    await menu.$('[role="menuitemradio"]*=Meaning').waitForDisplayed({ timeoutMsg: "The Group menu has no Meaning." });
    // The menu fades in, for the picture.
    await browser.pause(700);
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "group-menu.png"));
    await browser.keys("Escape");
    await menu.waitForExist({ reverse: true });
    await browser.pause(500);
    await browser.keys("Escape");
    await $('[aria-label="Grouping properties"]').waitForExist({ reverse: true, timeoutMsg: "Esc did not close the Group menu." });
  });

  it("gives a clicked note an Open button, which opens it", async function () {
    if (BIG) this.skip();
    await browser.executeObsidian(({ app }) => app.workspace.detachLeavesOfType("markdown"));
    await setWidth("full");
    await sceneDraws("before a note is clicked");
    const letGo = async () => {
      await browser.execute(() => document.querySelector(".semantra-root [data-scene-canvas]").focus());
      await browser.keys("Escape");
    };
    /** What the card names, when it has Open and one note alone is picked. */
    const picked = () =>
      browser.execute(() => {
        const card = document.querySelector('.semantra-root [aria-label="Selection"]');
        const open = card && [...card.querySelectorAll("button")].some((button) => button.textContent.trim() === "Open");
        return open ? card.innerText.split("\n")[0].trim() : null;
      });
    let title = null;
    // What is drawn is notes, links and Groups' edges: the first click that picks one note alone serves.
    for (const point of await canvasPoints()) {
      await browser.action("pointer").move(point).down().up().perform();
      await browser.pause(400);
      const name = await picked();
      if (NOTE_NAMES.includes(name)) {
        title = name;
        break;
      }
      await letGo();
    }
    assert.ok(title, "No click on the graph gave a note an Open button.");
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "clicked-note.png"));
    await $('.semantra-root [aria-label="Selection"]').$("button=Open").click();
    const opened = () => browser.executeObsidian(({ app }) => app.workspace.getLeavesOfType("markdown").map((leaf) => leaf.view.file?.basename));
    await browser.waitUntil(async () => (await opened()).includes(title), { timeoutMsg: `Open did not open ${title}.` });
    // A picked note dims the rest of the graph, which the later steps look at.
    await letGo();
    await $('.semantra-root [aria-label="Selection"]').waitForExist({ reverse: true });
  });

  it("moves the graph to the note opened in Obsidian", async function () {
    if (BIG) this.skip();
    await browser.executeObsidian(({ app }) => app.workspace.detachLeavesOfType("markdown"));
    await setWidth(400);
    const openInObsidian = (path) => browser.executeObsidian(async ({ app }, one) => app.workspace.getLeaf("tab").openFile(app.vault.getFileByPath(one)), path);
    const says = async (words) => {
      let said;
      await browser
        .waitUntil(async () => (said = await browser.execute(() => document.querySelector(".semantra-root [data-vault-shown]")?.textContent ?? null)) === words, { timeout: PATIENCE })
        .catch(() => {
          throw new Error(`The pane never said ${JSON.stringify(words)}, it said ${JSON.stringify(said)}.`);
        });
    };
    await openInObsidian(NOTE);
    await browser.executeObsidianCommand(`${pluginId}:show-active-note`);
    await says(`${NOTE_TITLE} and its links`);
    // No command this time: opening another note is enough.
    await openInObsidian("Travel/Kyoto.md");
    await says("Kyoto and its links");
    await sceneDraws("after following the open note");
    await browser.pause(3_000);
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "followed-note.png"));
    await $('.semantra-root [data-vault-shown] button[aria-label="Show the whole vault"]').click();
    await says(null);
  });

  it("takes a path's end by its typed name, the shortcuts at rest, and names the notes on the way", async () => {
    await setWidth("full");
    await sceneDraws("before the path");
    await selectNote();
    const field = () => $('.semantra-root input[aria-label="End note of the path"]');
    await browser.execute(() => document.querySelector(".semantra-root [data-scene-canvas]").focus());
    await browser.keys("p");
    await (await field()).waitForDisplayed({ timeoutMsg: "P showed no field for the path's end." });
    await browser.waitUntil(() => browser.execute(() => document.activeElement?.getAttribute("aria-label") === "End note of the path"), {
      timeoutMsg: "The field did not take the focus.",
    });

    /** What a shortcut would have opened or said. */
    const fired = () =>
      browser.execute(() => ({
        search: Boolean(document.querySelector('textarea[aria-label="Query composer"]')?.checkVisibility()),
        dialogs: [...document.querySelectorAll('.semantra-root [role="dialog"]')].filter((one) => one.checkVisibility()).length,
        messages: [...document.querySelectorAll(".semantra-root [data-sonner-toast]")].map((one) => one.textContent).filter((text) => /path/i.test(text)),
        fields: document.querySelectorAll(".semantra-root [data-path-end]").length,
      }));
    const rested = { search: false, dialogs: 0, messages: [], fields: 1 };
    // The focus is on the graph, as after a drag of it: T, /, ? and G are shortcuts there, and rest.
    for (const key of ["t", "/", "?", "g"]) {
      await browser.execute(() => document.querySelector(".semantra-root [data-scene-canvas]").focus());
      await browser.keys(key);
      await browser.pause(300);
      assert.deepEqual(await fired(), rested, `"${key}" fired a shortcut while the path waited.`);
      assert.ok((await (await field()).getValue()).endsWith(key), `"${key}" did not go to the field.`);
    }

    const end = BIG ? "Note 4321" : "Choir";
    await (await field()).setValue(end);
    const first = await $(".semantra-root [data-path-end] [role=option][aria-selected=true]");
    await first.waitForDisplayed({ timeoutMsg: `The field suggested nothing for ${end}.` });
    assert.ok((await first.getText()).includes(end), `The first suggestion is ${await first.getText()}.`);
    assert.deepEqual(await fired(), rested);
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "path-typing.png"));
    await browser.keys("Enter");
    await (await field()).waitForExist({ reverse: true, timeoutMsg: "Enter did not take the suggestion." });

    await openPanel("hierarchy-explorer", "Queries");
    const name = `${NOTE_TITLE} → ${end}`;
    await browser.waitUntil(() => browser.execute((words) => document.querySelector('.semantra-root [data-semantra-panel="hierarchy-explorer"]').textContent.includes(words), name), {
      timeout: PATIENCE,
      timeoutMsg: `No query is called ${name}.`,
    });
    await clickTab("Queries");
    // The Scene has its keys again: 0 fits the whole graph. The names come to rest, for the picture.
    await browser.execute(() => document.querySelector(".semantra-root [data-scene-canvas]").focus());
    await browser.keys("0");
    await browser.pause(BIG ? 15_000 : 6_000);
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "path-found.png"));
    // Esc takes back the path, then the selection: the next checks start as they did.
    await browser.keys("Escape");
    await browser.keys("Escape");
  });

  /** Runs inside Obsidian: the Groups whose name is written on the graph, each by its `data-territory-name`. */
  const groupNames = () =>
    [...document.querySelectorAll(".semantra-root [data-territory-name]")]
      .filter((name) => name.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      .map((name) => name.dataset.territoryName)
      .sort();

  /** Waits until the names on the graph pass `test`. */
  const namesBecome = async (test, message) => {
    let names = [];
    await browser.waitUntil(async () => test((names = await browser.execute(groupNames))), { timeout: PATIENCE }).catch(() => {
      throw new Error(`${message} The graph names ${JSON.stringify(names)}.`);
    });
    // The graph and its camera come to rest, for the next click and the picture.
    await browser.pause(BIG ? 10_000 : 3_000);
    return names;
  };

  /** The names once the graph has been built: the same ones for a while, as Obsidian indexes and the graph rearranges. */
  const settledNames = async () => {
    let last = "";
    let names = [];
    await browser.waitUntil(
      async () => {
        names = await browser.execute(groupNames);
        const now = JSON.stringify(names);
        const same = names.length > 0 && now === last;
        last = now;
        return same;
      },
      { timeout: PATIENCE, interval: BIG ? 15_000 : 1_000, timeoutMsg: "The Groups' names never settled." },
    );
    return names;
  };

  const click = ({ x, y }, times = 1) => {
    // Onto the spot from off it: a Group's name that came up under a resting pointer lets the click through to the
    // note below, until the pointer has left it.
    let pointer = browser.action("pointer").move({ x, y: y + 60, origin: "viewport" }).pause(200).move({ x, y, origin: "viewport" }).pause(200);
    for (let n = 0; n < times; n++) pointer = pointer.down({ button: 0 }).up({ button: 0 }).pause(50);
    return pointer.perform();
  };

  /** The middle of a Group's name, once it is in the window and has stopped moving with the graph. */
  const restingName = async (name) => {
    let last;
    await browser.waitUntil(
      async () => {
        const now = await browser.execute((key) => {
          const box = document.querySelector(`.semantra-root [data-territory-name="${key}"]`).getBoundingClientRect();
          const x = Math.round(box.x + box.width / 2);
          const y = Math.round(box.y + box.height / 2);
          return { x, y, onScreen: x > 0 && y > 0 && x < window.innerWidth && y < window.innerHeight };
        }, name);
        const still = now.onScreen && last && Math.abs(now.x - last.x) <= 1 && Math.abs(now.y - last.y) <= 1;
        last = now;
        return still;
      },
      { timeout: PATIENCE, interval: 1_000, timeoutMsg: `${name} never came to rest on screen.` },
    );
    return last;
  };

  /** Holds the graph still while something in it is looked for and clicked: it drifts for a while after each change. */
  const heldStill = async (act) => {
    // From the page: a message can lie over the button.
    const press = (label) => browser.execute((name) => document.querySelector(`.semantra-root button[aria-label="${name}"]`)?.click(), label);
    await press("Pause simulation");
    try {
      return await act();
    } finally {
      await press("Resume simulation");
    }
  };

  /**
   * One click on a Group's written name. A name can still move away between its measuring and the press, and the click
   * then takes the note below, so the press waits until the name itself lies under the pointer, as a person would see.
   */
  const clickGroupName = async (name) => {
    const met = [];
    for (const [dx, dy] of [[0, 60], [0, -60], [120, 0], [-120, 0]]) {
      const { x, y } = await restingName(name);
      await browser.action("pointer").move({ x: x + dx, y: y + dy, origin: "viewport" }).pause(200).move({ x, y, origin: "viewport" }).pause(300).perform(true);
      const under = await browser.execute(
        (left, top, key) => {
          const one = document.querySelector(`.semantra-root [data-territory-name="${key}"]`);
          const found = document.elementFromPoint(left, top);
          return { hit: Boolean(one?.contains(found)), top: found?.tagName, visibility: one?.style.visibility, pointerEvents: one?.style.pointerEvents, now: one?.getBoundingClientRect().toJSON() };
        },
        x,
        y,
        name,
      );
      // Each action has a pointer of its own, which starts in the corner: this one goes to the spot first.
      if (under.hit) return browser.action("pointer").move({ x, y, origin: "viewport" }).down({ button: 0 }).up({ button: 0 }).perform();
      met.push(under);
      console.log(`${name} was not under the pointer at ${x},${y} from ${dx},${dy}: ${JSON.stringify(under)}`);
    }
    throw new Error(`${name} never lay under the pointer: ${JSON.stringify(met)}`);
  };

  /**
   * The point of the only hub: the spot whose right-click menu opens a Group. A hub is a large disc where
   * its links meet, or it stands apart from the other notes, so the drawn spots with the most around them
   * and the outermost ones are tried in turn, one to a neighbourhood.
   */
  const findHub = async () => {
    const drawn = await browser.execute(drawnPixels, true);
    const near = (a, b, within) => Math.abs(a.x - b.x) <= within && Math.abs(a.y - b.y) <= within;
    const dense = drawn.map((point) => ({ ...point, around: drawn.filter((other) => near(point, other, 18)).length })).sort((a, b) => b.around - a.around);
    const outermost = [(a, b) => a.y - b.y, (a, b) => b.y - a.y, (a, b) => a.x - b.x, (a, b) => b.x - a.x].map((order) => [...drawn].sort(order));
    const ranked = dense.flatMap((point, index) => [...outermost.map((list) => list[index]), point]);
    const tried = [];
    for (const point of ranked) {
      if (tried.some((other) => near(point, other, 16))) continue;
      tried.push(point);
      if ((await menuAt(point, BIG ? 200 : 0))?.includes("Open the Group")) return point;
    }
    throw new Error(`None of ${tried.length} drawn spots is the collapsed Group's hub.`);
  };

  /**
   * Clicks the collapsed Group's written name, "Name · count", above its hub. The name is drawn on the
   * graph's canvas, so it has no element: the points tried are well to either side of the hub, where only
   * the name, much wider than the hub, can answer. `times` 2 is a double click.
   */
  const clickHubName = async (expanded, times = 1) => {
    const hub = await findHub();
    for (const up of [22, 28, 16, 34]) {
      for (const aside of [28, -28]) {
        await click({ x: hub.x + aside, y: hub.y - up }, times);
        const done = await browser
          .waitUntil(async () => expanded(await browser.execute(groupNames)), { timeout: BIG ? 10_000 : 3_000 })
          .then(() => true, () => false);
        if (done) return;
        // A miss may have selected what lay there. Esc only then: an unused Esc leaves the pane.
        if (await $(".semantra-root").$("button*=Inspect").isDisplayed()) await browser.keys("Escape");
      }
    }
    throw new Error("No click on the collapsed Group's name expanded it.");
  };

  /** Clicks a row of the graph's own menu, which a right-click on empty canvas opens. */
  const fromGraphMenu = async (label) => {
    for (const point of await canvasPoints()) {
      await rightClick(point, BIG ? 200 : 0);
      const text = await browser.waitUntil(() => browser.execute(menuText), { timeout: 500, interval: 50 }).catch(() => null);
      if (text === null) continue;
      if (menuKind(text) === "graph") {
        const row = await $('[role="menu"]:not(.menu)').$(`[role="menuitem"]*=${label}`);
        assert.equal(await row.getAttribute("aria-disabled"), null, `${label} is greyed out.`);
        return row.click();
      }
      await browser.keys("Escape");
      await browser.waitUntil(async () => (await browser.execute(menuText)) === null, { timeout: 5_000 });
    }
    throw new Error("No point of the Scene opened the graph's menu.");
  };

  it("collapses a Group on one click of its name, opens it on a second, and opens its colours from its dot", async function () {
    // On 5,000 notes each look at the graph takes seconds.
    this.timeout(MESSAGES_GONE + (BIG ? 5 * PATIENCE : 300_000));
    await openFullWidth();
    await messagesGone();
    await sceneDraws("before a Group is collapsed");
    const all = await settledNames();
    const name = all[0];
    // A nested folder is named by its own name from afar and by its subfolders' from near.
    const id = name.slice(2);
    const shows = (names) => names.some((key) => key.slice(2).split("|")[0] === id);
    const others = (names) => !shows(names) && names.length > 0;

    await heldStill(() => clickGroupName(name));
    await namesBecome(others, `One click on ${name} did not collapse it.`);
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "group-collapsed.png"));
    // The second click is on the name the collapsed Group has now: its hub's, "Name · count".
    await heldStill(() => clickHubName(shows));
    await namesBecome(shows, `A second click did not expand ${name}.`);
    // A click on a name selects nothing, so no selection bar comes up.
    assert.equal(await $(".semantra-root").$("button*=Inspect").isDisplayed(), false, "A click on a Group's name selected a note.");
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "group-expanded.png"));

    // A double click on the collapsed name opens the Group once, and its second click selects nothing. On 28
    // notes only: the driver presses again after the page has handled the first click, which on 5,000 is too late
    // to be a double click. A mouse's second press is stamped when it is made.
    if (!BIG) {
      await heldStill(() => clickGroupName(name));
      await namesBecome(others, `${name} did not collapse again.`);
      await heldStill(() => clickHubName(shows, 2));
      await namesBecome(shows, `A double click did not expand ${name}.`);
      await browser.pause(1_000);
      assert.equal(await $(".semantra-root").$("button*=Inspect").isDisplayed(), false, "A double click on a collapsed Group's name selected a note.");
    }

    await fromGraphMenu("Collapse all");
    await namesBecome((names) => names.length === 0, "Collapse all left Groups open.");
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "all-collapsed.png"));
    await fromGraphMenu("Expand all");
    await namesBecome(shows, "Expand all did not open the Groups.");

    // "Similar is starting" can lie over this button for minutes, so press it from the page.
    const filters = await $(".semantra-root [aria-label='Filters. Open the Filters']");
    await browser.execute((button) => button.click(), filters);
    await $(".semantra-root").$("button*=Groups").click();
    const rows = await $(".semantra-root ul[aria-label=Groups]");
    await rows.waitForDisplayed({ timeoutMsg: "Filters shows no Groups." });
    await rows.$("button[data-swatch]").click();
    const picker = await $("[data-testid=color-field-picker]");
    await picker.waitForDisplayed({ timeoutMsg: "A click on a Group's colour dot did not open its colours." });
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "group-colours.png"));
    await browser.keys("Escape");
    await picker.waitForDisplayed({ reverse: true });

    // The same Group's row: a click collapses it and a second expands it.
    const row = await rows.$(`[data-row-main]*=${id.split(/[:/]/).pop()}`);
    await row.click();
    await namesBecome(others, "One click on a Group's row did not collapse it.");
    await row.click();
    await namesBecome(shows, "A second click on a Group's row did not expand it.");
  });

  /** The View menu of the pane, open. */
  const openViewMenu = async () => {
    await clickInBar('.semantra-root button[aria-label="View"]');
    const menu = await $('[aria-label="View options"]');
    await menu.waitForDisplayed({ timeoutMsg: "The View menu did not open." });
    return menu;
  };

  /**
   * Runs inside Obsidian: the doors to the app's own Settings page among what is on screen now. A link
   * to it, the footer that held one, or the page itself.
   */
  const settingsDoors = () => {
    const all = [...document.querySelectorAll(".semantra-root a[href], .semantra-root footer, .semantra-root h1")];
    return all
      .filter((one) => (one.tagName === "A" ? /\/settings\b/.test(one.getAttribute("href")) : one.tagName === "FOOTER" || one.textContent === "Settings"))
      .map((one) => one.outerHTML.slice(0, 200));
  };

  const noSettingsDoor = async (where) => assert.deepEqual(await browser.execute(settingsDoors), [], `There is a way to the in-pane Settings page ${where}.`);

  it("opens Obsidian's settings on the Semantra tab from View > Settings", async () => {
    await setWidth(300);
    await sceneDraws("before Settings");
    const menu = await openViewMenu();
    const row = await menu.$("button=Settings");
    assert.equal(await row.getText(), "Settings", "The row says more than Settings.");
    // The fade-in has come to rest, for the picture.
    await browser.pause(2_000);
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "view-menu.png"));
    const pane = await browser.getWindowHandle();
    await row.click();
    // The open tab of Obsidian's settings, once they are drawn. Newer Obsidian draws them in a window of their own.
    const shownTab = () =>
      browser.executeObsidian(({ app }) => {
        const tab = app.setting.activeTab;
        return tab?.containerEl.isConnected ? { id: tab.id, rows: [...tab.containerEl.querySelectorAll(".setting-item-name")].map((name) => name.textContent) } : null;
      });
    let shown;
    await browser.waitUntil(async () => (shown = await shownTab()) !== null, { timeoutMsg: "View > Settings did not open Obsidian's settings." });
    assert.equal(shown.id, pluginId, "Obsidian's settings are not on Semantra's tab.");
    for (const name of ["Follow the open note", "3D", "Depth"]) assert.ok(shown.rows.includes(name), `The tab has no ${name}, it has ${shown.rows.join(", ")}.`);
    // Obsidian's own fade has come to rest.
    await browser.pause(700);
    const inSettings = async () => (await browser.execute(() => document.querySelector(".mod-settings") !== null));
    for (const handle of await browser.getWindowHandles()) {
      await browser.switchToWindow(handle);
      if (await inSettings()) break;
    }
    assert.ok(await inSettings(), "No window shows Obsidian's settings.");
    await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "obsidian-settings.png"));
    if (!process.env.SEMANTRA_E2E_BROWSER) {
      const search = await $(".mod-settings input[placeholder='Search settings...']");
      await search.waitForDisplayed();
      await search.setValue("follow the open note");
      const result = await $(".setting-search-result-item*=Follow the open note");
      await result.waitForDisplayed({ timeoutMsg: "Obsidian settings search did not find Semantra's switch." });
      await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "obsidian-settings-search.png"));
      await result.click();
      await browser.waitUntil(async () => (await shownTab())?.id === pluginId, { timeoutMsg: "The search result did not open Semantra's settings." });
    }
    await browser.switchToWindow(pane);
    await browser.executeObsidian(({ app }) => app.setting.close());
    await browser.waitUntil(async () => (await shownTab()) === null, { timeoutMsg: "Obsidian's settings did not close." });
    await $('[aria-label="View options"]').waitForExist({ reverse: true });
    // Behind it the pane still shows the graph, not a page of its own.
    await noSettingsDoor("after closing Obsidian's settings");
    await sceneDraws("after Obsidian's settings");
  });

  it("has no way to the in-pane Settings page", async () => {
    await setWidth("full");
    await openViewMenu();
    await noSettingsDoor("in the View menu");
    await browser.keys("Escape");
    for (const [id, label] of PANELS) {
      await openPanel(id, label);
      await noSettingsDoor(`in the ${label} Panel`);
    }

    // The app's other pages each ended in a Settings link.
    const visit = async (link, name) => {
      await link.waitForDisplayed({ timeoutMsg: `There is no way to the ${name} page.` });
      await link.click();
      await appears(".semantra-root h1[data-page-title]", { timeoutMsg: `The ${name} page did not open.` });
      await noSettingsDoor(`on the ${name} page`);
      // The fade-in has come to rest, for the picture.
      await browser.pause(2_000);
      await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, `page-${name}.png`));
      await $(".semantra-root").$("a*=Back to the Scene").click();
      await $(".semantra-root h1[data-page-title]").waitForExist({ reverse: true });
    };
    await openPanel("datasets", "Datasets");
    await visit(await $(".semantra-root [data-overview-link]"), "overview");
    await openPanel("datasets", "Datasets");
    await $(".semantra-root [data-drawer-links] button").click();
    await visit(await $(".semantra-root [data-connectors-link]"), "connectors");
  });

  /** Right-clicks the Scene until the menu of this kind opens, and leaves it open. */
  const openSceneMenu = async (kind) => {
    for (const point of await canvasPoints()) {
      await rightClick(point, BIG ? 200 : 0);
      const text = await browser.waitUntil(() => browser.execute(menuText), { timeout: 500, interval: 50 }).catch(() => null);
      if (text === null) continue;
      if (menuKind(text) === kind) return text;
      await browser.keys("Escape");
      await browser.waitUntil(async () => (await browser.execute(menuText)) === null, { timeout: 5_000 });
    }
    throw new Error(`No point of the Scene opened a ${kind} menu.`);
  };

  /** Runs inside Obsidian: where each row of the matching menu is, and how far in its words start. */
  const menuRows = (selector) =>
    [...document.querySelectorAll(selector)].map((row) => {
      const words = document.createTreeWalker(row, NodeFilter.SHOW_TEXT).nextNode();
      const range = document.createRange();
      range.selectNodeContents(words);
      const box = row.getBoundingClientRect();
      return { text: row.textContent, indent: Math.round(range.getBoundingClientRect().left - box.left), top: box.top, bottom: box.bottom, cut: row.scrollHeight > row.clientHeight + 1 };
    });

  const noOverlap = (rows, where) => {
    for (const [at, row] of rows.entries()) {
      assert.equal(row.cut, false, `${where}: "${row.text}" does not fit its row.`);
      if (at > 0) assert.ok(row.top >= rows[at - 1].bottom - 1, `${where}: "${row.text}" overlaps "${rows[at - 1].text}".`);
    }
  };

  const moveTo = (element) => element.moveTo();
  const tooltips = () => browser.execute(() => [...document.querySelectorAll("body > .tooltip")].map((tip) => tip.textContent));
  const shot = (name) => browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, `${name}.png`));

  it("gives each action one name, and keeps the small looks tidy", async function () {
    if (BIG) this.skip();
    // Nine looks in one Obsidian, with its waits for labels and menus.
    this.timeout(10 * PATIENCE);
    await setTheme("dark");
    await openFullWidth();
    await sceneDraws("before the looks are checked");
    // The step before leaves a Panel open: folded, so the pictures show the graph.
    for (const [id, label] of [...PANELS, ["connector-library", "Library"]]) {
      const panel = await $(`.semantra-root [data-semantra-panel="${id}"]`);
      if ((await panel.isExisting()) && (await panel.isDisplayed())) await clickTab(label);
    }

    // The commands, as Obsidian's own palette lists them.
    await browser.executeObsidianCommand("command-palette:open");
    const prompt = await $(".prompt input");
    await prompt.waitForDisplayed();
    await prompt.setValue("Semantra");
    await browser.pause(700);
    await shot("looks-commands");
    await browser.keys("Escape");
    await prompt.waitForExist({ reverse: true });

    // An icon of its own, in the ribbon and on the tab.
    for (const where of ['.side-dock-ribbon-action[aria-label="Open Semantra"]', `.workspace-tab-header[data-type="${viewType}"]`]) {
      assert.equal(await $(`${where} svg.semantra`).isExisting(), true, `${where} does not show Semantra's icon.`);
    }

    // A note's menu says what the chip says, and every row starts at the left.
    await selectNote();
    await browser.pause(3_000);
    await shot("looks-front");
    const note = await openSceneMenu("note");
    assert.match(note, /Inspect/);
    assert.doesNotMatch(note, /Explore|Find path/);
    const NOTE_ROWS = '[role="menu"]:not(.menu) button[role^="menuitem"]';
    const rows = await browser.execute(menuRows, NOTE_ROWS);
    noOverlap(rows, "A note's menu");
    assert.equal(new Set(rows.map((row) => row.indent)).size, 1, `The rows start at different places: ${JSON.stringify(rows.map((row) => [row.text, row.indent]))}`);
    await shot("looks-note-menu");
    await browser.keys("Escape");

    // Resting the pointer on the chip brings no label; Esc takes a button's label away with it.
    const chip = await $('.semantra-root section[aria-label="Selection"]');
    await chip.moveTo({ xOffset: -Math.round((await chip.getSize("width")) / 2) + 20, yOffset: 0 });
    await browser.pause(2_000);
    assert.deepEqual(await tooltips(), [], "The selection chip raised a label.");
    await moveTo(await $('.semantra-root button[aria-label="View"]'));
    await browser.waitUntil(async () => (await tooltips()).length > 0, { timeoutMsg: "The View button showed no label." });
    await shot("looks-label");
    await browser.keys("Escape");
    await browser.pause(500);
    assert.deepEqual(await tooltips(), [], "A label stayed on screen after Esc.");
    await shot("looks-label-gone");

    // Plain words under Add.
    await browser.keys("Escape");
    await openSceneMenu("graph");
    await moveTo(await $('[role="menu"]:not(.menu)').$('[role="menuitem"]*=Add'));
    await $('[role="menuitem"]*=Topic magnet').waitForDisplayed({ timeoutMsg: "Add has no Topic magnet." });
    assert.equal(await $('[role="menuitem"]*=sink').isExisting(), false, "A menu row still says sink.");
    await browser.pause(500);
    await shot("looks-add");
    await browser.keys("Escape");
    await browser.waitUntil(async () => (await browser.execute(menuText)) === null, { timeout: 5_000 });

    // The group keys: no row runs into "Show all".
    const options = await $('.semantra-root button[aria-label="Grouping options"]');
    await ((await options.isExisting()) ? options : await $('.semantra-root button[aria-label="Group"]')).click();
    const key = await $('button[aria-label^="Group by key:"]');
    if (await key.isExisting()) await key.click();
    const showAll = await $('[role="menu"][aria-label="Group by"]').$("button*=Show all");
    await showAll.waitForDisplayed({ timeoutMsg: "The group keys did not open." });
    await browser.pause(1_500);
    noOverlap(await browser.execute(menuRows, '[role="menu"][aria-label="Group by"] button'), "The group keys");
    await shot("looks-keys");
    // Esc closes the keys first, then the Grouping menu behind them.
    await browser.keys("Escape");
    await $('[role="menu"][aria-label="Group by"]').waitForExist({ reverse: true });
    await browser.pause(500);
    await browser.keys("Escape");
    await $('[aria-label="Grouping properties"]').waitForExist({ reverse: true, timeoutMsg: "Esc did not close the Grouping menu." });

    // The palette darkens Semantra's pane and nothing else of Obsidian.
    await setWidth(520);
    await sceneDraws("before the palette");
    await browser.execute(() => document.querySelector(".semantra-root [data-scene-canvas]").focus());
    await browser.keys("/");
    const composer = await $('textarea[aria-label="Query composer"]');
    await composer.waitForDisplayed();
    await browser.pause(1_000);
    const boxes = await browser.execute(() => {
      const box = (one) => {
        const { left, top, width, height } = one.getBoundingClientRect();
        return [left, top, width, height].map(Math.round);
      };
      const dim = document.querySelector('.semantra-portals [class*="bg-black"]');
      return { dim: dim && box(dim), pane: box(document.querySelector(".semantra-root:not(.semantra-portals)")) };
    });
    assert.deepEqual(boxes.dim, boxes.pane, "The palette darkens more or less than the pane.");
    await shot("looks-palette");
    await browser.keys("Escape");
    await composer.waitForDisplayed({ reverse: true });
  });

  // A step of its own: the runner limits each step's time.
  it("calls a new magnet by its plain name, in its editor and in Queries", async function () {
    if (BIG) this.skip();
    await openFullWidth();
    await sceneDraws("before a magnet is added");
    await openSceneMenu("graph");
    await moveTo(await $('[role="menu"]:not(.menu)').$('[role="menuitem"]*=Add'));
    await $('[role="menuitem"]*=Topic magnet').waitForDisplayed();

    // What that row makes: its editor and its row in Queries. Words and labels both, since a
    // button's label is all an icon says.
    const sinkWords = () =>
      browser.execute(() =>
        [...document.querySelectorAll(".semantra-root")].flatMap((root) => [
          ...root.innerText.split("\n"),
          ...[...root.querySelectorAll("[aria-label], [title], [placeholder]")].flatMap((one) =>
            ["aria-label", "title", "placeholder"].map((name) => one.getAttribute(name) ?? ""),
          ),
        ]).filter((words) => /\bsinks?\b/i.test(words)),
      );
    const says = (words) =>
      browser.waitUntil(() => browser.execute((wanted) => [...document.querySelectorAll(".semantra-root")].some((root) => root.innerText.toLowerCase().includes(wanted)), words.toLowerCase()), {
        timeoutMsg: `Nothing on screen says ${words}.`,
      });
    await $('[role="menuitem"]*=Topic magnet').click();
    await says("How close");
    await browser.pause(1_000);
    assert.deepEqual(await sinkWords(), [], "The new magnet's editor still says sink.");
    await shot("looks-magnet");
    await browser.keys("Escape");

    await openPanel("hierarchy-explorer", "Queries");
    await says("Topic magnet");
    assert.deepEqual(await sinkWords(), [], "Queries still says sink.");
    await shot("looks-queries");
    // The row's own editor, then the row is deleted so that later steps find no magnet.
    await $('.semantra-root button[aria-label="Edit Topic magnet"]').doubleClick();
    await says("How close");
    assert.deepEqual(await sinkWords(), [], "The row's editor still says sink.");
    await $('.semantra-root button[aria-label="Delete Topic magnet"]').click();
    await $('.semantra-root button[aria-label="Edit Topic magnet"]').waitForExist({ reverse: true });
    await clickTab("Queries");
  });

  // Its own suite for its own time limit: the model may have to download first.
  describe("Similar notes", function () {
    this.timeout(SIMILAR_PATIENCE + 120_000);

    // Not on 5,000 notes: embedding them all takes longer than a test may.
    (BIG ? it.skip : it)("shows a note's nearest notes from its menu, and turns Similar on there", async function () {
      // Similar's runtime and language model download here, then every note of the vault is read.
      await setTheme("light");
      await openFullWidth();

      /** Right-click the note, then "Similar notes": the two clicks. */
      const similarFromMenu = async (title, path) => {
        await selectNote(title, path);
        let read = "no menu";
        // On a loaded machine the camera may still be on its way to the note: then aim again.
        for (let attempt = 0; attempt < 4; attempt += 1) {
          await browser.pause(2_500 * (attempt + 1));
          const ring = await browser.execute(pickedNote, await browser.takeScreenshot());
          if (!ring) continue;
          await rightClick(ring);
          read = await browser.waitUntil(() => browser.execute(menuText), { timeout: 5_000 }).catch(() => "no menu");
          // Another note's menu may name this one too ("Path to …"), but not first.
          if (read.startsWith(title) && read.includes("Similar notes")) break;
          await browser.keys("Escape");
        }
        assert.ok(read.startsWith(title) && read.includes("Similar notes"), `${title}'s menu has no Similar notes, it reads: ${read}`);
        const menu = await $('[role="menu"]:not(.menu)');
        await menu.$('[role="menuitem"]*=Similar notes').click();
        await menu.waitForExist({ reverse: true });
      };
      /** The notes the "Similar to …" search lists, from its row in the Queries Panel. */
      const listed = async (title) => {
        await openPanel("hierarchy-explorer", "Queries");
        const panel = await $('.semantra-root [data-semantra-panel="hierarchy-explorer"]');
        const open = await panel.$(`button[aria-expanded]*=Similar to ${title}`);
        await open.waitForDisplayed({ timeoutMsg: `The Queries Panel has no "Similar to ${title}".` });
        if ((await open.getAttribute("aria-expanded")) !== "true") await open.click();
        let text = "";
        await browser
          .waitUntil(async () => neighbours(title, (text = await panel.getText())).length >= 3, { timeout: SIMILAR_PATIENCE, interval: 1_000 })
          .catch(() => {
            throw new Error(`"Similar to ${title}" never listed its notes. The Panel reads: ${text}`);
          });
        return neighbours(title, text);
      };

      await similarFromMenu(NOTE_TITLE, NOTE);
      if (process.env.SEMANTRA_E2E_EDITION === "public") {
        // Similar was turned down above ("Not now"): the same row asks again.
        const dialog = await $(".modal*=Similar");
        await dialog.waitForDisplayed({ timeoutMsg: "Similar notes did not ask to turn Similar on." });
        await dialog.$("button=Download Similar").click();
        await dialog.waitForExist({ reverse: true });
      }
      console.log(`Similar to ${NOTE_TITLE}: ${(await listed(NOTE_TITLE)).join(", ")}`);
      await clickTab("Queries");

      // Similar is on: two clicks, nothing asked, and this search takes the last one's place.
      await similarFromMenu("Tomatoes", "Garden/Tomatoes.md");
      assert.equal(await $(".modal*=Similar").isExisting(), false, "Similar asked again.");
      await browser.pause(5_000);
      // Zoomed out from the note, so the picture shows the graph around it.
      const canvas = await $(".semantra-root [data-scene-canvas]");
      for (let step = 0; step < 6; step += 1) await browser.action("wheel").scroll({ origin: canvas, deltaY: 300 }).perform();
      await browser.pause(2_000);
      await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "similar-notes-graph.png"));
      const near = await listed("Tomatoes");
      console.log(`Similar to Tomatoes: ${near.join(", ")}`);
      assert.ok(near.filter((name) => GARDEN.includes(name)).length >= 3, `Similar to Tomatoes lists ${near.join(", ")}`);
      assert.equal(await $(`button[aria-expanded]*=Similar to ${NOTE_TITLE}`).isExisting(), false, "The first search stayed.");
      await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "similar-notes.png"));
      await clickTab("Queries");

      // The search box reads "similar to Tomatoes" as this row, not as a path.
      const input = await openSearch();
      await input.click();
      await browser.keys([..."similar to Tomatoes"]);
      await $("[cmdk-item]*=Similar notes to Tomatoes").waitForDisplayed({ timeoutMsg: "The search offers no Similar notes row." });
      await browser.pause(500);
      const rows = await browser.execute(() => [...document.querySelectorAll("[cmdk-item]")].map((item) => item.textContent));
      // Search also offers the words to Wikidata, after it; a path there would be the words misread.
      assert.ok(rows[0].includes("Similar notes to Tomatoes") && !rows.some((row) => /path/i.test(row)), `"similar to Tomatoes" offers: ${rows.join(" | ")}`);
      await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, "similar-search.png"));
      await browser.keys("Escape");
      await input.waitForDisplayed({ reverse: true });
    });
  });
});
