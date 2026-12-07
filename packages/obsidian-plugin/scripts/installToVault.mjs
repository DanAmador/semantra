// packages/obsidian-plugin/scripts/installToVault.mjs
// Copies a build into <SEMANTRA_VAULT>/.obsidian/plugins/<id>/ and nothing else (plugin spec §2):
// main.js, manifest.json, styles.css, and for the local edition Similar's Worker and WASM (ticket 022).
// Usage: SEMANTRA_VAULT="/path/to/vault" node scripts/installToVault.mjs [--id=semantra-local|semantra]
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const id = process.argv.find((arg) => arg.startsWith("--id="))?.slice("--id=".length) ?? "semantra-local";
if (id !== "semantra-local" && id !== "semantra") fail(`Unknown plugin id "${id}".`);
const vault = process.env.SEMANTRA_VAULT;
if (!vault) fail("Set SEMANTRA_VAULT to the vault's folder.");
if (!existsSync(join(vault, ".obsidian"))) fail(`${vault} has no .obsidian folder, so it is not a vault Obsidian has opened.`);
const from = fileURLToPath(new URL(id === "semantra" ? "../dist/public/" : "../dist/local/", import.meta.url));
const dest = join(resolve(vault), ".obsidian", "plugins", id);
mkdirSync(dest, { recursive: true });
// The local edition carries Similar's Worker and its WASM beside main.js (ticket 022).
const similar = id === "semantra-local" ? ["semantra-embed-worker.js", "ort-wasm-simd-threaded.asyncify.wasm"] : [];
for (const name of ["main.js", "manifest.json", "styles.css", ...similar]) {
  if (!existsSync(join(from, name))) fail(`${join(from, name)} is missing: build first.`);
  copyFileSync(join(from, name), join(dest, name));
  console.log(`wrote ${join(dest, name)}`);
}
console.log("In Obsidian: Settings, Community plugins, turn the plugin off and on to load this build.");
