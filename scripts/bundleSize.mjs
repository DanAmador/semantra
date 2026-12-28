#!/usr/bin/env node
// What fills the store's main.js, by package and by worker (store-review ticket 347).
//
// Rebuilds the public plugin into a temp folder with the shipped configs plus source maps, then
// charges every byte of that main.js to one owner: the maps say which module each byte came from,
// and each worker carried as a string is charged to its own modules in proportion to its own map.
// Nothing in the repo's dist folders is touched.
//
// Usage: node open/scripts/bundleSize.mjs [--files [N]] [--keep]
//   --files  also list the N (default 40) biggest modules of each place
//   --keep   leave the temp folder (main.js, maps) and print where it is
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Where the packages are installed: this repo, or a pnpm workspace that holds it as a folder.
const workspace = existsSync(join(root, "../pnpm-workspace.yaml")) ? dirname(root) : root;
const web = join(root, "packages/web");
const plugin = join(root, "packages/obsidian-plugin");
const { transformSync } = createRequire(join(plugin, "package.json"))("esbuild");

const args = process.argv.slice(2);
const listFiles = args.includes("--files") ? Number(args[args.indexOf("--files") + 1]) || 40 : 0;

const temp = mkdtempSync(join(tmpdir(), "semantra-size-"));
const written = [];

function run(cwd, command, commandArgs) {
  // The builds talk a lot; their output shows only when one fails.
  const result = spawnSync(command, commandArgs, {
    cwd,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, VITE_STATIC: "true", VITE_MOCK: "" },
  });
  if (result.status !== 0) throw new Error(`${command} ${commandArgs.join(" ")} failed:\n${result.stdout}\n${result.stderr}`);
}

/** A temporary config beside the shipped one, so its relative paths and imports still resolve. */
function beside(dir, name, text) {
  const file = join(dir, `.bundle-size-${process.pid}.${name}`);
  writeFileSync(file, text);
  written.push(file);
  return file;
}

function viteBuild(name, text) {
  run(web, "pnpm", ["exec", "vite", "build", "--config", beside(web, name, text), "--mode", "public"]);
}

/** The app library and its inline workers: the shipped minify step, redone so that it keeps its map. */
function buildApp() {
  viteBuild("app.config.mts", `
import { writeFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
import original from "./vite.plugin.config.mts";

let count = 0;
const minify = (kind) => ({
  name: "bundle-size-minify",
  apply: "build",
  async generateBundle(_options, bundle) {
    for (const [name, chunk] of Object.entries(bundle)) {
      if (chunk.type !== "chunk") continue;
      const out = await transformWithEsbuild(chunk.code, name,
        { minify: true, legalComments: "none", target: "es2022", format: "esm", sourcemap: true, charset: "utf8" }, chunk.map);
      chunk.code = out.code;
      chunk.map = null;
      writeFileSync(${JSON.stringify(temp)} + "/" + kind + "-" + count++ + ".json",
        JSON.stringify({ kind, name: chunk.name, code: out.code, map: out.map }));
    }
  },
});
const replace = (plugins, kind) => {
  const flat = plugins.flat(Infinity);
  if (!flat.some((p) => p?.name === "semantra-plugin-minify-library")) throw new Error("bundleSize: the minify plugin is gone");
  return flat.map((p) => (p?.name === "semantra-plugin-minify-library" ? minify(kind) : p));
};

export default async (env) => {
  const config = await original(env);
  config.plugins = replace(config.plugins, "app");
  const workerPlugins = config.worker.plugins;
  config.worker.plugins = () => replace(workerPlugins(), "worker");
  config.build.sourcemap = "hidden";
  config.build.outDir = ${JSON.stringify(join(temp, "app"))};
  return config;
};
`);
  const records = readdirSync(temp).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(temp, f), "utf8")));
  const app = records.find((r) => r.kind === "app");
  if (!app) throw new Error("bundleSize: the app build recorded nothing");
  const workers = new Map(records.filter((r) => r.kind === "worker").map((r) => [r.code, r]));
  return { app, workers: [...workers.values()] };
}

