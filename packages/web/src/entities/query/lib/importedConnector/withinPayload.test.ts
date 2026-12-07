import { OBSIDIAN_READY_MAPPING, readGraphFilesWith } from "@semantra/core";
import { describe, expect, it } from "vitest";

import { buildImportedDataset, withinPayload } from "./datasetGraph";
import { importedDatasetId } from "./identity";

const bundle = {
  vault: { name: "V", format: "vault", notes: 4 },
  nodes: [
    { path: "f/a.md", label: "A", kind: "note", group: "f" },
    { path: "f/sub/b.md", label: "B", kind: "note", group: "f" },
    { path: "c.md", label: "C", kind: "note", group: "" },
    { path: "d.md", label: "D", kind: "note", group: "" },
    { path: "f", label: "f", kind: "folder", group: "f" },
    { path: "f/sub", label: "sub", kind: "folder", group: "f" },
  ],
  links: [
    { source: "f", target: "f/a.md", relation: "contains" },
    { source: "f", target: "f/sub", relation: "contains" },
    { source: "f/sub", target: "f/sub/b.md", relation: "contains" },
    { source: "f/a.md", target: "c.md", relation: "links_to" },
    { source: "c.md", target: "d.md", relation: "links_to" },
  ],
};

/** A real vault Dataset, read the way the import reads it: the Obsidian Ready mapping over the bundle. */
const vaultDataset = (from: { nodes: unknown[]; links: unknown[] } = bundle) => {
  const name = "V.vault.json";
  const json = { ...bundle, ...from };
  const files = [{ name, json: json as unknown }];
  const read = readGraphFilesWith(files, OBSIDIAN_READY_MAPPING);
  return buildImportedDataset({
    id: importedDatasetId(name, JSON.stringify(json)),
    name: "Vault · V",
    fileName: name,
    parsed: read.result,
    files: read.files,
    fileMapping: read.mapping,
    readWith: read.readWith,
  });
};

/** The raw ids (the vault's paths) of a payload's nodes, sorted. */
const rawIds = (payload: { nodes: Array<{ properties?: Record<string, unknown> | null }> }): string[] =>
  payload.nodes.map((node) => String(node.properties?.externalId)).sort();

