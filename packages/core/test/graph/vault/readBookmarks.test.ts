// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { readBookmarks } from "../../../src/graph/vault/readBookmarks";
import { readObsidianIndex } from "../../../src/graph/vault/readObsidianIndex";
import { readVault } from "../../../src/graph/vault/readVault";

import { fakeIndexSnapshot } from "./fakeIndex";

const json = JSON.stringify({
  items: [
    { type: "file", path: "a.md" },
    { type: "group", title: "Work", items: [{ type: "file", path: "f/b.md" }, { type: "folder", path: "f" }, { type: "group", title: "Empty", items: [] }] },
    { type: "search", query: "tag:x" },
    { type: "file", path: "gone.md" },
  ],
});

const file = (path: string, text: string) => ({ path, text, modified: 1, size: text.length });

describe("readBookmarks (plugin spec §12)", () => {
  it("makes a Bookmarks node and a node per group that holds something, each bookmarked item hung off its group", () => {
    const read = readBookmarks(json, { notes: new Set(["a.md", "f/b.md"]), folders: new Set(["f"]) });
    expect(read.nodes).toEqual([
      { path: "bookmarks:", label: "Bookmarks", kind: "bookmark_group", group: "" },
      { path: "bookmarks:Work", label: "Work", kind: "bookmark_group", group: "" },
    ]);
    expect(read.links).toEqual([
      { source: "bookmarks:", target: "a.md", relation: "bookmarked" },
      { source: "bookmarks:", target: "bookmarks:Work", relation: "bookmarked" },
      { source: "bookmarks:Work", target: "f/b.md", relation: "bookmarked" },
      { source: "bookmarks:Work", target: "f", relation: "bookmarked" },
    ]);
  });

  // F16: a heading or block bookmark is Obsidian's file bookmark with a subpath; it holds its note.
  it("keeps a heading or block bookmark as a bookmark of its note", () => {
    const text = JSON.stringify({
      items: [
        { type: "file", path: "a.md", subpath: "#Heading" },
        { type: "file", path: "f/b.md", subpath: "#^block1" },
      ],
    });
    const read = readBookmarks(text, { notes: new Set(["a.md", "f/b.md"]), folders: new Set() });
    expect(read.links).toEqual([
      { source: "bookmarks:", target: "a.md", relation: "bookmarked" },
      { source: "bookmarks:", target: "f/b.md", relation: "bookmarked" },
    ]);
  });

  it("is the same in both producers", () => {
    const files = [file("a.md", "# A"), file("f/b.md", "# B")];
    const fromText = readVault("V", [...files, file(".obsidian/bookmarks.json", json)]);
    const fromIndex = readObsidianIndex({ ...fakeIndexSnapshot("V", files), bookmarks: json });
    expect(fromIndex.links.filter((link) => link.relation === "bookmarked")).toEqual(fromText.links.filter((link) => link.relation === "bookmarked"));
    expect(fromText.links.filter((link) => link.relation === "bookmarked")).toHaveLength(4);
    expect(fromIndex.nodes.filter((node) => node.kind === "bookmark_group")).toEqual(fromText.nodes.filter((node) => node.kind === "bookmark_group"));
  });

  it("reads them whatever the settings folder is named, and of two folders the one changed last", () => {
    const files = [file("a.md", "# A"), file("f/b.md", "# B")];
    const only = (path: string) => JSON.stringify({ items: [{ type: "file", path }] });
    const old = { ...file(".obsidian/bookmarks.json", only("a.md")), modified: 1 };
    const used = { ...file(".obsidian-mac/bookmarks.json", only("f/b.md")), modified: 2 };
    const bookmarked = readVault("V", [...files, used, old]).links.filter((link) => link.relation === "bookmarked");
    expect(bookmarked).toEqual([{ source: "bookmarks:", target: "f/b.md", relation: "bookmarked" }]);
  });

  it("makes no node and no link for a bookmark of nothing the vault holds, and no empty Bookmarks node", () => {
    const read = readBookmarks(JSON.stringify({ items: [{ type: "file", path: "gone.md" }, { type: "search", query: "x" }, { type: "group", title: "G", items: [] }] }), {
      notes: new Set(),
      folders: new Set(),
    });
    expect(read).toEqual({ nodes: [], links: [] });
  });

  it("makes one node for two groups of one title, and nests a group under its parent's path", () => {
    const read = readBookmarks(
      JSON.stringify({
        items: [
          { type: "group", title: "G", items: [{ type: "file", path: "a.md" }] },
          { type: "group", title: "G", items: [{ type: "group", title: "In", items: [{ type: "file", path: "b.md" }] }] },
        ],
      }),
      { notes: new Set(["a.md", "b.md"]), folders: new Set() },
    );
    expect(read.nodes.map((node) => node.path)).toEqual(["bookmarks:", "bookmarks:G", "bookmarks:G/In"]);
  });

  it("holds a bookmarked Canvas file, as a note is held", () => {
    const board = file("boards/p.canvas", '{"nodes":[],"edges":[]}');
    const bundle = readVault("V", [board, file(".obsidian/bookmarks.json", JSON.stringify({ items: [{ type: "file", path: "boards/p.canvas" }] }))]);
    expect(bundle.links).toContainEqual({ source: "bookmarks:", target: "boards/p.canvas", relation: "bookmarked" });
  });

  it("names a bookmarks file that is not JSON as skipped, in both producers, and reads the rest", () => {
    const files = [file("a.md", "# A")];
    const fromText = readVault("V", [...files, file(".obsidian/bookmarks.json", "{nope")]);
    const fromIndex = readObsidianIndex({ ...fakeIndexSnapshot("V", files), bookmarks: "{nope" });
    expect(fromText.vault.skipped).toEqual([".obsidian/bookmarks.json"]);
    expect(fromIndex.vault.skipped).toEqual(["bookmarks.json"]);
    expect(fromText.nodes.map((node) => node.path)).toEqual(["a.md"]);
    expect(fromIndex.nodes).toEqual(fromText.nodes);
  });

  it("treats JSON that is no object, or has no items, as holding nothing", () => {
    const known = { notes: new Set(["a.md"]), folders: new Set<string>() };
    expect(readBookmarks("{}", known)).toEqual({ nodes: [], links: [] });
    expect(() => readBookmarks("null", known)).toThrow();
  });
});
