// Run with: node --test scripts (package.json "test:release"). Each test runs the real command, and so the
// real Obsidian rules, over a one-file checkout in a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./obsidianCheck.mjs", import.meta.url));
const RULE = "obsidianmd/no-static-styles-assignment";
const FILE = "packages/core/src/a.ts";

/** A checkout whose one file forces `styles` styles on an element. */
function checkout(t, styles) {
  const root = mkdtempSync(join(tmpdir(), "obsidian-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "packages/core/src"), { recursive: true });
  writeFileSync(join(root, "manifest.json"), JSON.stringify({ id: "x", version: "0.1.0", minAppVersion: "1.10.0" }));
  writeFileSync(
    join(root, "packages/core/tsconfig.json"),
    JSON.stringify({ compilerOptions: { strict: true, lib: ["ES2022", "DOM"], types: [], noEmit: true }, include: ["src"] }),
  );
  const kept = join(root, "kept.json");
  writeFileSync(join(root, FILE), `export function paint(el: HTMLElement): void {\n${'  el.style.color = "red";\n'.repeat(styles)}}\n`);
  const run = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, "--root", root, "--kept", kept, ...args], {
      encoding: "utf8",
    });
    return { status, out: stdout + stderr };
  };
  return { root, run, kept };
}

test("a finding fails until it is kept, then it is named with its reason", (t) => {
  const { run, kept } = checkout(t, 1);
  const failing = run();
  assert.equal(failing.status, 1, failing.out);
  assert.match(failing.out, new RegExp(`${FILE}:2  ${RULE}`));
  assert.match(failing.out, /failed: 1 findings not on the kept list/);

  writeFileSync(kept, JSON.stringify([{ rule: RULE, file: FILE, reason: "the colour is the user's own" }]));
  const passing = run();
  assert.equal(passing.status, 0, passing.out);
  assert.match(passing.out, new RegExp(`kept: ${RULE} ${FILE} \\(1\\): the colour is the user's own`));
});

test("a rule of the older release the store runs counts too: clearing a style by assigning it nothing", (t) => {
  const { run, root } = checkout(t, 0);
  writeFileSync(join(root, FILE), `export function clear(el: HTMLElement): void {\n  el.style.color = "";\n}\n`);
  const { status, out } = run("--rule", RULE);
  assert.equal(status, 1, out);
  assert.match(out, new RegExp(`${FILE}:2  ${RULE}`));
});

test("--rule runs only the named rules, and refuses a name that is no rule", (t) => {
  const { run } = checkout(t, 1);
  const other = run("--rule", "obsidianmd/no-global-this");
  assert.equal(other.status, 0, other.out);
  assert.doesNotMatch(other.out, new RegExp(RULE));

  const misspelt = run("--rule", "obsidianmd/no-such-thing");
  assert.equal(misspelt.status, 2, misspelt.out);
});

test("--rule css finds what the store flags in a stylesheet, and leaves clean rules and comments alone", (t) => {
  const { run, root } = checkout(t, 1);
  const sheet = join(root, "packages/core/src/a.css");
  writeFileSync(sheet, "/* :has( !important @tailwind */\n.a { color: red; }\n@media print { .a { color: blue; } }\n");
  const clean = run("--rule", "css");
  assert.equal(clean.status, 0, clean.out);

  writeFileSync(sheet, "@tailwind base;\n.a:has(.b) { color: red; }\n.a { color: red !important; }\n.a { top: 0; top: 1px; }\n");
  const { status, out } = run("--rule", "css");
  assert.equal(status, 1, out);
  for (const line of [1, 2, 3, 4]) assert.match(out, new RegExp(`packages/core/src/a.css:${line}  css`));
  assert.match(out, /failed: 4 findings/);
});
