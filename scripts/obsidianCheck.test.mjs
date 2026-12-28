// Run with: node --test scripts (package.json "test:release"). Each test runs the real command, and so the
// real Obsidian rules, over a one-file checkout in a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  const counts = join(root, "counts.json");
  const write = (n) =>
    writeFileSync(
      join(root, FILE),
      `export function paint(el: HTMLElement): void {\n${'  el.style.color = "red";\n'.repeat(n)}}\n`,
    );
  write(styles);
  const run = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, "--root", root, "--counts", counts, ...args], {
      encoding: "utf8",
    });
    return { status, out: stdout + stderr };
  };
  const recorded = () => JSON.parse(readFileSync(counts, "utf8"));
  return { write, run, recorded, counts };
}

test("a new finding fails, and --update does not take it in", (t) => {
  const { write, run, recorded } = checkout(t, 1);
  assert.equal(run("--update").status, 0);
  assert.deepEqual(recorded(), { kept: [], counts: { [RULE]: { [FILE]: 1 } } });
  assert.equal(run().status, 0);

  write(2);
  for (const args of [[], ["--update"]]) {
    const { status, out } = run(...args);
    assert.equal(status, 1, out);
    assert.match(out, new RegExp(`UP: ${RULE} ${FILE} 1 -> 2`));
    assert.match(out, new RegExp(`${FILE}:3  ${RULE}`));
  }
  assert.equal(recorded().counts[RULE][FILE], 1);
});

test("a lowered count passes, is printed, and --update records it", (t) => {
  const { write, run, recorded } = checkout(t, 2);
  run("--update");
  write(1);
  const { status, out } = run();
  assert.equal(status, 0, out);
  assert.match(out, new RegExp(`down: ${RULE} ${FILE} 2 -> 1`));
  assert.equal(recorded().counts[RULE][FILE], 2);

  assert.equal(run("--update").status, 0);
  assert.equal(recorded().counts[RULE][FILE], 1);
});

test("--rule fails on a finding until it is kept, then names it with its reason", (t) => {
  const { run, recorded, counts } = checkout(t, 1);
  run("--update");
  const failing = run("--rule", RULE);
  assert.equal(failing.status, 1, failing.out);

  const kept = [{ rule: RULE, file: FILE, reason: "the colour is the user's own" }];
  writeFileSync(counts, JSON.stringify({ ...recorded(), kept }));
  const passing = run("--rule", RULE);
  assert.equal(passing.status, 0, passing.out);
  assert.match(passing.out, new RegExp(`kept: ${RULE} ${FILE} \\(1\\): the colour is the user's own`));
});

test("--rule runs only the named rules, and refuses a name that is no rule", (t) => {
  const { run, recorded } = checkout(t, 1);
  run("--update");
  const other = run("--rule", "obsidianmd/no-global-this");
  assert.equal(other.status, 0, other.out);
  assert.doesNotMatch(other.out, new RegExp(RULE));

  const misspelt = run("--rule", "obsidianmd/no-such-thing", "--update");
  assert.equal(misspelt.status, 2, misspelt.out);
  assert.equal(recorded().counts[RULE][FILE], 1);
});
