import { promises as fsp } from "node:fs";
import { join } from "node:path";

import { MAX_NOTE_BYTES } from "@semantra/core";
import { afterEach, describe, expect, it } from "vitest";

import { findVaultRoot, readVaultFiles } from "../src/vault";

import { cleanUp, fixtureVault, tempDir, write } from "./helpers";

afterEach(cleanUp);

describe("readVaultFiles", () => {
  it("reads every note with forward slashes, and leaves the dotfolders and node_modules alone", async () => {
    const root = await fixtureVault();
    const { files, unreadable } = await readVaultFiles(root);
    expect(files.map((file) => file.path)).toEqual([
      "Rust ownership.md",
      "kitchen/Soup.md",
      "kitchen/Sourdough.md",
      "wayfinder/README.md",
      "wayfinder/issues/001 Pick a database.md",
      "wayfinder/issues/002 Sizes.md",
    ]);
    expect(unreadable).toEqual([]);
    const sizes = await Promise.all(files.map(async (file) => (await fsp.stat(join(root, file.path))).size));
    expect(files.map((file) => file.size)).toEqual(sizes);
    expect(files[0]!.text).toContain("Every value has one owner");
  });

  it("reads a Canvas file and Obsidian's bookmarks, which the bundle holds, and no other file", async () => {
    const root = await fixtureVault();
    await write(root, "board.canvas", '{"nodes":[],"edges":[]}');
    await write(root, ".obsidian/bookmarks.json", '{"items":[]}');
    await write(root, "photo.png", "not text");
    const paths = (await readVaultFiles(root)).files.map((file) => file.path);
    expect(paths).toContain("board.canvas");
    expect(paths).toContain(".obsidian/bookmarks.json");
    expect(paths).not.toContain("photo.png");
  });

  it("names a note past the size cap as unreadable and takes one at it", async () => {
    const root = await fixtureVault();
    await write(root, "huge.md", "x".repeat(MAX_NOTE_BYTES + 1));
    await write(root, "edge.md", "y".repeat(MAX_NOTE_BYTES));
    const { files, unreadable } = await readVaultFiles(root);
    expect(unreadable).toEqual(["huge.md"]);
    expect(files.some((file) => file.path === "edge.md")).toBe(true);
  });

  it("follows a symlinked folder as Obsidian does, and stops at a symlink back up the tree", async () => {
    const root = await fixtureVault();
    const outside = join(await tempDir(), "Elsewhere");
    await write(outside, "linked.md", "# Linked\n\nA note in a folder outside the vault.\n");
    await fsp.symlink(outside, join(root, "shared"));
    await fsp.symlink(root, join(root, "kitchen", "loop"));
    await fsp.symlink(join(root, "missing"), join(root, "broken"));
    const paths = (await readVaultFiles(root)).files.map((file) => file.path);
    expect(paths).toContain("shared/linked.md");
    expect(paths.filter((path) => path.startsWith("kitchen/loop"))).toEqual([]);
    expect(paths.filter((path) => path === "kitchen/Soup.md")).toHaveLength(1);
  });

  it("stops at the depth the browser walk stops at and names the folder", async () => {
    const root = await fixtureVault();
    const deep = Array.from({ length: 42 }, (_, index) => `d${index}`).join("/");
    await write(root, `${deep}/note.md`, "# Deep\n\nToo deep.\n");
    const { unreadable } = await readVaultFiles(root);
    expect(unreadable).toHaveLength(1);
    expect(unreadable[0]).toMatch(/^d0\/d1\/.*\/$/);
  });

  it("names a folder it cannot list and goes on", async () => {
    const root = await fixtureVault();
    await write(root, "locked/note.md", "# Locked\n\nNo.\n");
    await fsp.chmod(join(root, "locked"), 0o000);
    try {
      const { files, unreadable } = await readVaultFiles(root);
      // Running as root can list it anyway; either way the rest of the vault is read.
      expect(files.length).toBeGreaterThanOrEqual(6);
      if (unreadable.length > 0) expect(unreadable).toEqual(["locked/"]);
    } finally {
      await fsp.chmod(join(root, "locked"), 0o755);
    }
  });
});

describe("findVaultRoot", () => {
  it("walks up from a subfolder to the nearest folder that holds .obsidian", async () => {
    const root = await fixtureVault();
    expect(await findVaultRoot(join(root, "wayfinder", "issues"))).toBe(root);
    expect(await findVaultRoot(root)).toBe(root);
  });

  it("knows a settings folder that was renamed, and is not taken in by another program's hidden folder", async () => {
    const root = join(await tempDir(), "renamed");
    await write(root, ".settings/core-plugins.json", "{}");
    await write(root, "notes/.tool/config.json", "{}");
    expect(await findVaultRoot(join(root, "notes"))).toBe(root);
  });

  it("is the folder itself when no folder above holds .obsidian", async () => {
    const plain = join(await tempDir(), "notes");
    await write(plain, "a.md", "# A\n");
    expect(await findVaultRoot(plain)).toBe(plain);
  });
});
