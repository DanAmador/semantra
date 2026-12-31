// packages/obsidian-e2e/wdio.conf.mjs
// Run through scripts/e2e.mjs, which makes the vault. The service gives Obsidian its own settings folder.
import { join } from "node:path";

import { browser } from "@wdio/globals";

import { cacheFolder, outsideOwnerVault } from "./scripts/plan.mjs";

const vault = process.env.SEMANTRA_E2E_VAULT;
if (!vault) throw new Error("Run this through pnpm e2e:obsidian, which makes the vault it opens.");

export const config = {
  runner: "local",
  framework: "mocha",
  specs: ["./specs/**/*.e2e.mjs"],
  maxInstances: 1,
  capabilities: [
    {
      browserName: "obsidian",
      browserVersion: "latest",
      "wdio:obsidianOptions": {
        installerVersion: "latest",
        // Opened in place: it is already a throwaway, and the folder checked here is then the folder opened.
        vault: outsideOwnerVault(vault, process.env),
        copy: false,
      },
    },
  ],
  services: ["obsidian"],
  reporters: ["spec"],
  cacheDir: cacheFolder(process.env),
  // Each wait in a step has its own, shorter limit. This one is wide for a loaded machine: a step cut off goes on
  // clicking under the next, so that one failure reads as many.
  mochaOpts: { ui: "bdd", timeout: 300_000 },
  waitforTimeout: 20_000,
  waitforInterval: 200,
  logLevel: "warn",
  /**
   * A busy page may take over 30 s, the driver's own limit, to run a script on 5,000 notes. Past the limit the
   * script is sent a second time: a reload then hits the new page before the service is in it.
   */
  before: () => browser.setTimeout({ script: 110_000 }),
  /** A failed check leaves a picture of what Obsidian showed. */
  afterTest: async ({ title }, _context, { passed }) => {
    if (!passed) await browser.saveScreenshot(join(process.env.SEMANTRA_E2E_SHOTS, `failed-${title.replace(/\W+/g, "-")}.png`));
  },
};