describe("withinPayload", () => {
  it("keeps a folder and everything it contains, transitively, and nothing outside", () => {
    const payload = withinPayload(vaultDataset(), { roots: ["f"] });
    expect(rawIds(payload)).toEqual(["f", "f/a.md", "f/sub", "f/sub/b.md"]);
    expect(payload.links.map((link) => link.type)).toEqual(["contains", "contains", "contains"]);
  });

  it("keeps a note and its neighbours one hop out, both directions", () => {
    expect(rawIds(withinPayload(vaultDataset(), { roots: ["c.md"] }))).toEqual(["c.md", "d.md", "f/a.md"]);
  });

  it("counts a block reference as a link for hops, as links_to is", () => {
    const withBlock = vaultDataset({
      nodes: bundle.nodes,
      links: [...bundle.links.filter((link) => link.relation === "contains"), { source: "f/a.md", target: "c.md", relation: "links_to_block", block: "p1" }],
    });
    expect(rawIds(withinPayload(withBlock, { roots: ["c.md"] }))).toEqual(["c.md", "f/a.md"]);
  });

  it("counts a Canvas file's cards and edges as links for hops: a canvas, its cards and its notes come by one hop", () => {
    const withCanvas = vaultDataset({
      nodes: [
        ...bundle.nodes,
        { path: "board.canvas", label: "board", kind: "canvas", group: "" },
        { path: "board.canvas#t", label: "Idea", kind: "canvas_text", group: "" },
      ],
      links: [
        ...bundle.links.filter((link) => link.relation === "contains"),
        { source: "board.canvas", target: "f/a.md", relation: "on_canvas" },
        { source: "board.canvas", target: "board.canvas#t", relation: "on_canvas" },
        { source: "f/a.md", target: "board.canvas#t", relation: "canvas_edge", label: "inspires" },
      ],
    });
    expect(rawIds(withinPayload(withCanvas, { roots: ["board.canvas"] }))).toEqual(["board.canvas", "board.canvas#t", "f/a.md"]);
  });

  it("walks two hops on request, and containment never counts as a hop", () => {
    const payload = withinPayload(vaultDataset(), { roots: ["f/a.md"], hops: 2 });
    expect(rawIds(payload)).toEqual(["c.md", "d.md", "f/a.md"]);
  });

  it("joins several roots", () => {
    const payload = withinPayload(vaultDataset(), { roots: ["f/sub", "d.md"] });
    expect(rawIds(payload)).toEqual(["c.md", "d.md", "f/sub", "f/sub/b.md"]);
  });

  it("skips a root the Dataset lacks", () => {
    expect(withinPayload(vaultDataset(), { roots: ["nope"] })).toEqual({ nodes: [], links: [] });
    expect(rawIds(withinPayload(vaultDataset(), { roots: ["nope", "d.md"] }))).toEqual(["c.md", "d.md"]);
  });

  it("never walks more than two hops, whatever the plan says", () => {
    const chain = {
      nodes: ["n0", "n1", "n2", "n3", "n4"].map((id) => ({ path: `${id}.md`, label: id, kind: "note", group: "" })),
      links: [0, 1, 2, 3].map((i) => ({ source: `n${i}.md`, target: `n${i + 1}.md`, relation: "links_to" })),
    };
    const payload = withinPayload(vaultDataset(chain), { roots: ["n0.md"], hops: 3 as never });
    expect(rawIds(payload)).toEqual(["n0.md", "n1.md", "n2.md"]);
  });

  describe("several roots with hops", () => {
    // P-Q, Q-X, B-X, X-Y, Y-Z: Y is two hops from B, though P's walk already kept X.
    const graph = {
      nodes: ["P", "Q", "X", "B", "Y", "Z"].map((id) => ({ path: `${id}.md`, label: id, kind: "note", group: "" })),
      links: [
        ["P", "Q"],
        ["Q", "X"],
        ["B", "X"],
        ["X", "Y"],
        ["Y", "Z"],
      ].map(([source, target]) => ({ source: `${source}.md`, target: `${target}.md`, relation: "links_to" })),
    };
    const expected = ["B.md", "P.md", "Q.md", "X.md", "Y.md"];

    it("expands each root on its own, even through nodes an earlier root kept", () => {
      expect(rawIds(withinPayload(vaultDataset(graph), { roots: ["P.md", "B.md"], hops: 2 }))).toEqual(expected);
    });

    it("gives the same result in the other order", () => {
      expect(rawIds(withinPayload(vaultDataset(graph), { roots: ["B.md", "P.md"], hops: 2 }))).toEqual(expected);
    });
  });

  it("keeps a folder's own children only, never a sibling folder whose name it prefixes", () => {
    const siblings = {
      nodes: [
        { path: "a/b", label: "b", kind: "folder", group: "a" },
        { path: "a/bc", label: "bc", kind: "folder", group: "a" },
        { path: "a/b/in.md", label: "in", kind: "note", group: "a" },
        { path: "a/bc/out.md", label: "out", kind: "note", group: "a" },
      ],
      links: [
        { source: "a/b", target: "a/b/in.md", relation: "contains" },
        { source: "a/bc", target: "a/bc/out.md", relation: "contains" },
      ],
    };
    expect(rawIds(withinPayload(vaultDataset(siblings), { roots: ["a/b"] }))).toEqual(["a/b", "a/b/in.md"]);
  });

  describe("depth", () => {
    it("depth 0 keeps the roots alone, depth 1 the roots and their children, no deeper", () => {
      expect(rawIds(withinPayload(vaultDataset(), { roots: ["f"], depth: 0 }))).toEqual(["f"]);
      expect(rawIds(withinPayload(vaultDataset(), { roots: ["f"], depth: 1 }))).toEqual(["f", "f/a.md", "f/sub"]);
      expect(rawIds(withinPayload(vaultDataset(), { roots: ["f"], depth: 2 }))).toEqual(["f", "f/a.md", "f/sub", "f/sub/b.md"]);
    });

    it("an absent depth is the whole subtree, as before", () => {
      expect(rawIds(withinPayload(vaultDataset(), { roots: ["f"] }))).toEqual(["f", "f/a.md", "f/sub", "f/sub/b.md"]);
    });

    it("a node one root reaches deep and another reaches shallow is still expanded for the shallow one", () => {
      const nested = vaultDataset({
        nodes: [
          { path: "r", label: "r", kind: "folder", group: "" },
          { path: "r/s", label: "s", kind: "folder", group: "" },
          { path: "r/s/n.md", label: "n", kind: "note", group: "" },
          { path: "r/s/n2.md", label: "n2", kind: "note", group: "" },
        ],
        links: [
          { source: "r", target: "r/s", relation: "contains" },
          { source: "r/s", target: "r/s/n.md", relation: "contains" },
          { source: "r/s", target: "r/s/n2.md", relation: "contains" },
        ],
      });
      expect(rawIds(withinPayload(nested, { roots: ["r", "r/s"], depth: 1 }))).toEqual(["r", "r/s", "r/s/n.md", "r/s/n2.md"]);
      expect(rawIds(withinPayload(nested, { roots: ["r/s", "r"], depth: 1 }))).toEqual(["r", "r/s", "r/s/n.md", "r/s/n2.md"]);
    });
  });
});
