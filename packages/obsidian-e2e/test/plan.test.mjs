// packages/obsidian-e2e/test/plan.test.mjs
// The owner's vault is never the one a run uses. No Obsidian is started here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { cacheFolder, outsideOwnerVault, publicBuild, readArgs } from "../scripts/plan.mjs";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const REFUSED = /Refusing to write inside the owner's vault/;

describe("the owner's vault", () => {
  let base;
  let owner;
  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), "semantra-e2e-test-")));
    owner = join(base, "owner");
    mkdirSync(owner);
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  it("is refused, as is a folder inside it, made or not", () => {
    for (const folder of [owner, `${owner}/`, join(owner, "new", "vault")]) {
      assert.throws(() => outsideOwnerVault(folder, { SEMANTRA_OWNER_VAULT: owner }), REFUSED);
    }
  });

  it("is refused through a link, whichever side the link is on", () => {
    const link = join(base, "link");
    symlinkSync(owner, link, "junction");
    assert.throws(() => outsideOwnerVault(join(link, "new"), { SEMANTRA_OWNER_VAULT: owner }), REFUSED);
    assert.throws(() => outsideOwnerVault(join(owner, "new"), { SEMANTRA_OWNER_VAULT: link }), REFUSED);
  });

  it("does not refuse a folder beside it, or any folder when none is named", () => {
    assert.equal(outsideOwnerVault(join(base, "owner-copy"), { SEMANTRA_OWNER_VAULT: owner }), join(base, "owner-copy"));
    assert.equal(outsideOwnerVault(owner, {}), owner);
  });

  it("stops the command before it builds, and leaves the vault as it was", () => {
    const env = { ...process.env, SEMANTRA_OWNER_VAULT: owner, TMPDIR: owner, TEMP: owner, TMP: owner };
    const { status, stderr } = spawnSync(process.execPath, [here("../scripts/e2e.mjs")], { env, encoding: "utf8", timeout: 20_000 });
    assert.equal(status, 1);
    assert.match(stderr, REFUSED);
    assert.deepEqual(readdirSync(owner), []);
  });

  it("stops WebdriverIO's config, so Obsidian is never started on it", () => {
    const env = { ...process.env, SEMANTRA_OWNER_VAULT: owner, SEMANTRA_E2E_VAULT: owner };
    const { status, stderr } = spawnSync(process.execPath, [here("../wdio.conf.mjs")], { env, encoding: "utf8", timeout: 20_000 });
    assert.equal(status, 1);
    assert.match(stderr, REFUSED);
  });
});

describe("the command's arguments", () => {
  it("tests a fresh local build unless told otherwise", () => {
    assert.deepEqual(readArgs([]), { edition: "local", build: true, big: false, reloads: false, browser: false, serve: false });
    assert.deepEqual(readArgs(["--", "--edition=public", "--no-build"]), { edition: "public", build: false, big: false, reloads: false, browser: false, serve: false });
    assert.deepEqual(readArgs(["--big-vault"]), { edition: "local", build: true, big: true, reloads: false, browser: false, serve: false });
    assert.equal(readArgs(["--browser"]).browser, true);
    assert.equal(readArgs(["--browser", "--reloads"]).reloads, true);
    assert.equal(readArgs(["--serve"]).serve, true);
  });

  it("refuses what it does not know", () => {
    for (const arg of ["--edition=pro", "--edtion=public", "public"]) assert.throws(() => readArgs([arg]), /Unknown argument/);
  });

  it("keeps Obsidian outside the repo", () => {
    assert.equal(cacheFolder({}, "darwin", "/Users/me"), join("/Users/me", "Library", "Caches", "semantra-obsidian-e2e"));
    assert.equal(cacheFolder({ XDG_CACHE_HOME: "/cache" }, "linux", "/home/me"), join("/cache", "semantra-obsidian-e2e"));
  });
});

describe("where the build runs", () => {
  const installed = (folder) => {
    mkdirSync(join(folder, "node_modules"), { recursive: true });
    writeFileSync(join(folder, "node_modules", ".modules.yaml"), "");
  };

  it("is the folder its packages were installed from: this repo's, or the one it is held in", () => {
    const outer = mkdtempSync(join(tmpdir(), "semantra-e2e-outer-"));
    const open = join(outer, "open");
    mkdirSync(open);
    try {
      assert.deepEqual(publicBuild(open), { cwd: open, script: "build" });
      installed(outer);
      assert.deepEqual(publicBuild(open), { cwd: outer, script: "build:obsidian-public" });
      installed(open);
      assert.deepEqual(publicBuild(open), { cwd: open, script: "build" });
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  });
});
