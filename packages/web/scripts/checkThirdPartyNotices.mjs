#!/usr/bin/env node
/**
 * Does a build ship its third-party notices? (docked layout spec §1, guard rail 3)
 * Usage, from the repo root: node packages/web/scripts/checkThirdPartyNotices.mjs packages/web/dist
 * Exit 0: the notice is there and names dockview's MIT licence. 1: it is missing or wrong.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const dir = resolve(process.argv[2] ?? "dist");
const file = join(dir, "THIRD_PARTY_NOTICES.txt");
if (!existsSync(file)) {
  console.error(`No THIRD_PARTY_NOTICES.txt in ${dir}.`);
  process.exit(1);
}
const text = readFileSync(file, "utf8");
if (!/dockview/.test(text) || !/Permission is hereby granted/.test(text)) {
  console.error("THIRD_PARTY_NOTICES.txt does not carry dockview's MIT licence.");
  process.exit(1);
}
console.log("Third-party notices present.");
