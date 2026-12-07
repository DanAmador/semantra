// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { assembleVault, foldersOfPaths, latestByPath, noteNode } from "../../../src/graph/vault/assembleVault";

describe("assembleVault", () => {
  const a = noteNode({ path: "x/a.md", modified: 1 }, { label: "A", kind: "task", words: 2 }, { status: "open", path: "clash" });
  const b = noteNode({ path: "x/y/b.md", modified: 2 }, { label: "B", kind: "folder", words: 0 }, {});

  it("keeps a note's own keys flat, prefixing one that clashes with a node field", () => {
    expect(a).toEqual({ path: "x/a.md", label: "A", kind: "task", group: "x", words: 2, modified: 1, status: "open", note_path: "clash" });
  });

  it("never lets a note claim a kind readVault gives folders or tags", () => {
    expect(b.kind).toBe("note");
  });

  it("adds folders, containment and tag nodes, and drops self links and duplicates", () => {
    const bundle = assembleVault(
      "V",
      [
        { node: a, links: [{ target: "x/y/b.md", relation: "links_to" }, { target: "x/y/b.md", relation: "links_to" }, { target: "x/a.md", relation: "links_to" }, { target: "tag:t", relation: "tagged" }] },
        { node: b, links: [] },
      ],
      ["bad.md"],
    );
    expect(bundle.vault).toEqual({ name: "V", format: "vault", notes: 2, skipped: ["bad.md"] });
    expect(bundle.nodes.map((node) => node.path)).toEqual(["x/a.md", "x/y/b.md", "x", "x/y", "tag:t"]);
    expect(bundle.links).toEqual([
      { source: "x/a.md", target: "x/y/b.md", relation: "links_to" },
      { source: "x/a.md", target: "tag:t", relation: "tagged" },
      { source: "x", target: "x/y", relation: "contains" },
      { source: "x", target: "x/a.md", relation: "contains" },
      { source: "x/y", target: "x/y/b.md", relation: "contains" },
    ]);
  });

  it("makes every parent of a nested tag a node that contains the next, once", () => {
    const bundle = assembleVault(
      "V",
      [
        { node: a, links: [{ target: "tag:a/b/c", relation: "tagged" }, { target: "tag:a/b", relation: "tagged" }] },
        { node: b, links: [{ target: "tag:a/d", relation: "tagged" }] },
      ],
      [],
    );
    expect(bundle.nodes.filter((node) => node.kind === "tag").map((node) => [node.path, node.label])).toEqual([
      ["tag:a", "a"],
      ["tag:a/b", "a/b"],
      ["tag:a/b/c", "a/b/c"],
      ["tag:a/d", "a/d"],
    ]);
    expect(bundle.links.filter((link) => link.source.startsWith("tag:"))).toEqual([
      { source: "tag:a", target: "tag:a/b", relation: "contains" },
      { source: "tag:a", target: "tag:a/d", relation: "contains" },
      { source: "tag:a/b", target: "tag:a/b/c", relation: "contains" },
    ]);
  });

  it("omits skipped when nothing was skipped", () => {
    expect(assembleVault("V", [], []).vault).toEqual({ name: "V", format: "vault", notes: 0 });
  });

  it("keeps the last item of a path, in that last item's place", () => {
    const byPath = latestByPath([{ path: "a.md", n: 1 }, { path: "b.txt", n: 2 }, { path: "c.md", n: 3 }, { path: "a.md", n: 4 }], /\.md$/i);
    expect([...byPath.values()]).toEqual([{ path: "c.md", n: 3 }, { path: "a.md", n: 4 }]);
  });

  it("takes files that join the Hierarchy without counting as notes, then card nodes and links of their own", () => {
    const board = { path: "x/board.canvas", label: "board", kind: "canvas", group: "x", modified: 1 };
    const card = { path: "x/board.canvas#c", label: "Card", kind: "canvas_text", group: "x" };
    const bundle = assembleVault("V", [{ node: a, links: [] }], [], {
      files: [{ node: board, links: [] }],
      nodes: [card],
      links: [
        { source: board.path, target: card.path, relation: "on_canvas" },
        { source: a.path, target: card.path, relation: "canvas_edge", label: "see" },
        { source: a.path, target: card.path, relation: "canvas_edge", label: "again" },
      ],
    });
    expect(bundle.vault.notes).toBe(1);
    expect(bundle.nodes.map((node) => node.path)).toEqual(["x/a.md", "x/board.canvas", "x/board.canvas#c", "x"]);
    expect(bundle.links).toEqual([
      { source: "x/board.canvas", target: "x/board.canvas#c", relation: "on_canvas" },
      { source: "x/a.md", target: "x/board.canvas#c", relation: "canvas_edge", label: "see" },
      { source: "x", target: "x/a.md", relation: "contains" },
      { source: "x", target: "x/board.canvas", relation: "contains" },
    ]);
  });

  // F14: a canvas file can repeat a card id; the bundle holds each node path once, the first kept.
  it("keeps one card node per path when a canvas repeats a card id", () => {
    const board = { path: "board.canvas", label: "board", kind: "canvas", group: "" };
    const first = { path: "board.canvas#c", label: "First", kind: "canvas_text", group: "" };
    const again = { path: "board.canvas#c", label: "Again", kind: "canvas_text", group: "" };
    const bundle = assembleVault("V", [], [], { files: [{ node: board, links: [] }], nodes: [first, again], links: [] });
    expect(bundle.nodes.filter((node) => node.path === "board.canvas#c")).toEqual([first]);
  });

  it("lists every folder on some paths once", () => {
    expect([...foldersOfPaths(["a/b/c.md", "a/d.md", "e.md"])].sort()).toEqual(["a", "a/b"]);
  });
});
