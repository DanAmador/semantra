// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { readVault } from "../../../src/graph/vault/readVault";
import type { VaultFile } from "../../../src/graph/vault/vaultBundle";

import { loadVaultFixture } from "./loadVaultFixture";

const note = (path: string, text = "# Note\n"): VaultFile => ({ path, text, modified: 1, size: text.length });

describe("readVault, with the files that are not notes", () => {
  it("makes a file node in its folder, with its extension, size and time", () => {
    const bundle = readVault("v", [note("a/n.md")], [{ path: "a/img.png", size: 10, modified: 1 }]);
    expect(bundle.nodes.find((node) => node.path === "a/img.png")).toEqual({
      path: "a/img.png",
      label: "img.png",
      kind: "file",
      group: "a",
      extension: "png",
      size: 10,
      modified: 1,
    });
    expect(bundle.links).toContainEqual({ source: "a", target: "a/img.png", relation: "contains" });
  });

  it("makes the folders of a vault that holds no notes", () => {
    const bundle = readVault("v", [], [{ path: "data/graph.json", size: 5, modified: 1 }]);
    expect(bundle.nodes.map((node) => `${node.kind}:${node.path}`).sort()).toEqual(["file:data/graph.json", "folder:data"]);
    expect(bundle.vault.notes).toBe(0);
    expect(bundle.vault.files).toBe(1);
  });

  it("ignores an entry whose path is a note's: the note wins", () => {
    const bundle = readVault("v", [note("a/n.md")], [{ path: "a/n.md", size: 10, modified: 1 }]);
    expect(bundle.nodes.filter((node) => node.path === "a/n.md")).toHaveLength(1);
    expect(bundle.nodes.find((node) => node.path === "a/n.md")?.kind).not.toBe("file");
    expect(bundle.vault.files).toBeUndefined();
  });

  it("takes the extension after the last dot, lower-cased, and none when there is no dot", () => {
    const bundle = readVault("v", [], [
      { path: "notes.md.bak", size: 1, modified: 1 },
      { path: "README", size: 1, modified: 1 },
      { path: "Shot.PNG", size: 1, modified: 1 },
    ]);
    const extensionOf = (path: string) => bundle.nodes.find((node) => node.path === path)?.extension;
    expect(extensionOf("notes.md.bak")).toBe("bak");
    expect(extensionOf("README")).toBe("");
    expect(extensionOf("Shot.PNG")).toBe("png");
  });

  it("leaves the bundle as it was when no entries are given", () => {
    const files = loadVaultFixture("wayfinder");
    const bare = readVault("Second Brain", files);
    expect(readVault("Second Brain", files, [])).toEqual(bare);
    expect(JSON.stringify(bare)).toBe(JSON.stringify(readVault("Second Brain", files, undefined)));
    expect("files" in bare.vault).toBe(false);
    expect(bare.nodes.some((node) => node.kind === "file")).toBe(false);
  });
});
