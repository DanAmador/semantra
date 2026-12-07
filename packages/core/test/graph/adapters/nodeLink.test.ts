// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
// Lives outside `src/` so core's `tsc` build never sees the vitest import.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import {
  NodeLinkParseError,
  parseNodeLink,
} from "../../../src/graph/adapters/nodeLink";
import { readGraphFiles } from "../../../src/graph/adapters/readyMappings";

const fixture = JSON.parse(
  readFileSync(
    new URL("../../fixtures/graphify-obsidian-library-linker.json", import.meta.url),
    "utf8",
  ),
) as unknown;

// Graphify's own reading is a ready mapping (#141): a drop of its shape is read with it.
describe("the Graphify sample (obsidian-library-linker), read as a drop is", () => {
  const read = readGraphFiles([{ name: "graph.json", json: fixture }]);
  const { result } = read;

  it("keeps every node and link", () => {
    expect(result.payload.nodes).toHaveLength(393);
    expect(result.payload.links).toHaveLength(515);
    expect(result.stats.nodeCount).toBe(393);
    expect(result.stats.linkCount).toBe(515);
    expect(result.stats.danglingLinks).toBe(0);
    expect(result.stats.duplicateLinks).toBe(0);
  });

  it("is read with Graphify's ready mapping, whose fields are Graphify's own", () => {
    expect(read.readWith).toEqual({ id: "graphify", name: "Graphify" });
    expect(result.mapping).toEqual({
      format: "node-link",
      id: "id",
      kind: "file_type",
      label: "label",
      assembly: null,
      position: null,
      cluster: "community",
      clusterName: "community_name",
      edgeKind: "relation",
      edgeId: null,
      confidence: "confidence",
      sourceLocation: "source_file:source_location",
    });
  });

  // The Graphify path must not move while the generic node-link path learns to detect
  // fields, nor when Graphify's own branch became a ready mapping (#141). These digests were
  // taken from the parser before that work (2026-09-28).
  it("imports byte-for-byte as it did before generic detection", () => {
    const sha = (value: unknown) =>
      createHash("sha256").update(JSON.stringify(value)).digest("hex");
    expect(sha(result.payload)).toBe(
      "d876398e2f59f63d673d0f41b8294b838eb86734def3f9a94c9caf7fb9e957b8",
    );
    expect(sha(result.blueprint)).toBe(
      "32ca195d8db49927174ac879b4faf82b25dc8978fcf75cd2b90708f27e8e3202",
    );
    expect(result.directed).toBe(false);
    expect(result.name).toBeNull();
    // The stats only gain keys; every earlier one keeps its value.
    expect(result.stats).toEqual({
      nodeCount: 393,
      linkCount: 515,
      skippedNodes: 0,
      duplicateLinks: 0,
      danglingLinks: 0,
      clusterCount: 73,
      kindCounts: { code: 351, concept: 30, rationale: 10, document: 2 },
      relationCounts: {
        contains: 98,
        method: 135,
        calls: 195,
        conceptually_related_to: 10,
        imports_from: 18,
        semantically_similar_to: 7,
        references: 43,
        implements: 4,
        shares_data_with: 5,
      },
      confidenceCounts: { EXTRACTED: 392, INFERRED: 123 },
      hyperedgeCount: 0,
      positionedNodes: 0,
      droppedNodeFields: [],
      droppedLinkFields: [],
    });
  });

  it("maps kind from file_type and keeps the label", () => {
    const hub = result.payload.nodes.find(
      (node) => node.id === "src_services_bibleepubimportservice_bibleepubimportservice",
    );
    expect(hub?.label).toBe("BibleEpubImportService");
    expect(hub?.type).toBe("code");
    expect(result.stats.kindCounts).toEqual({
      code: 351,
      concept: 30,
      rationale: 10,
      document: 2,
    });
  });

  it("preserves communities as node properties", () => {
    const epub = result.payload.nodes.filter(
      (node) => node.properties?.community_name === "EPUB Bible Import",
    );
    expect(epub).toHaveLength(28);
    const communityIds = new Set(epub.map((node) => node.properties?.community));
    expect(communityIds.size).toBe(1);
    expect(typeof [...communityIds][0]).toBe("number");
    // 74 distinct `community` values in the file, one of which is `null` (unclustered).
    expect(result.stats.clusterCount).toBe(73);
  });

  it("keeps provenance properties on nodes", () => {
    const node = result.payload.nodes.find((n) => n.id === "version_bump_mjs");
    expect(node?.properties).toMatchObject({
      community: 71,
      source_file: "version-bump.mjs",
      source_location: "L1",
    });
  });

  it("keeps edge kind, confidence and a stable edge id", () => {
    const inferred = result.payload.links.filter(
      (link) => link.properties?.confidence === "INFERRED",
    );
    expect(inferred).toHaveLength(123);
    expect(result.stats.confidenceCounts).toEqual({ EXTRACTED: 392, INFERRED: 123 });
    const contains = result.payload.links.find(
      (link) =>
        link.source === "src_convertsuggester_ts" &&
        link.target === "src_convertsuggester_convertsuggester",
    );
    expect(contains?.type).toBe("contains");
    expect(contains?.id).toBe("src_convertsuggester_ts|contains|src_convertsuggester_convertsuggester");
  });

  it("reports the hub degree of 21", () => {
    const hubId = "src_services_bibleepubimportservice_bibleepubimportservice";
    const degree = result.payload.links.filter(
      (link) => link.source === hubId || link.target === hubId,
    ).length;
    expect(degree).toBe(21);
  });
});

