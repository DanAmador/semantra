#!/usr/bin/env node
// packages/obsidian-e2e/scripts/e2e.mjs
// Opens a separate Obsidian on a throwaway vault, with a build of the plugin in it, and checks it works.
// Usage, from the repo root: pnpm e2e:obsidian [--edition=local|public] [--no-build] [--big-vault]
// `pnpm e2e:browser` (`--browser`) runs the same checks in Chrome with no window, on a stand-in for Obsidian (../browser):
// blind to Obsidian's own behaviour. `pnpm serve:obsidian` (`--serve`) only serves that page, to look at it in any browser.
// The checks run on the 28-note vault, or with `--big-vault` on the 5,000-note one: what the plugin does
// (specs/plugin.e2e.mjs), then that it all fits the pane (specs/fit.e2e.mjs), then, always on 28 notes, that a
// closed and a reloaded pane bring back what was shown (specs/shown.e2e.mjs). The restart checks
// (specs/reload.e2e.mjs) always run on 5,000 notes, in an Obsidian of their own; a browser
// run has them only with `--reloads` or `--big-vault`.
// `--no-build` tests the build already in packages/obsidian-plugin/dist/. The first run downloads Obsidian
// (about 650 MB) into a cache folder outside the repo (SEMANTRA_E2E_CACHE moves it).
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { serveStandIn } from "./browserServer.mjs";
import { makeBigVault, makeVault } from "./makeVault.mjs";
import { cacheFolder, outsideOwnerVault, PLUGIN_ID, publicBuild, readArgs } from "./plan.mjs";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const root = here("../../..");

const run = (command, args, options = {}) => {
  const { status, error } = spawnSync(command, args, { stdio: "inherit", cwd: root, shell: process.platform === "win32", ...options });
  if (error) throw error;
  if (status !== 0) throw new Error(`${command} ${args.join(" ")} failed.`);
};

/** One Obsidian or browser, on a new vault of its own, for one spec file. */
const check = ({ spec, big, edition, browser, temp, cache, shots }) => {
  const vault = mkdtempSync(join(temp, "semantra-e2e-vault-"));
  // Chrome's profile, up to 400 MB: the driver deletes the one it makes itself, but WebdriverIO kills it before it can.
  const profile = browser ? mkdtempSync(join(temp, "semantra-e2e-profile-")) : undefined;
  try {
    (big ? makeBigVault : makeVault)(vault, PLUGIN_ID[edition]);
    if (!browser) {
      run(process.execPath, [here("../../obsidian-plugin/scripts/installToVault.mjs"), `--id=${PLUGIN_ID[edition]}`], {
        env: { ...process.env, SEMANTRA_VAULT: vault },
        stdio: ["ignore", "ignore", "inherit"],
      });
    }
    console.log(`Testing the ${edition} build in ${browser ? "a browser" : "Obsidian"} on ${big ? "5,000" : "28"} notes (${spec}).${browser ? "" : ` Obsidian is kept in ${cache}`}`);
    run(process.execPath, [here("../node_modules/@wdio/cli/bin/wdio.js"), "run", here(browser ? "../wdio.browser.conf.mjs" : "../wdio.conf.mjs"), "--spec", here(`../specs/${spec}`)], {
      cwd: here(".."),
      env: {
        ...process.env,
        SEMANTRA_E2E_VAULT: vault,
        SEMANTRA_E2E_EDITION: edition,
        SEMANTRA_E2E_BIG: big ? "1" : "",
        SEMANTRA_E2E_BROWSER: browser ? "1" : "",
        SEMANTRA_E2E_PROFILE: profile,
        SEMANTRA_E2E_SHOTS: shots,
        SEMANTRA_E2E_CACHE: cache,
      },
    });
  } finally {
    for (const folder of [vault, profile]) if (folder) rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
};

/** Serves the stand-in on a throwaway vault until it is stopped. SEMANTRA_E2E_PORT moves it. */
const serve = async ({ big, edition, temp, cache }) => {
  const vault = mkdtempSync(join(temp, "semantra-e2e-vault-"));
  (big ? makeBigVault : makeVault)(vault, PLUGIN_ID[edition]);
  const { url } = await serveStandIn({ vault, edition, cache, port: Number(process.env.SEMANTRA_E2E_PORT ?? 5180) });
  console.log(`The ${edition} build on ${big ? "5,000" : "28"} notes, in a stand-in for Obsidian: ${url}`);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      rmSync(vault, { recursive: true, force: true });
      process.exit();
    });
  }
};

const main = async () => {
  const { edition, build, big, reloads, browser, serve: onlyServe } = readArgs(process.argv.slice(2));
  // Before anything is built or written: nothing this run makes may land in the owner's vault.
  const temp = outsideOwnerVault(tmpdir(), process.env);
  const cache = outsideOwnerVault(cacheFolder(process.env), process.env);

  if (build) {
    const { cwd, script } = publicBuild(resolve(root));
    if (edition === "public") run("pnpm", ["run", script], { cwd });
    else {
      run("pnpm", ["--filter", "web", "build:plugin-app"], { cwd });
      run("pnpm", ["--filter", "@semantra/obsidian-plugin", "build"], { cwd });
    }
  }

  if (onlyServe) return serve({ big, edition, temp, cache });

  const shots = mkdtempSync(join(temp, `semantra-e2e-${edition}-`));
  mkdirSync(cache, { recursive: true });
  try {
    check({ spec: "plugin.e2e.mjs", big, edition, browser, temp, cache, shots });
    check({ spec: "fit.e2e.mjs", big, edition, browser, temp, cache, shots });
    check({ spec: "shown.e2e.mjs", big: false, edition, browser, temp, cache, shots });
    // 5,000 notes take over 2 GB, in a browser as in Obsidian: a browser run takes them on only when asked.
    if (!browser || big || reloads) check({ spec: "reload.e2e.mjs", big: true, edition, browser, temp, cache, shots });
    console.log(`The ${edition} build works in ${browser ? "a browser" : "Obsidian"}.`);
  } finally {
    console.log(`Screenshots: ${shots}`);
  }
};

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
