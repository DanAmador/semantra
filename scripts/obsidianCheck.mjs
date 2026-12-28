// Obsidian's store review, run here before a release: `pnpm check:obsidian`.
// It fails on any finding that is not on the kept list, obsidianCheck.kept.json, where each one says why.
//   --rule a,b     runs only those rules
//   --rule css     the stylesheets only (fast): the build runs it
// `--root <dir>` and `--kept <file>` point it at another checkout (the tests do).
import { spawn } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const PACKAGES = ["core", "cli", "web", "obsidian-plugin"];
const self = fileURLToPath(import.meta.url);
/** Comments naming a rule of a plugin the store does not load: not findings. */
const UNLOADED_RULE = /^Definition for rule '(react-hooks|jsx-a11y)\/.*' was not found/;

/** The older rules the config adds (`store/…`) go by the same names as the newest ones: one line is one finding. */
const ruleName = (ruleId) => ruleId.replace(/^store\//, "obsidianmd/");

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
    ruleFilter: selected ? ({ ruleId }) => selected.includes(ruleName(ruleId)) : () => true,
  });
  const results = await eslint.lintFiles(["src"]);
  const findings = [];
  const broken = [];
  for (const { filePath, messages } of results) {
    const file = path.relative(root, filePath).split(path.sep).join("/");
    for (const { ruleId, message, line, fatal } of messages) {
      if (fatal) broken.push(`${file}:${line} ${message}`);
      else if (!UNLOADED_RULE.test(message)) {
        const rule = ruleId ? ruleName(ruleId) : "unused-disable-directive";
        const twice = ruleId?.startsWith("store/") && messages.some((other) => other.ruleId === rule && other.line === line);
        if (!twice) findings.push({ rule, file, line, message });
      }
    }
  }
  // ESLint's own reports (an unused disable comment) carry no rule and pass ruleFilter by.
  const asked = selected ? findings.filter((finding) => selected.includes(finding.rule)) : findings;
  const rules = [...new Set(config.flatMap((block) => Object.keys(block.rules ?? {}).map(ruleName)))];
  process.stdout.write(JSON.stringify({ findings: asked, broken, rules }));
}

/** The store's stylesheet rules, which its eslint plugin does not carry. One rule here: `css`. */
const CSS = "css";

function lintStyles(root) {
  const { parse } = createRequire(path.join(path.dirname(self), "../packages/web/package.json"))("postcss");
  const findings = [];
  for (const name of PACKAGES) {
    for (const found of globSync(`packages/${name}/src/**/*.css`, { cwd: root })) {
      const file = found.split(path.sep).join("/");
      const add = (node, message) => findings.push({ rule: CSS, file, line: node.source.start.line, message });
      const sheet = parse(readFileSync(path.join(root, found), "utf8"), { from: found });
      sheet.walkAtRules("tailwind", (node) => add(node, "@tailwind is not a CSS rule: import the layer's file"));
      sheet.walkRules((node) => {
        if (node.selector.includes(":has(")) add(node, ":has() is slow: mark the element with an attribute");
        const seen = new Set();
        for (const child of node.nodes) {
          if (child.type !== "decl") continue;
          if (seen.has(child.prop)) add(child, `${child.prop} is set twice in one rule`);
          seen.add(child.prop);
        }
      });
      sheet.walkDecls((node) => {
        if (node.important) add(node, "!important: use a more specific selector");
      });
    }
  }
  return findings;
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

async function main({ root, keptFile, selected }) {
  const names = PACKAGES.filter((name) => existsSync(path.join(root, "packages", name, "src")));
  if (!names.length) throw new Error(`no packages to lint under ${root}`);
  const eslintRules = selected?.filter((rule) => rule !== CSS);
  const linted = eslintRules?.length === 0 ? [] : await Promise.all(names.map((name) => lintInChild(root, name, eslintRules)));
  const findings = linted.flatMap((result) => result.findings);
  if (!selected || selected.includes(CSS)) findings.push(...lintStyles(root));
  const broken = linted.flatMap((result) => result.broken);
  if (broken.length) throw new Error(`files that could not be read:\n${broken.join("\n")}`);
  const known = new Set([...linted.flatMap((result) => result.rules), "unused-disable-directive", CSS]);
  const unknown = (selected ?? []).filter((rule) => !known.has(rule));
  if (unknown.length) throw new Error(`no such rule: ${unknown.join(", ")}`);

  const totals = new Map();
  for (const { rule } of findings) totals.set(rule, (totals.get(rule) ?? 0) + 1);
  for (const [rule, total] of [...totals].sort((a, b) => b[1] - a[1])) console.log(`${String(total).padStart(5)}  ${rule}`);
  console.log(`${String(findings.length).padStart(5)}  findings in ${names.join(", ")}`);

  const kept = existsSync(keptFile) ? JSON.parse(readFileSync(keptFile, "utf8")) : [];
  const matches = (entry, finding) => entry.rule === finding.rule && entry.file === finding.file;
  for (const entry of kept) {
    const count = findings.filter((finding) => matches(entry, finding)).length;
    if (count) console.log(`kept: ${entry.rule} ${entry.file} (${count}): ${entry.reason}`);
  }
  const failed = findings.filter((finding) => !kept.some((entry) => matches(entry, finding)));
  for (const { rule, file, line, message } of failed) console.log(`${file}:${line}  ${rule}  ${message}`);
  if (failed.length) {
    console.log(`failed: ${failed.length} findings not on the kept list`);
    process.exitCode = 1;
  }
}

const { values } = parseArgs({
  options: {
    rule: { type: "string" },
    package: { type: "string" },
    root: { type: "string" },
    kept: { type: "string" },
  },
});
const root = path.resolve(values.root ?? path.join(path.dirname(self), ".."));
const selected = values.rule?.split(",").map((rule) => rule.trim()).filter(Boolean);
const keptFile = path.resolve(values.kept ?? path.join(path.dirname(self), "obsidianCheck.kept.json"));

try {
  if (values.package) await lintPackage(root, values.package, selected);
  else await main({ root, keptFile, selected });
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
