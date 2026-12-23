// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { CORPUS_READY_MAPPING } from "../../../src/graph/adapters/ready/corpus";
import { OBSIDIAN_READY_MAPPING } from "../../../src/graph/adapters/ready/obsidian";
import { matchReadyMapping, READY_MAPPINGS, readGraphFilesWith } from "../../../src/graph/adapters/readyMappings";
import { readVault } from "../../../src/graph/vault/readVault";
import { loadVaultFixture } from "../vault/loadVaultFixture";

const BUNDLE = {
  vault: { name: "V", format: "vault", notes: 2 },
  nodes: [
    { path: "map.md", label: "Map", kind: "task", group: "", status: "open" },
    { path: "issues/591-x.md", label: "X", kind: "task", group: "issues" },
    { path: "issues", label: "issues", kind: "folder", group: "issues" },
  ],
  links: [
    { source: "map.md", target: "issues/591-x.md", relation: "links_to" },
    { source: "issues", target: "issues/591-x.md", relation: "contains" },
  ],
};

const FILES = [{ name: "V.vault.json", json: BUNDLE as unknown }];

describe("OBSIDIAN_READY_MAPPING", () => {
  it("is registered among the ready mappings", () => {
    expect(READY_MAPPINGS.map((ready) => ready.id)).toContain("obsidian");
  });

  it("matches a vault bundle and nothing else matches it first", () => {
    expect(matchReadyMapping(FILES)?.ready.id).toBe("obsidian");
  });

  it("does not match a corpus file, and a corpus mapping does not match a vault", () => {
    const corpus = [{ name: "c.json", json: { corpus: { name: "c" }, nodes: [], links: [] } as unknown }];
    expect(matchReadyMapping(corpus, [OBSIDIAN_READY_MAPPING])).toBeNull();
    expect(matchReadyMapping(FILES, [CORPUS_READY_MAPPING])).toBeNull();
  });

  it("reads the bundle into nodes, links and flat properties", () => {
    const read = readGraphFilesWith(FILES, OBSIDIAN_READY_MAPPING);
    expect(read.readWith).toEqual({ id: "obsidian", name: "Obsidian" });
    expect(read.result.payload.nodes).toHaveLength(3);
    const map = read.result.payload.nodes.find((node) => node.label === "Map")!;
    expect(map.properties?.status).toBe("open");
    // A note keeps its path, which folder grouping reads (311); a folder's is its id alone.
    expect(map.properties?.path).toBe("map.md");
    expect(read.result.payload.nodes.find((node) => node.label === "issues")!.properties?.path).toBeUndefined();
  });

  it("reads contains as containment, so the Dataset has a Hierarchy", () => {
    const read = readGraphFilesWith(FILES, OBSIDIAN_READY_MAPPING);
    const contains = read.result.payload.links.filter((link) => link.type === "contains");
    // The parent is the link's source: the folder, then its note.
    expect(contains.map((link) => [link.source, link.target])).toEqual([["issues", "issues/591-x.md"]]);
  });

  it("reads every relation but contains as a dependency, so only a folder is ever a parent", () => {
    const note = (path: string, kind = "note") => ({ path, label: path, kind, group: "" });
    const bundle = {
      vault: { name: "V", format: "vault", notes: 3 },
      nodes: [
        note("docs", "folder"),
        note("docs/a.md"),
        note("docs/b.md"),
        note("docs/c.md"),
        note("tag:idea", "tag"),
      ],
      links: [
        { source: "docs", target: "docs/a.md", relation: "contains" },
        { source: "docs", target: "docs/b.md", relation: "contains" },
        { source: "docs", target: "docs/c.md", relation: "contains" },
        { source: "docs/a.md", target: "docs/b.md", relation: "blocked_by" },
        { source: "docs/a.md", target: "docs/c.md", relation: "links_to" },
        { source: "docs/b.md", target: "docs/c.md", relation: "embeds" },
        { source: "docs/c.md", target: "docs/a.md", relation: "refers_to" },
        // Several notes tagged with one tag: by shape a tag would read as their parent.
        { source: "docs/a.md", target: "tag:idea", relation: "tagged" },
        { source: "docs/b.md", target: "tag:idea", relation: "tagged" },
        { source: "docs/c.md", target: "tag:idea", relation: "tagged" },
      ],
    };
    const read = readGraphFilesWith([{ name: "V.vault.json", json: bundle as unknown }], OBSIDIAN_READY_MAPPING);
    const relations = Object.fromEntries(read.result.blueprint.relations.map((relation) => [relation.name, relation]));
    expect(Object.keys(relations).sort()).toEqual(["blocked_by", "contains", "embeds", "links_to", "refers_to", "tagged"]);
    expect(relations.contains).toMatchObject({ character: "containment", parentEnd: "source" });
    for (const name of ["blocked_by", "links_to", "embeds", "refers_to", "tagged"]) {
      expect(relations[name]!.character, name).toBe("dependency");
    }
    expect(read.result.blueprint.relations.filter((relation) => relation.character === "containment")).toHaveLength(1);
  });

  it("reads links_to_block as a dependency, and keeps the block id on the link", () => {
    const bundle = {
      ...BUNDLE,
      links: [{ source: "map.md", target: "issues/591-x.md", relation: "links_to_block", block: "p1" }],
    };
    const read = readGraphFilesWith([{ name: "V.vault.json", json: bundle as unknown }], OBSIDIAN_READY_MAPPING);
    const relation = read.result.blueprint.relations.find((entry) => entry.name === "links_to_block");
    expect(relation?.character).toBe("dependency");
    const link = read.result.payload.links.find((entry) => entry.type === "links_to_block");
    expect(link).toBeDefined();
    // The reader keeps a link's own fields as its properties, so the block id reaches the edge.
    expect(link).toMatchObject({ source: "map.md", target: "issues/591-x.md", properties: { block: "p1" } });
  });

  it("reads a Canvas file's links as dependencies, and its nodes by their kinds, with the link label kept", () => {
    const bundle = readVault("V", loadVaultFixture("canvas"));
    const read = readGraphFilesWith([{ name: "V.vault.json", json: bundle as unknown }], OBSIDIAN_READY_MAPPING);
    const relations = Object.fromEntries(read.result.blueprint.relations.map((relation) => [relation.name, relation.character]));
    expect(relations).toMatchObject({ on_canvas: "dependency", canvas_edge: "dependency", contains: "containment" });
    const card = read.result.payload.nodes.find((node) => node.label === "An idea")!;
    expect(card.type).toBe("canvas_text");
    expect(card.properties?.path).toBeUndefined();
    const edge = read.result.payload.links.find((link) => link.type === "canvas_edge" && link.properties?.label === "inspires");
    expect(edge).toBeDefined();
  });

  it("reads a bookmark group by its kind and a bookmarked link as a dependency", () => {
    const bookmarks = JSON.stringify({ items: [{ type: "group", title: "Work", items: [{ type: "file", path: "a.md" }] }] });
    const bundle = readVault("V", [{ path: "a.md", text: "# A", modified: 1, size: 3 }, { path: ".obsidian/bookmarks.json", text: bookmarks, modified: 1, size: bookmarks.length }]);
    const read = readGraphFilesWith([{ name: "V.vault.json", json: bundle as unknown }], OBSIDIAN_READY_MAPPING);
    const relations = Object.fromEntries(read.result.blueprint.relations.map((relation) => [relation.name, relation.character]));
    expect(relations).toMatchObject({ bookmarked: "dependency" });
    const group = read.result.payload.nodes.find((node) => node.label === "Work")!;
    expect(group.type).toBe("bookmark_group");
    expect(group.properties?.path).toBeUndefined();
  });

  it("keeps a note's kind and label out of its properties, for the kinds it names, and its path in", () => {
    const read = readGraphFilesWith(FILES, OBSIDIAN_READY_MAPPING);
    const map = read.result.payload.nodes.find((node) => node.label === "Map")!;
    // `group` stays: it is the folder a note sits in, a property people group by.
    expect(map.properties).toEqual({ path: "map.md", group: "", status: "open" });
    expect(map.type).toBe("task");
  });

  it("reads the owner's tracker's grilling and prototype notes like its tasks", () => {
    const bundle = {
      ...BUNDLE,
      nodes: [
        { path: "g.md", label: "G", kind: "grilling", group: "", status: "open" },
        { path: "p.md", label: "P", kind: "prototype", group: "", status: "open" },
      ],
      links: [{ source: "g.md", target: "p.md", relation: "links_to" }],
    };
    const read = readGraphFilesWith([{ name: "V.vault.json", json: bundle as unknown }], OBSIDIAN_READY_MAPPING);
    for (const [label, path] of [["G", "g.md"], ["P", "p.md"]]) {
      expect(read.result.payload.nodes.find((node) => node.label === label)!.properties).toEqual({ path, group: "", status: "open" });
    }
  });

  it("carries a Blueprint summary so the library can draw it before anything loads", () => {
    expect(OBSIDIAN_READY_MAPPING.summary?.kinds.length).toBeGreaterThan(0);
  });
});
