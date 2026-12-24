// packages/obsidian-e2e/scripts/plan.mjs
// What a run is allowed to do: its edition, its download cache, and which folders it may write in.
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { testVaultTarget } from "../../obsidian-plugin/scripts/testVaultTarget.mjs";

const USAGE = "Usage: pnpm e2e:obsidian [--edition=local|public] [--no-build] [--big-vault] [--browser [--reloads] | --serve]";

/** Each edition's plugin id, as its manifest gives it: the vault's plugin folder and the commands' prefix. */
export const PLUGIN_ID = { local: "semantra-local", public: "semantra" };

/**
 * Where a build runs, and the public edition's script there. Held inside another workspace, this repo has no packages of
 * its own: they, the compiler with them, are installed one folder up, where that script has another name.
 */
export const publicBuild = (root) => {
  const installed = (folder) => existsSync(join(folder, "node_modules", ".modules.yaml"));
  const outer = dirname(root);
  return !installed(root) && installed(outer) ? { cwd: outer, script: "build:obsidian-public" } : { cwd: root, script: "build" };
};

/**
 * @param {string[]} argv the script's arguments (process.argv.slice(2)); pnpm may leave a leading `--`
 * @returns {{ edition: "local" | "public", build: boolean, big: boolean, reloads: boolean, browser: boolean, serve: boolean }}
 */
export const readArgs = (argv) => {
  const plan = { edition: "local", build: true, big: false, reloads: false, browser: false, serve: false };
  for (const arg of argv) {
    if (arg === "--") continue;
    if (arg === "--no-build") plan.build = false;
    else if (arg === "--big-vault") plan.big = true;
    else if (arg === "--reloads") plan.reloads = true;
    else if (arg === "--browser") plan.browser = true;
    else if (arg === "--serve") plan.serve = true;
    else if (arg === "--edition=local" || arg === "--edition=public") plan.edition = arg.slice("--edition=".length);
    else throw new Error(`Unknown argument "${arg}". ${USAGE}`);
  }
  return plan;
};

/** The folder's real path, links followed. A folder not made yet is named through its nearest parent that exists. */
const realPath = (folder) => {
  const path = resolve(folder);
  try {
    return realpathSync.native(path);
  } catch {
    return dirname(path) === path ? path : join(realPath(dirname(path)), basename(path));
  }
};

/**
 * Throws when `folder` is the vault SEMANTRA_OWNER_VAULT names, or is inside it, however either is spelled.
 * @param {string} folder
 * @param {Record<string, string | undefined>} env
 * @returns {string} the folder's real path
 */
export const outsideOwnerVault = (folder, env) => {
  const owner = env.SEMANTRA_OWNER_VAULT;
  const target = testVaultTarget([realPath(folder)], { SEMANTRA_OWNER_VAULT: owner ? realPath(owner) : undefined });
  if ("error" in target) throw new Error(`${target.error} (${folder})`);
  return target.dest;
};

/** Where Obsidian's download is kept between runs, about 650 MB: SEMANTRA_E2E_CACHE, else the system's cache folder. */
export const cacheFolder = (env, platform = process.platform, home = homedir()) => {
  if (env.SEMANTRA_E2E_CACHE) return resolve(env.SEMANTRA_E2E_CACHE);
  if (platform === "darwin") return join(home, "Library", "Caches", "semantra-obsidian-e2e");
  if (platform === "win32") return join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "semantra-obsidian-e2e");
  return join(env.XDG_CACHE_HOME ?? join(home, ".cache"), "semantra-obsidian-e2e");
};