/** main.js, by the plugin's own esbuild config with its folders moved to temp and a map beside it. */
function buildMain(appCode) {
  let text = readFileSync(join(plugin, "esbuild.config.mjs"), "utf8");
  const swap = (from, to) => {
    if (!from.test(text)) throw new Error(`bundleSize: esbuild.config.mjs no longer has ${from}`);
    text = text.replace(from, () => to);
  };
  swap(/^const app = here\(.*$/m, `const app = ${JSON.stringify(join(temp, "app") + "/")};`);
  swap(/^const out = here\(.*$/m, `const out = ${JSON.stringify(join(temp, "out") + "/")};`);
  swap(/^ {2}minify: true,$/m, '  minify: true,\n  sourcemap: "external",');
  // The app map is followed here, not by esbuild: that keeps the app's copy of a package apart from the plugin's own.
  writeFileSync(join(temp, "app/semantra-app.js"), appCode);
  run(plugin, process.execPath, [beside(plugin, "esbuild.mjs", text), "--edition=public"]);
  return {
    code: readFileSync(join(temp, "out/main.js"), "utf8"),
    map: JSON.parse(readFileSync(join(temp, "out/main.js.map"), "utf8")),
  };
}

/** The pinned Similar worker is a checked-in file: rebuild it with a map to learn what is in it. */
function buildSimilar() {
  viteBuild("similar.config.mts", `
import original from "./vite.plugin.worker.config.mts";
export default { ...original, build: { ...original.build, sourcemap: "hidden", outDir: ${JSON.stringify(join(temp, "similar"))} } };
`);
  const file = join(temp, "similar/semantra-embed-worker.js");
  return { code: readFileSync(file, "utf8"), map: JSON.parse(readFileSync(`${file}.map`, "utf8")) };
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** A source map's mappings as, per generated line, [column, source index or -1, source line, source column]. */
function decode(mappings) {
  let source = 0;
  let line = 0;
  let column = 0;
  return mappings.split(";").map((group) => {
    let generated = 0;
    return group.split(",").filter(Boolean).map((segment) => {
      const fields = [];
      let value = 0;
      let shift = 0;
      for (const char of segment) {
        const digit = BASE64.indexOf(char);
        value += (digit & 31) << shift;
        if (digit & 32) shift += 5;
        else {
          fields.push(value & 1 ? -(value >>> 1) : value >>> 1);
          value = 0;
          shift = 0;
        }
      }
      generated += fields[0];
      if (fields.length < 4) return [generated, -1, 0, 0];
      source += fields[1];
      line += fields[2];
      column += fields[3];
      return [generated, source, line, column];
    });
  });
}

/** Calls `use(start, end, segment)` for every mapped stretch of `code`. */
function eachSpan(code, map, use) {
  let lineStart = 0;
  for (const segments of decode(map.mappings)) {
    const newline = code.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? code.length : newline;
    segments.forEach((segment, i) => {
      const end = i + 1 < segments.length ? lineStart + segments[i + 1][0] : lineEnd;
      use(lineStart + segment[0], end, segment);
    });
    lineStart = lineEnd + 1;
    if (newline === -1) break;
  }
}

/** The module that the app library's position (line, column) came from. */
function lookup(map, lines, line, column) {
  const segments = lines[line] ?? [];
  let low = 0;
  let high = segments.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (segments[middle][0] <= column) low = middle;
    else high = middle - 1;
  }
  const source = segments[low]?.[1] ?? -1;
  return source < 0 ? null : map.sources[source];
}

function packageOf(source) {
  if (source === null) return "(no module: bundler glue)";
  const modules = source.lastIndexOf("node_modules/");
  if (modules !== -1) {
    const [first, second] = source.slice(modules + "node_modules/".length).split("/");
    return first.startsWith("@") ? `${first}/${second}` : first;
  }
  const own = source.match(/(?:^|\/)(core|web|obsidian-plugin)\/(?:src|dist)\//);
  if (own) return `@semantra/${own[1]}`;
  // A worker's map names the web package's own files from where it was built: `../src/...`.
  return /^(?:\.\.\/)+src\//.test(source) ? "@semantra/web" : "(no module: bundler glue)";
}

const moduleName = (source) => {
  if (source === null) return "(no module)";
  const modules = source.lastIndexOf("node_modules/");
  if (modules !== -1) return source.slice(modules + "node_modules/".length);
  return source.replace(/^.*?(?<=^|\/)(?=(core|web|obsidian-plugin)\/(src|dist)\/)/, "").replace(/^(\.\.\/)+(?=src\/)/, "web/");
};

/** places: name -> module -> bytes */
const places = new Map();
function charge(place, source, bytes) {
  const modules = places.get(place) ?? new Map();
  places.set(place, modules);
  modules.set(source, (modules.get(source) ?? 0) + bytes);
}

/** A worker's `bytes` in main.js, split as its own file splits. The shares add back up to `bytes`. */
function chargeWorker(place, worker, bytes) {
  const own = new Map();
  let mapped = 0;
  eachSpan(worker.code, worker.map, (start, end, segment) => {
    const size = Buffer.byteLength(worker.code.slice(start, end));
    const source = segment[1] < 0 ? null : worker.map.sources[segment[1]];
    own.set(source, (own.get(source) ?? 0) + size);
    mapped += size;
  });
  const total = Buffer.byteLength(worker.code);
  own.set(null, (own.get(null) ?? 0) + total - mapped);
  for (const [source, size] of own) charge(place, source, (size / total) * bytes);
}

/** How esbuild prints `text` as a string literal in a minified file (as `checkDist.mjs` finds the worker). */
const literal = (text) => transformSync(`x=${JSON.stringify(text)}`, { minify: true, charset: "utf8" }).code.trim().slice(2).replace(/;$/, "");

try {
  run(workspace, "pnpm", ["--filter", "@semantra/core", "build"]);
  const { app, workers } = buildApp();
  const main = buildMain(app.code);
  const similar = buildSimilar();

  const pins = JSON.parse(readFileSync(join(web, "similarFiles.json"), "utf8"));
  const pin = pins["semantra-embed-worker.js"];
  const pinned = readFileSync(join(web, `public/similar/semantra-embed-worker.${pin.sha256.slice(0, 12)}.js`), "utf8");

  const code = main.code;
  const owner = new Int32Array(code.length).fill(-1);
  const owners = [];
  const ids = new Map();
  const idOf = (place, source) => {
    const key = `${place}\n${source}`;
    if (!ids.has(key)) ids.set(key, owners.push([place, source]) - 1);
    return ids.get(key);
  };

  const appLines = decode(app.map.mappings);
  eachSpan(code, main.map, (start, end, [, source, line, column]) => {
    if (source < 0) return;
    const file = main.map.sources[source];
    owner.fill(
      file.endsWith("semantra-app.js")
        ? idOf("app, main thread", lookup(app.map, appLines, line, column))
        : idOf("plugin host", file),
      start,
      end,
    );
  });

  // The licence comment at the top: it has no module.
  const banner = code.startsWith("/*!") ? code.indexOf("*/") + 2 : 0;
  owner.fill(idOf("licence notices", null), 0, banner);

  const carried = [
    ...workers.map((w) => ({ place: `worker: ${w.name}`, text: w.code, own: w })),
    { place: "worker: Similar (pinned file)", text: pinned, own: similar },
  ];
  const literals = [];
  for (const worker of carried) {
    const printed = literal(worker.text);
    const at = code.indexOf(printed);
    if (at === -1) throw new Error(`bundleSize: ${worker.place} is not in main.js as expected`);
    owner.fill(-2, at, at + printed.length);
    literals.push({ ...worker, bytes: Buffer.byteLength(printed) });
  }

  // Count bytes by runs of one owner.
  for (let start = 0, end = 1; start < code.length; start = end++) {
    while (end < code.length && owner[end] === owner[start]) end++;
    if (owner[start] === -2) continue;
    const [place, source] = owner[start] === -1 ? ["bundler glue", null] : owners[owner[start]];
    charge(place, source, Buffer.byteLength(code.slice(start, end)));
  }
  for (const worker of literals) chargeWorker(worker.place, worker.own, worker.bytes);

  const size = Buffer.byteLength(code);
  const n = (bytes) => Math.round(bytes).toLocaleString("en-US").padStart(11);
  const sum = (map) => [...map.values()].reduce((a, b) => a + b, 0);
  const byPackage = (modules) => {
    const out = new Map();
    for (const [source, bytes] of modules) out.set(packageOf(source), (out.get(packageOf(source)) ?? 0) + bytes);
    return [...out].sort((a, b) => b[1] - a[1]);
  };
  const sorted = [...places].sort((a, b) => sum(b[1]) - sum(a[1]));
  const total = sorted.reduce((a, [, modules]) => a + sum(modules), 0);

  console.log("Bytes of main.js, public edition\n\nPer worker and part");
  for (const [place, modules] of sorted) console.log(`${n(sum(modules))}  ${place}`);
  console.log(`${n(total)}  sum of the parts`);
  console.log(`${n(size)}  main.js (${((100 * Math.abs(total - size)) / size).toFixed(2)}% apart)`);

  const everything = new Map();
  const copies = new Map();
  for (const [place, modules] of sorted) {
    for (const [name, bytes] of byPackage(modules)) {
      everything.set(name, (everything.get(name) ?? 0) + bytes);
      if (bytes >= 1000) copies.set(name, [...(copies.get(name) ?? []), place]);
    }
  }
  console.log("\nPer package, all parts together (in how many parts)");
  for (const [name, bytes] of [...everything].sort((a, b) => b[1] - a[1])) {
    if (bytes >= 1000) console.log(`${n(bytes)}  ${name}${copies.get(name)?.length > 1 ? `  (${copies.get(name).length})` : ""}`);
  }
  const small = [...everything.values()].filter((bytes) => bytes < 1000);
  console.log(`${n(small.reduce((a, b) => a + b, 0))}  ${small.length} packages under 1,000 bytes`);

  for (const [place, modules] of sorted) {
    console.log(`\n${place}: ${n(sum(modules)).trim()} bytes`);
    for (const [name, bytes] of byPackage(modules)) if (bytes >= 1000) console.log(`${n(bytes)}  ${name}`);
    if (!listFiles) continue;
    console.log("  biggest modules");
    for (const [source, bytes] of [...modules].sort((a, b) => b[1] - a[1]).slice(0, listFiles)) console.log(`${n(bytes)}    ${moduleName(source)}`);
  }

  if (similar.code !== pinned) console.log(`\nNote: Similar's worker rebuilt here (${Buffer.byteLength(similar.code)} bytes) differs from the pinned file (${pin.bytes}): its package split is approximate, its total is not.`);
} finally {
  for (const file of written) rmSync(file, { force: true });
  if (args.includes("--keep")) console.log(`\nKept: ${temp}`);
  else rmSync(temp, { recursive: true, force: true });
}
