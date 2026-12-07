// Answers on a file cost the links of the nodes they return, never the whole link list (#267).
// Counted, not timed: the Dataset's link Map and adjacency lists are wrapped to count what is read.
import { describe, expect, it } from "vitest";

import { buildImportedDataset, expandAlongRelation, neighbourhood, subgraph, withinPayload, type ImportedDataset } from "./datasetGraph";
import { importedDatasetId } from "./identity";
import { importedSceneId } from "./identity";

const NODES = 50_000;
const FANOUT = 5;

/** A generated tree of NODES nodes, FANOUT children each, plus a `cites` link from each node to its next sibling. */
const generated = (): ImportedDataset => {
  const nodes = Array.from({ length: NODES }, (_, i) => ({ id: `n${i}`, label: `Node ${i}`, type: "thing" }));
  const links = [];
  for (let i = 1; i < NODES; i += 1) {
    links.push({ id: `c${i}`, source: `n${Math.floor((i - 1) / FANOUT)}`, target: `n${i}`, type: "contains" });
    if (i + 1 < NODES) links.push({ id: `k${i}`, source: `n${i}`, target: `n${i + 1}`, type: "cites" });
  }
  const parsed = {
    payload: { nodes, links },
    mapping: {},
    stats: {},
    directed: true,
    blueprint: {
      relations: [{ name: "contains", character: "containment", parentEnd: "source" }],
    },
  } as never;
  return buildImportedDataset({
    id: importedDatasetId("gen.json", "gen"),
    name: "gen",
    fileName: "gen.json",
    parsed,
    files: [],
    fileMapping: {} as never,
  });
};

/** The Dataset with its link Map and adjacency lists counting every read. */
const counted = (dataset: ImportedDataset) => {
  const counts = { linkGets: 0, linkScans: 0, adjacencyEntriesRead: 0 };
  const links = new Map(dataset.index.links);
  const realGet = links.get.bind(links);
  links.get = (key) => {
    counts.linkGets += 1;
    return realGet(key);
  };
  const scan = () => {
    counts.linkScans += 1;
    throw new Error("the whole link list was walked");
  };
  links.values = scan as never;
  links.entries = scan as never;
  links.forEach = scan as never;
  links[Symbol.iterator] = scan as never;
  const adjacency = new Map<string, never>();
  for (const [id, list] of dataset.index.adjacency) {
    adjacency.set(
      id,
      new Proxy(list as unknown as object[], {
        get: (target, key, receiver) => {
          if (key === Symbol.iterator) {
            return function* () {
              for (const entry of target) {
                counts.adjacencyEntriesRead += 1;
                yield entry;
              }
            };
          }
          return Reflect.get(target, key, receiver);
        },
      }) as never,
    );
  }
  return { dataset: { ...dataset, index: { ...dataset.index, links, adjacency } } as ImportedDataset, counts };
};

describe("answers on a 50,000-node Dataset", () => {
  const dataset = generated();
  const id = (raw: string) => importedSceneId(dataset.id, raw);

  it("is the size it claims, with a link list far longer than any answer", () => {
    expect(dataset.index.nodes.size).toBe(NODES);
    expect(dataset.index.links.size).toBeGreaterThan(90_000);
  });

  it("subgraph reads only the links of the nodes it is given, and returns exactly those among them", () => {
    const { dataset: probe, counts } = counted(dataset);
    const kept = new Set([id("n0"), id("n1"), id("n2"), id("n3"), id("n9000")]);
    const result = subgraph(probe, kept);
    expect(result.nodes).toHaveLength(5);
    // n0->n1, n0->n2, n0->n3 (contains) and n1->n2, n2->n3 (cites).
    expect(result.links.map((l) => l.id).sort()).toEqual(
      [id("c1"), id("c2"), id("c3"), id("k1"), id("k2")].sort(),
    );
    expect(counts.linkScans).toBe(0);
    expect(counts.linkGets).toBe(result.links.length);
    // Bounded by the kept nodes' own links (here: a handful), not the ~100,000 in the Dataset.
    expect(counts.adjacencyEntriesRead).toBeLessThan(40);
  });

  it("expand reads only the anchor's links, and fetches only the links it returns", () => {
    const { dataset: probe, counts } = counted(dataset);
    const result = expandAlongRelation(probe, id("n7"), "contains", "out", 80);
    expect(result.links).toHaveLength(FANOUT);
    expect(counts.linkScans).toBe(0);
    expect(counts.linkGets).toBe(FANOUT);
    expect(counts.adjacencyEntriesRead).toBeLessThan(20);
  });

  it("a neighbourhood and a load within with a depth touch only the nodes they return", () => {
    const near = counted(dataset);
    const around = neighbourhood(near.dataset, id("n10"), 1, "both", 80);
    expect(around.links.length).toBeGreaterThan(0);
    expect(near.counts.linkScans).toBe(0);
    expect(near.counts.linkGets).toBe(around.links.length);

    const within = counted(dataset);
    const top = withinPayload(within.dataset, { roots: ["n0"], depth: 2 });
    expect(top.nodes).toHaveLength(1 + FANOUT + FANOUT * FANOUT);
    expect(within.counts.linkScans).toBe(0);
    expect(within.counts.linkGets).toBe(top.links.length);
    expect(within.counts.adjacencyEntriesRead).toBeLessThan(400);
  });
});
