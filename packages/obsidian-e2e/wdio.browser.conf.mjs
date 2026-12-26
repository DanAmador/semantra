// packages/obsidian-e2e/wdio.browser.conf.mjs
// The same checks in Chrome with no window, on the stand-in for Obsidian (browser/). Run through scripts/e2e.mjs --browser.
// It drives the installed Chrome (SEMANTRA_E2E_CHROME names another) with the driver e2e:obsidian already fetched for Obsidian,
// whatever its version; with none kept, WebdriverIO fetches Chrome's own.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { browser } from "@wdio/globals";

import { serveStandIn } from "./scripts/browserServer.mjs";
import { cacheFolder } from "./scripts/plan.mjs";
import { config as obsidian } from "./wdio.conf.mjs";

const { SEMANTRA_E2E_CHROME: binary, SEMANTRA_E2E_PROFILE: profile } = process.env;

const keptDriver = () => {
  const folder = join(cacheFolder(process.env), "electron-chromedriver");
  if (!existsSync(folder)) return undefined;
  const drivers = readdirSync(folder, { recursive: true }).filter((path) => /[\\/]chromedriver(\.exe)?$/.test(path));
  const newest = drivers.sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1);
  return newest && join(folder, newest);
};
const driver = keptDriver();
let server;

/** Twice the pixels, as on the screens the checks were measured on: they count what is drawn. */
export const config = {
  ...obsidian,
  services: [],
  // On 5,000 notes a click that draws the whole vault can hold the page for minutes: asked twice, it misses.
  connectionRetryTimeout: 300_000,
  capabilities: [
    {
      browserName: "chrome",
      "goog:chromeOptions": { ...(binary ? { binary } : {}), args: [`--user-data-dir=${profile}`, "--headless=new", "--window-size=1440,900", "--force-device-scale-factor=2", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] },
      ...(driver ? { "wdio:chromedriverOptions": { binary: driver, disableBuildCheck: true } } : {}),
    },
  ],
  onPrepare: async () => {
    server = await serveStandIn({ vault: process.env.SEMANTRA_E2E_VAULT, edition: process.env.SEMANTRA_E2E_EDITION, cache: cacheFolder(process.env) });
    process.env.SEMANTRA_E2E_URL = server.url;
  },
  onComplete: () => server?.close(),
  before: async () => {
    await obsidian.before();
    // What the Obsidian service adds to `browser`, answered by the page's stand-in.
    browser.addCommand("executeObsidian", (run, ...args) => browser.execute(`return (${run})({ app: window.app }, ...arguments)`, ...args));
    browser.addCommand("executeObsidianCommand", async (id) => {
      if (!(await browser.execute((one) => window.app.commands.executeCommandById(one), id))) throw new Error(`The command ${id} did not run.`);
    });
    await browser.url(process.env.SEMANTRA_E2E_URL);
    await browser.$("body[data-stand-in-ready]").waitForExist({ timeout: 100_000, timeoutMsg: "The stand-in for Obsidian did not start the plugin." });
  },
  // A part of Obsidian the stand-in lacks breaks the plugin quietly: named here, next to the failure it caused.
  afterTest: async (test, context, result) => {
    await obsidian.afterTest(test, context, result);
    if (result.passed) return;
    for (const broke of await browser.execute(() => window.standInErrors ?? [])) console.log(`The page broke: ${broke}`);
  },
};
