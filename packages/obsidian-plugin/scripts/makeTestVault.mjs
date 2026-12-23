// packages/obsidian-plugin/scripts/makeTestVault.mjs
// Writes a generated vault of 5,000 notes for ticket 014's measurement (plugin spec §11), then
// installs the bundled plugin into it. Never inside the vault SEMANTRA_OWNER_VAULT names; never over
// a folder it did not make (the marker file says so).
// Usage: pnpm --filter @semantra/obsidian-plugin make:test-vault -- <folder> [--no-install]
//        (or SEMANTRA_TEST_VAULT=<folder>; SEMANTRA_OWNER_VAULT=<your vault> adds the guard)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { testVaultTarget } from "./testVaultTarget.mjs";

const MARKER = ".semantra-test-vault";
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const target = testVaultTarget(process.argv.slice(2), process.env);
if ("error" in target) fail(target.error);
const { dest } = target;
if (existsSync(dest) && readdirSync(dest).length > 0 && !existsSync(join(dest, MARKER))) fail(`${dest} exists and was not made by this script.`);

// mulberry32: the same vault every run.
let seed = 20261024;
const random = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (n) => Math.floor(random() * n);

const NOTES = 5000;
const folderOf = (i) => `area-${String(Math.floor(i / 500)).padStart(2, "0")}/topic-${String(Math.floor(i / 50) % 10).padStart(2, "0")}`;
const pathOf = (i) => `${folderOf(i)}/note-${i}.md`;

mkdirSync(join(dest, ".obsidian"), { recursive: true });
writeFileSync(join(dest, MARKER), "Made by packages/obsidian-plugin/scripts/makeTestVault.mjs. Safe to delete.\n");
writeFileSync(join(dest, ".obsidian", "community-plugins.json"), JSON.stringify(["semantra-local"]));

for (let i = 0; i < NOTES; i += 1) {
  const lines = [];
  if (i % 5 === 0) lines.push("---", `tags: [t${i % 20}, shared]`, `aliases: [alias-${i}]`, "status: open", "---");
  lines.push(`# Note ${i}`, i % 3 === 0 ? "Type: test" : "", "");
  const links = [];
  for (let k = 0; k < 4; k += 1) links.push(`[[note-${pick(NOTES)}]]`);
  links.push(`[[alias-${pick(NOTES / 5) * 5}|see also]]`);
  links.push(`[[note-${pick(NOTES)}#Section]]`);
  const j = pick(NOTES);
  links.push(`[a markdown link](${relative(folderOf(i), pathOf(j)).split(sep).join("/")})`);
  if (i % 10 === 0) links.push(`![[note-${pick(NOTES)}]]`);
  if (i % 50 === 0) links.push(`[[missing-${i}]]`);
  lines.push(`Links: ${links.join(", ")}.`, "", `Tagged #topic/${i % 7}.`, "", "## Section", "", "Body text.");
  const path = join(dest, pathOf(i));
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, `${lines.join("\n")}\n`);
}
console.log(`wrote ${NOTES} notes to ${dest}`);

// `--no-install`: the notes only, for the check in a real Obsidian, which installs the edition it tests.
if (!process.argv.includes("--no-install")) {
  execFileSync(process.execPath, [fileURLToPath(new URL("./installToVault.mjs", import.meta.url))], {
    stdio: "inherit",
    env: { ...process.env, SEMANTRA_VAULT: dest },
  });
}