describe("parseNodeLink variants", () => {
  it("accepts numeric ids, an `edges` key and object endpoints", () => {
    const result = parseNodeLink({
      directed: true,
      nodes: [{ id: 0, name: "Zero", type: "person" }, { id: 1 }, { id: 2 }],
      edges: [
        { source: 0, target: 1, type: "knows" },
        { source: { id: 1 }, target: { id: 2 } },
      ],
    });
    expect(result.payload.nodes.map((node) => node.id)).toEqual(["0", "1", "2"]);
    expect(result.payload.nodes[0]).toMatchObject({ label: "Zero", type: "person" });
    expect(result.payload.nodes[1]?.label).toBe("1");
    expect(result.payload.links).toEqual([
      expect.objectContaining({ id: "0|knows|1", source: "0", target: "1", type: "knows" }),
      expect.objectContaining({ id: "1||2", source: "1", target: "2" }),
    ]);
    expect(result.mapping.format).toBe("node-link");
    expect(result.mapping.kind).toBe("type");
    expect(result.mapping.edgeKind).toBe("type");
    expect(result.mapping.cluster).toBeNull();
    expect(result.directed).toBe(true);
  });

  it("builds a Blueprint and counts relations for a plain node-link file", () => {
    const result = parseNodeLink({
      directed: true,
      nodes: [
        { id: "root", type: "folder" },
        { id: "a", type: "folder" },
        { id: "b", type: "file" },
      ],
      links: [
        { source: "root", target: "a", type: "holds" },
        { source: "a", target: "b", type: "holds" },
        { source: "b", target: "root", type: "mentions" },
        { source: "a", target: "root" },
      ],
    });
    expect(result.stats.relationCounts).toEqual({ holds: 2, mentions: 1 });
    expect(result.blueprint.kinds.map((kind) => [kind.name, kind.count])).toEqual([
      ["folder", 2],
      ["file", 1],
    ]);
    const holds = result.blueprint.relations.find((relation) => relation.name === "holds");
    expect(holds).toMatchObject({ character: "containment", directed: true, count: 2 });
    // The relation-less link is still in the Blueprint, under the empty name.
    expect(result.blueprint.relations.map((relation) => relation.name)).toEqual([
      "holds",
      "",
      "mentions",
    ]);
  });

  it("profiles only the fields the import keeps, so the Blueprint never offers a missing one", () => {
    const result = parseNodeLink({
      nodes: [
        { id: "a", name: "A", type: "person", group: 1, x: 0.5, community: 2, links: [{ to: "b" }] },
        { id: "b", name: "B", type: "person", group: 2, x: 0.7, community: 2, links: [] },
      ],
      links: [],
    });
    // Every field is kept (a lone `x` is not a position), except the list of objects.
    expect(result.blueprint.fields.map((field) => field.name)).toEqual([
      "community",
      "group",
      "id",
      "name",
      "type",
      "x",
    ]);
    const kept = new Set(Object.keys(result.payload.nodes[0]?.properties ?? {}));
    for (const field of result.blueprint.fields) expect(kept.has(field.name)).toBe(true);
  });

  it("leaves relations unknown when an undirected plain file gives no other clue", () => {
    const result = parseNodeLink({
      nodes: [{ id: "a" }, { id: "b" }, { id: "c" }],
      links: [
        { source: "a", target: "b", type: "holds" },
        { source: "a", target: "c", type: "similar_to" },
      ],
    });
    const characters = Object.fromEntries(
      result.blueprint.relations.map((relation) => [relation.name, relation.character]),
    );
    expect(characters).toEqual({ holds: "unknown", similar_to: "similarity" });
  });

  it("dedupes repeated links and drops links to unknown nodes", () => {
    const result = parseNodeLink({
      nodes: [{ id: "a" }, { id: "b" }],
      links: [
        { source: "a", target: "b", relation: "calls" },
        { source: "a", target: "b", relation: "calls" },
        { source: "a", target: "missing", relation: "calls" },
      ],
    });
    expect(result.payload.links).toHaveLength(1);
    expect(result.stats.duplicateLinks).toBe(1);
    expect(result.stats.danglingLinks).toBe(1);
  });

  it("prefers the legacy _src/_tgt direction when present", () => {
    const result = parseNodeLink({
      nodes: [{ id: "a" }, { id: "b" }],
      links: [{ source: "a", target: "b", _src: "b", _tgt: "a", relation: "calls" }],
    });
    expect(result.payload.links[0]).toMatchObject({ source: "b", target: "a" });
  });

  it("skips nodes without an id and duplicate node ids", () => {
    // `id` is on 10 of 11 nodes: enough (90%) to be the id field.
    const named = ["a", "b", "c", "d", "e", "f", "g", "h", "i"].map((id) => ({ id }));
    const result = parseNodeLink({
      nodes: [...named, { label: "no id" }, { id: "a", label: "again" }],
      links: [],
    });
    expect(result.mapping.id).toBe("id");
    expect(result.payload.nodes).toHaveLength(9);
    expect(result.stats.skippedNodes).toBe(2);
  });

  it("rejects a file with no nodes list", () => {
    expect(() => parseNodeLink({ links: [] })).toThrow(NodeLinkParseError);
    expect(() => parseNodeLink({ links: [] })).toThrow(/nodes/);
  });

  it("rejects a file with no links or edges list", () => {
    expect(() => parseNodeLink({ nodes: [] })).toThrow(/links/);
  });

  it("words its errors for people, without format jargon", () => {
    for (const bad of [{ links: [] }, { nodes: [] }, [1], null]) {
      expect(() => parseNodeLink(bad)).toThrow(/A graph file (needs|is a JSON object with) "nodes" and "links"/);
    }
  });

  it("rejects values that are not a JSON object", () => {
    expect(() => parseNodeLink([1, 2, 3])).toThrow(NodeLinkParseError);
    expect(() => parseNodeLink(null)).toThrow(NodeLinkParseError);
    expect(() => parseNodeLink("graph")).toThrow(NodeLinkParseError);
  });
});
