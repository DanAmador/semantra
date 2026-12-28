// Run with: node --test scripts (package.json "test:release"). No dependencies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bump, checkTag } from "./version.mjs";

const here = (p) => new URL(p, import.meta.url);
const json = (p) => JSON.parse(readFileSync(p, "utf8"));

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "rel-"));
  mkdirSync(join(root, "packages/obsidian-plugin/public"), { recursive: true });
  for (const d of [root, join(root, "packages/obsidian-plugin/public")]) {
    writeFileSync(join(d, "manifest.json"), JSON.stringify({ id: "x", version: "0.1.0", minAppVersion: "1.10.0" }));
    writeFileSync(join(d, "versions.json"), JSON.stringify({ "0.1.0": "1.10.0" }));
  }
  return root;
}

test("bump moves manifest.json and versions.json together, plugin copies too", () => {
  const root = fixture();
  bump(root, "0.2.0");
  for (const d of [root, join(root, "packages/obsidian-plugin/public")]) {
    assert.equal(json(join(d, "manifest.json")).version, "0.2.0");
    assert.deepEqual(json(join(d, "versions.json")), { "0.1.0": "1.10.0", "0.2.0": "1.10.0" });
  }
});

test("bump refuses a v prefix", () => assert.throws(() => bump(fixture(), "v0.2.0")));

test("a tag must equal manifest.json's version exactly", () => {
  const root = fixture();
  assert.equal(checkTag(root, "0.1.0"), "0.1.0");
  assert.throws(() => checkTag(root, "v0.1.0"));
  assert.throws(() => checkTag(root, "0.1.1"));
});

test("the repo's own manifest.json and versions.json agree", () => {
  const m = json(here("../manifest.json"));
  assert.equal(json(here("../versions.json"))[m.version], m.minAppVersion);
  assert.deepEqual(json(here("../packages/obsidian-plugin/public/manifest.json")), m);
});

const wf = readFileSync(here("../.github/workflows/release.yml"), "utf8");

test("release.yml runs on a tag, installs from the open repo alone, builds, checks and attaches three files", () => {
  assert.match(wf, /on:\s*\n\s+push:\s*\n\s+tags:\s*\n\s+- ["']?\*\*?["']?/);
  assert.match(wf, /pnpm install --frozen-lockfile/);
  assert.match(wf, /run: pnpm run build\b/);
  assert.match(wf, /scripts\/version\.mjs --check "\$\{GITHUB_REF_NAME\}"/);
  assert.match(wf, /checkDist\.mjs public/);
  const files = wf.match(/dist\/public\/(main\.js|manifest\.json|styles\.css)/g) ?? [];
  assert.deepEqual([...new Set(files)].sort(), ["dist/public/main.js", "dist/public/manifest.json", "dist/public/styles.css"]);
  assert.match(wf, /gh release create "\$\{GITHUB_REF_NAME\}"/);
  assert.match(wf, /contents: write/);
});

test("release.yml runs Obsidian's own review before it builds", () => {
  const review = wf.indexOf("run: pnpm run check:obsidian");
  assert.ok(review > wf.indexOf("pnpm install --frozen-lockfile"));
  assert.ok(review < wf.indexOf("run: pnpm run build"));
  assert.equal(json(here("../package.json")).scripts["check:obsidian"], "node scripts/obsidianCheck.mjs");
});

test("release.yml signs the three files before the release and takes its notes from docs/releases", () => {
  for (const permission of ["id-token", "attestations", "artifact-metadata"]) assert.match(wf, new RegExp(`${permission}: write`));
  const signs = wf.indexOf("uses: actions/attest@");
  const releases = wf.indexOf("gh release create");
  assert.ok(signs > wf.indexOf("checkDist.mjs public") && signs < releases, "signed after the check, before the release");
  const signed = wf.slice(signs, releases).match(/dist\/public\/\S+/g) ?? [];
  for (const file of ["main.js", "manifest.json", "styles.css"]) assert.ok(signed.includes(`dist/public/${file}`), file);
  assert.match(wf, /--notes-file "docs\/releases\/\$\{GITHUB_REF_NAME\}\.md"/);
});

test("the version in manifest.json has release notes", () => {
  const { version } = json(here("../manifest.json"));
  assert.ok(readFileSync(here(`../docs/releases/${version}.md`), "utf8").trim().length > 0);
});

test("release.yml uses no secret but GITHUB_TOKEN", () => {
  const used = [...wf.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]);
  assert.ok(used.length > 0 && used.every((n) => n === "GITHUB_TOKEN"), used.join());
});
