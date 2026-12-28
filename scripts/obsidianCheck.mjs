// Obsidian's store review, run here before a release: `pnpm check:obsidian`.
//   (no flags)     fails when a count per rule and file goes above obsidianCheck.counts.json
//   --rule a,b     runs only those rules and fails on any finding that is not on the file's `kept` list
//   --update       lowers the recorded counts (writes them all when the file has none yet)
// `--root <dir>` and `--counts <file>` point it at another checkout (the tests do).
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const PACKAGES = ["core", "cli", "web", "obsidian-plugin"];
const self = fileURLToPath(import.meta.url);
/** Comments naming a rule of a plugin the store does not load: not findings. */
const UNLOADED_RULE = /^Definition for rule '(react-hooks|jsx-a11y)\/.*' was not found/;

/** One package's findings, in this process. Prints them as JSON for the parent. */
async function lintPackage(root, name, selected) {
  // Nothing edits the files mid-run: one program per package, as the eslint CLI builds. Without it
  // the API gets the editor's watch programs, several times slower and bigger on web.
  process.env.TSESTREE_SINGLE_RUN = "true";
  const require = createRequire(path.join(path.dirname(self), "../package.json"));
  const { ESLint } = await import(pathToFileURL(require.resolve("eslint")));
  const { obsidianConfig } = await import("./obsidianCheck.config.mjs");
  const config = obsidianConfig(path.join(root, "packages", name));
  const eslint = new ESLint({
    cwd: path.join(root, "packages", name),
    overrideConfigFile: true,
    overrideConfig: config,
    ruleFilter: selected ? ({ ruleId }) => selected.includes(ruleId) : () => true,
  });
  const results = await eslint.lintFiles(["src"]);
  const findings = [];
  const broken = [];
  for (const { filePath, messages } of results) {
    const file = path.relative(root, filePath).split(path.sep).join("/");
    for (const { ruleId, message, line, fatal } of messages) {
      if (fatal) broken.push(`${file}:${line} ${message}`);
      else if (!UNLOADED_RULE.test(message)) findings.push({ rule: ruleId ?? "unused-disable-directive", file, line, message });
    }
  }
  // ESLint's own reports (an unused disable comment) carry no rule and pass ruleFilter by.
  const asked = selected ? findings.filter((finding) => selected.includes(finding.rule)) : findings;
  const rules = [...new Set(config.flatMap((block) => Object.keys(block.rules ?? {})))];
  process.stdout.write(JSON.stringify({ findings: asked, broken, rules }));
}

function lintInChild(root, name, selected) {
  const args = [self, "--package", name, "--root", root, ...(selected ? ["--rule", selected.join(",")] : [])];
  return new Promise((resolve, reject) => {
    // cwd is the repo root: the plugin reads manifest.json from there, as the store does.
    const child = spawn(process.execPath, ["--max-old-space-size=8192", ...args], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(JSON.parse(Buffer.concat(out).toString("utf8")));
      else reject(new Error(`linting packages/${name} failed (exit ${code}):\n${Buffer.concat(err).toString("utf8")}`));
    });
  });
}

/** { rule: { file: how many } }, both sorted so the recorded file diffs cleanly. */
function countsOf(findings) {
  const counts = {};
  const sorted = [...findings].sort((a, b) => a.rule.localeCompare(b.rule) || a.file.localeCompare(b.file));
  for (const { rule, file } of sorted) {
    counts[rule] ??= {};
    counts[rule][file] = (counts[rule][file] ?? 0) + 1;
  }
  return counts;
}

/** Every rule and file whose count differs, among the rules that ran. */
function changesBetween(recorded, current, selected) {
  const changes = [];
  for (const rule of new Set([...Object.keys(recorded), ...Object.keys(current)])) {
    if (selected && !selected.includes(rule)) continue;
    for (const file of new Set([...Object.keys(recorded[rule] ?? {}), ...Object.keys(current[rule] ?? {})])) {
      const was = recorded[rule]?.[file] ?? 0;
      const is = current[rule]?.[file] ?? 0;
      if (was !== is) changes.push({ rule, file, was, is });
    }
  }
  return changes;
}

