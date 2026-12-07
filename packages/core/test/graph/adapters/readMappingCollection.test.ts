// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
// Lives outside `src/` so core's `tsc` build never sees the vitest import.

// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { applyMapping, inferMapping, readMappingCollection } from "../../../src/graph/adapters/graphFiles";

/**
 * What one collection of a Mapping reads from its file (#205): the records the read itself takes,
 * so a view that says what a file gave counts what the Dataset holds. Made-up files.
 */

/** A folder tree: records nested in records through `children`. */
const SHED = {
  title: "Garden shed",
  items: [
    { id: "f1", name: "Tools", children: [{ id: "f2", name: "Rake" }, { id: "f3", name: "Spade" }, { id: "f4", name: "Hoe" }] },
    { id: "f5", name: "Pots", children: [{ id: "f6", name: "Big pot" }, { id: "f7", name: "Small pot" }] },
  ],
};

/** Records split by a type field, one type padded with a space and one a number. */
const THINGS = {
  things: [
    { id: "a", kind: "Tool", name: "Rake" },
    { id: "b", kind: "Tool", name: "Spade" },
    { id: "c", kind: "Tool", name: "Fork" },
    { id: "d", kind: " Tool", name: "Hoe" },
    { id: "e", kind: "Pot", name: "Big" },
    { id: "f", kind: "Pot", name: "Small" },
    { id: "g", kind: "Pot", name: "Tall" },
    { id: "h", kind: "Seed", name: "Bean" },
    { id: "i", kind: "Seed", name: "Pea" },
    { id: "j", kind: 7, name: "Seven" },
  ],
};

/** How many nodes of each kind the read makes. */
const nodesByKind = (json: unknown): Record<string, number> => {
  const files = [{ name: "file.json", json }];
  const { payload } = applyMapping(inferMapping(files), files);
  const counts: Record<string, number> = {};
  for (const node of payload.nodes) counts[node.type ?? ""] = (counts[node.type ?? ""] ?? 0) + 1;
  return counts;
};

describe("readMappingCollection", () => {
  it("flattens nested records as the read does, their lists read as the ids they hold", () => {
    const mapping = inferMapping([{ name: "shed.json", json: SHED }]);
    const [kind] = mapping.kinds;
    expect(kind?.collections[0]?.nested).toBe("children");
    const read = readMappingCollection(SHED, kind!.collections[0]!)!;
    expect(read.records.map((record) => record.id)).toEqual(["f1", "f2", "f3", "f4", "f5", "f6", "f7"]);
    expect(read.records[0]!.children).toEqual(["f2", "f3", "f4"]);
    expect(read.records.length).toBe(nodesByKind(SHED)[kind!.name]);
  });

  it("takes a split's own records by their trimmed type, and a type that is no text as none", () => {
    const mapping = inferMapping([{ name: "things.json", json: THINGS }]);
    const counts = Object.fromEntries(
      mapping.kinds.map((kind) => [kind.name, readMappingCollection(THINGS, kind.collections[0]!)!.records.length]),
    );
    expect(counts).toEqual(nodesByKind(THINGS));
    // " Tool" is a Tool; the number is no type, so it reads with the records that carry none.
    expect(counts.Tool).toBe(4);
    expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBe(10);
  });

  it("gives a node-link collection's links list, and nothing for a file without the collection", () => {
    const json = { nodes: [{ id: "a" }, { id: "b" }], links: [{ source: "a", target: "b" }, { source: "b", target: "a" }] };
    const read = readMappingCollection(json, { file: 0, key: "nodes", id: { from: "field", field: "id" }, links: { key: "links", kindField: null } });
    expect(read).toMatchObject({ records: [{ id: "a" }, { id: "b" }] });
    expect(read!.links).toHaveLength(2);
    expect(readMappingCollection({ other: [] }, { file: 0, key: "nodes", id: { from: "field", field: "id" } })).toBeNull();
  });
});
