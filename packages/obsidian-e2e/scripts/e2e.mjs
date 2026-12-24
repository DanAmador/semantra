#!/usr/bin/env node
// packages/obsidian-e2e/scripts/e2e.mjs
// Opens a separate Obsidian on a throwaway vault, with a build of the plugin in it, and checks it works.
// Usage, from the repo root: pnpm e2e:obsidian [--edition=local|public] [--no-build] [--big-vault]
// The checks run on the 28-note vault, or with `--big-vault` on the 5,000-note one: what the plugin does
// (specs/plugin.e2e.mjs), then that it all fits the pane (specs/fit.e2e.mjs). The restart checks
// (specs/reload.e2e.mjs) always run on 5,000 notes, in an Obsidian of their own.
// `--no-build` tests the build already in packages/obsidian-plugin/dist/. The first run downloads Obsidian
// (about 650 MB) into a cache folder outside the repo (SEMANTRA_E2E_CACHE moves it).
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { makeBigVault, makeVault } from "./makeVault.mjs";
import { cacheFolder, outsideOwnerVault, PLUGIN_ID, readArgs } from "./plan.mjs";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const root = here("../../..");

const run = (command, args, options = {}) => {
  const { status, error } = spawnSync(command, args, { stdio: "inherit", cwd: root, shell: process.platform === "win32", ...options });
  if (error) throw error;
  if (status !== 0) throw new Error(`${command} ${args.join(" ")} failed.`);
};

/** One Obsidian, on a new vault of its own, for one spec file. */
const check = ({ spec, big, edition, temp, cache, shots }) => {
  const vault = mkdtempSync(join(temp, "semantra-e2e-vault-"));
  try {
    (big ? makeBigVault : makeVault)(vault, PLUGIN_ID[edition]);
    run(process.execPath, [here("../../obsidian-plugin/scripts/installToVault.mjs"), `--id=${PLUGIN_ID[edition]}`], {
      env: { ...process.env, SEMANTRA_VAULT: vault },
      stdio: ["ignore", "ignore", "inherit"],
    });
    console.log(`Testing the ${edition} build in Obsidian on ${big ? "5,000" : "28"} notes (${spec}). Obsidian is kept in ${cache}`);
    run(process.execPath, [here("../node_modules/@wdio/cli/bin/wdio.js"), "run", here("../wdio.conf.mjs"), "--spec", here(`../specs/${spec}`)], {
      cwd: here(".."),
      env: {
        ...process.env,
        SEMANTRA_E2E_VAULT: vault,
        SEMANTRA_E2E_EDITION: edition,
        SEMANTRA_E2E_BIG: big ? "1" : "",
        SEMANTRA_E2E_SHOTS: shots,
        SEMANTRA_E2E_CACHE: cache,
      },
    });
  } finally {
    rmSync(vault, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
};

const main = () => {
  const { edition, build, big } = readArgs(process.argv.slice(2));
  // Before anything is built or written: nothing this run makes may land in the owner's vault.
  const temp = outsideOwnerVault(tmpdir(), process.env);
  const cache = outsideOwnerVault(cacheFolder(process.env), process.env);

  if (build) {
    if (edition === "public") run("pnpm", ["run", "build"]);
    else {
      run("pnpm", ["--filter", "web", "build:plugin-app"]);
      run("pnpm", ["--filter", "@semantra/obsidian-plugin", "build"]);
    }
  }

  const shots = mkdtempSync(join(temp, `semantra-e2e-${edition}-`));
  mkdirSync(cache, { recursive: true });
  try {
    check({ spec: "plugin.e2e.mjs", big, edition, temp, cache, shots });
    check({ spec: "fit.e2e.mjs", big, edition, temp, cache, shots });
    check({ spec: "reload.e2e.mjs", big: true, edition, temp, cache, shots });
    console.log(`The ${edition} build works in Obsidian.`);
  } finally {
    console.log(`Screenshots: ${shots}`);
  }
};

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
