// Release version script. `node scripts/version.mjs 0.2.0` bumps manifest.json and versions.json together
// (and the plugin's own public/ copies, which the build ships). `node scripts/version.mjs --check <tag>`
// exits 1 unless the tag equals manifest.json's version exactly (0.1.0, no v), which is what the store needs.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const SEMVER = /^\d+\.\d+\.\d+$/;
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const writeJson = (p, v) => writeFileSync(p, `${JSON.stringify(v, null, 2)}\n`);

export function checkTag(root, tag) {
  const { version } = readJson(join(root, "manifest.json"));
  if (tag !== version) throw new Error(`Tag "${tag}" is not manifest.json's version "${version}". The store needs them equal, with no v.`);
  return version;
}

export function bump(root, version) {
  if (!SEMVER.test(version)) throw new Error(`"${version}" is not x.y.z (no v).`);
  const dirs = [root, join(root, "packages/obsidian-plugin/public")];
  const { minAppVersion } = readJson(join(root, "manifest.json"));
  for (const dir of dirs) {
    if (!existsSync(join(dir, "manifest.json"))) continue;
    writeJson(join(dir, "manifest.json"), { ...readJson(join(dir, "manifest.json")), version });
    const vp = join(dir, "versions.json");
    writeJson(vp, { ...(existsSync(vp) ? readJson(vp) : {}), [version]: minAppVersion });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(fileURLToPath(import.meta.url), "../..");
  try {
    const [a, b] = process.argv.slice(2);
    if (a === "--check") console.log(`Tag ${checkTag(root, b)} matches manifest.json.`);
    else bump(root, a);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
