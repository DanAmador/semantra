#!/usr/bin/env node
/**
 * Does a build contain anything of a private Connector? (#192)
 *
 * A public build (one made without `VITE_PRIVATE_CONNECTORS`) must carry none of a private
 * Connector's code or copy. This reads every text file a build emitted and looks for the markers each
 * private package lists: its name, its Ready mapping's id and fields, its panel's words. It is the
 * check over the real output; the unit tests (`src/features/private-connectors/*.test.ts`) check the
 * gate in the source.
 *
 * Usage, from `packages/web` (build first, to a folder of your choosing):
 *
 *   VITE_STATIC=true VITE_PRIVATE_CONNECTORS= npx vite build --mode production --outDir <dir> --emptyOutDir
 *   node scripts/checkPublicBundle.mjs <dir>              # a public build: fails on any hit
 *
 *   VITE_STATIC=true VITE_PRIVATE_CONNECTORS=<ids> npx vite build --mode production --outDir <dir> --emptyOutDir
 *   node scripts/checkPublicBundle.mjs <dir> --private    # a build with them: fails if a marker is missing
 *
 * `<dir>` defaults to `dist`. Exit code 0: as expected. 1: not. 2: the folder could not be read.
 * Add `--json` for the result as JSON. CI runs it on its static build, which is a public one
 * (`.github/workflows/ci.yml`); run it by hand before a public deploy made any other way.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * What only a private Connector has, each as a pattern no other code or copy of the app matches:
 * the markers each private package lists in its package.json
 * (`"semantra": { "privateConnector": { "markers": [{ "name", "pattern", "flags" }] } }`), found as the
 * build finds the packs (`privateConnectorBuild.ts`): every `packages/*` beside the web's and above
 * it. A checkout without private packages, such as the public repo, has none to look for.
 */
const MARKERS = (() => {
  const markers = [];
  const seen = new Set();
  for (let dir = resolve(fileURLToPath(new URL("..", import.meta.url))); ; dir = dirname(dir)) {
    const packages = join(dir, "packages");
    if (existsSync(packages)) {
      for (const name of readdirSync(packages).sort()) {
        const json = join(packages, name, "package.json");
        if (!existsSync(json) || seen.has(json)) continue;
        seen.add(json);
        const declared = JSON.parse(readFileSync(json, "utf8")).semantra?.privateConnector;
        for (const marker of declared?.markers ?? []) {
          markers.push({ name: marker.name, pattern: new RegExp(marker.pattern, marker.flags ?? "g") });
        }
      }
    }
    if (dirname(dir) === dir) break;
  }
  return markers;
})();

/** Files read as text. Everything a browser runs or a person could read; images and fonts are skipped. */
const TEXT_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".css", ".html", ".json", ".map", ".svg", ".txt", ".xml", ".webmanifest"]);

const args = process.argv.slice(2);
const expectPrivate = args.includes("--private");
const asJson = args.includes("--json");
const root = resolve(args.find((arg) => !arg.startsWith("--")) ?? "dist");

const filesUnder = (folder) =>
  readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });

let files;
try {
  files = filesUnder(root);
} catch (error) {
  console.error(`checkPublicBundle: cannot read ${root}: ${error.message}`);
  process.exit(2);
}
if (files.length === 0) {
  console.error(`checkPublicBundle: ${root} is empty. Build first.`);
  process.exit(2);
}

/** A hit with a little of what is around it, on one line. */
const excerptAt = (text, index, length) =>
  text
    .slice(Math.max(0, index - 50), index + length + 50)
    .replace(/\s+/g, " ")
    .trim();

const textFiles = files.filter((file) => TEXT_EXTENSIONS.has(extname(file).toLowerCase()));
const hits = [];
for (const file of textFiles) {
  const text = readFileSync(file, "utf8");
  const name = relative(root, file);
  // A chunk's own name can give a module away (`LiaisonAnalysisPanel-abc123.js`).
  const haystacks = [
    { where: "name", text: name },
    { where: "content", text },
  ];
  for (const marker of MARKERS) {
    for (const haystack of haystacks) {
      const found = [...haystack.text.matchAll(marker.pattern)];
      if (found.length === 0) continue;
      hits.push({
        file: name,
        marker: marker.name,
        where: haystack.where,
        count: found.length,
        excerpt: excerptAt(haystack.text, found[0].index, found[0][0].length),
      });
    }
  }
}

const bytesOf = (list) => list.reduce((sum, file) => sum + statSync(file).size, 0);
const scripts = files.filter((file) => [".js", ".mjs"].includes(extname(file).toLowerCase()));
const found = new Set(hits.map((hit) => hit.marker));
const missing = MARKERS.map((marker) => marker.name).filter((name) => !found.has(name));
const ok = expectPrivate ? MARKERS.length > 0 && missing.length === 0 : hits.length === 0;

const result = {
  root,
  expecting: expectPrivate ? "a build with the private Connectors" : "a public build",
  ok,
  files: files.length,
  textFiles: textFiles.length,
  bytes: bytesOf(files),
  scriptFiles: scripts.length,
  scriptBytes: bytesOf(scripts),
  markers: MARKERS.length,
  hits,
  missing: expectPrivate ? missing : [],
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`checkPublicBundle: ${root}`);
  console.log(
    `  ${result.files} files, ${result.bytes.toLocaleString("en-US")} bytes; ` +
      `${result.scriptFiles} scripts, ${result.scriptBytes.toLocaleString("en-US")} bytes; ${result.textFiles} text files read`,
  );
  if (expectPrivate) {
    if (MARKERS.length === 0) console.log("  this checkout has no private Connector: nothing to look for");
    console.log(`  expecting a build with the private Connectors: ${MARKERS.length - missing.length} of ${MARKERS.length} markers found`);
    for (const name of missing) console.log(`  MISSING  ${name}`);
  } else {
    console.log(`  expecting a public build: ${hits.length} ${hits.length === 1 ? "hit" : "hits"} over ${MARKERS.length} markers`);
    for (const hit of hits) {
      console.log(`  HIT  ${hit.file} (${hit.where}, ${hit.count}x): ${hit.marker}`);
      console.log(`       ...${hit.excerpt}...`);
    }
  }
  console.log(ok ? "  OK" : "  FAILED");
}
process.exit(ok ? 0 : 1);