function lower(recorded, changes) {
  for (const { rule, file, was, is } of changes) {
    if (is > was) continue;
    if (is) recorded[rule][file] = is;
    else delete recorded[rule][file];
    if (!Object.keys(recorded[rule]).length) delete recorded[rule];
  }
}

async function main({ root, countsFile, selected, update }) {
  const names = PACKAGES.filter((name) => existsSync(path.join(root, "packages", name, "src")));
  if (!names.length) throw new Error(`no packages to lint under ${root}`);
  const linted = await Promise.all(names.map((name) => lintInChild(root, name, selected)));
  const findings = linted.flatMap((result) => result.findings);
  const broken = linted.flatMap((result) => result.broken);
  if (broken.length) throw new Error(`files that could not be read:\n${broken.join("\n")}`);
  const known = new Set([...linted.flatMap((result) => result.rules), "unused-disable-directive"]);
  const unknown = (selected ?? []).filter((rule) => !known.has(rule));
  if (unknown.length) throw new Error(`no such rule: ${unknown.join(", ")}`);

  const current = countsOf(findings);
  const totals = Object.entries(current).map(([rule, files]) => [rule, Object.values(files).reduce((a, b) => a + b, 0)]);
  for (const [rule, total] of totals.sort((a, b) => b[1] - a[1])) console.log(`${String(total).padStart(5)}  ${rule}`);
  console.log(`${String(findings.length).padStart(5)}  findings in ${names.join(", ")}`);

  const recordedFile = existsSync(countsFile) ? JSON.parse(readFileSync(countsFile, "utf8")) : {};
  const kept = recordedFile.kept ?? [];
  const first = !recordedFile.counts;
  if (first && !update && !selected) throw new Error(`${countsFile} has no counts yet: run with --update`);
  const recorded = recordedFile.counts ?? {};
  const changes = first ? [] : changesBetween(recorded, current, selected);

  for (const { rule, file, was, is } of changes.filter((c) => c.is < c.was)) console.log(`down: ${rule} ${file} ${was} -> ${is}`);
  if (update) {
    if (!first) lower(recorded, changes);
    // A file with no counts yet takes them from a full run only: a --rule run has seen a few rules.
    const counts = first ? (selected ? undefined : current) : countsOf(expand(recorded));
    writeFileSync(countsFile, `${JSON.stringify({ kept, counts }, null, 2)}\n`);
  }

  const isKept = (finding) => kept.find((k) => k.rule === finding.rule && k.file === finding.file);
  let failed;
  if (selected) {
    for (const k of kept) {
      const count = current[k.rule]?.[k.file];
      if (count) console.log(`kept: ${k.rule} ${k.file} (${count}): ${k.reason}`);
    }
    failed = findings.filter((finding) => !isKept(finding));
  } else {
    const up = first ? [] : changes.filter((c) => c.is > c.was);
    for (const { rule, file, was, is } of up) console.log(`UP: ${rule} ${file} ${was} -> ${is}`);
    failed = findings.filter((finding) => up.some((c) => c.rule === finding.rule && c.file === finding.file));
  }
  for (const { rule, file, line, message } of failed) console.log(`${file}:${line}  ${rule}  ${message}`);
  if (failed.length) {
    console.log(selected ? `failed: ${failed.length} findings not on the kept list` : "failed: counts went up");
    process.exitCode = 1;
  }
}

/** Counts back to one entry per finding, so countsOf sorts what `lower` left. */
function expand(counts) {
  return Object.entries(counts).flatMap(([rule, files]) =>
    Object.entries(files).flatMap(([file, n]) => Array.from({ length: n }, () => ({ rule, file }))),
  );
}

const { values } = parseArgs({
  options: {
    rule: { type: "string" },
    update: { type: "boolean", default: false },
    package: { type: "string" },
    root: { type: "string" },
    counts: { type: "string" },
  },
});
const root = path.resolve(values.root ?? path.join(path.dirname(self), ".."));
const selected = values.rule?.split(",").map((rule) => rule.trim()).filter(Boolean);
const countsFile = path.resolve(values.counts ?? path.join(path.dirname(self), "obsidianCheck.counts.json"));

try {
  if (values.package) await lintPackage(root, values.package, selected);
  else await main({ root, countsFile, selected, update: values.update });
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
