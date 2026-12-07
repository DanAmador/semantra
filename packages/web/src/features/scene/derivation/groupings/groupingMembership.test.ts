import { readFileSync } from "node:fs";

import { readGraphFiles } from "@semantra/core";
import { beforeAll, describe, expect, it } from "vitest";

import { algorithmGraphOf } from "./groupingAlgorithmResults";
import { groupingAlgorithmTasks } from "./groupingAlgorithmTasks";
import {
  bestLinkedId,
  computeGroupingMembership,
  linkDegrees,
  type GroupingAlgorithmValues,
  type GroupingGraphInput,
  type GroupingMembership,
} from "./groupingMembership";

import type { GroupingAlgorithm, GroupingKey } from "@/entities/query/model/grouping";

/** The Graphify sample read as a drop reads it: with its ready mapping (#141). */
const readAsDropped = (json: unknown) => readGraphFiles([{ name: "graph.json", json }]).result;

// The Graphify sample the app ships, parsed by the same format adapter an import uses.
const SAMPLE_JSON = JSON.parse(
  readFileSync(
    new URL("../../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
    "utf8"
  )
);
const SAMPLE: GroupingGraphInput = readAsDropped(SAMPLE_JSON).payload;

const folder: GroupingKey = { kind: "folder" };
const community: GroupingKey = { kind: "field", field: "community" };
const kind: GroupingKey = { kind: "field", field: "kind" };
const contains: GroupingKey = { kind: "relation", relation: "contains" };
const louvain: GroupingKey = { kind: "algorithm", algorithm: "louvain" };
const components: GroupingKey = { kind: "algorithm", algorithm: "components" };
const kCore: GroupingKey = { kind: "algorithm", algorithm: "k-core" };

/** An algorithm's values on a graph, computed here as the grouping Worker computes them. */
const valuesOf = (input: GroupingGraphInput, algorithm: GroupingAlgorithm): ReadonlyMap<string, number> => {
  const graph = algorithmGraphOf(input, null);
  const output = groupingAlgorithmTasks.runGroupingAlgorithm({
    algorithm,
    order: graph.nodes.length,
    links: graph.links,
  });
  return new Map(graph.nodes.map((id, index) => [id, output.clusters[index]!]));
};

/** A result that answers the graph as it is. */
const ready = (values: ReadonlyMap<string, number>): GroupingAlgorithmValues => ({ values, current: true });

const byId = (result: GroupingMembership) => new Map(result.groups.map((group) => [group.id, group]));
const sourceFileOf = (id: string) =>
  String(SAMPLE.nodes.find((node) => node.id === id)?.properties?.source_file ?? "");

describe("group by community (the Graphify default) on the shipped sample", () => {
  it("makes one Group per community value: 73, as the sample has 74 values counting the one node with none", () => {
    const result = computeGroupingMembership(SAMPLE, [community], { minGroupSize: 1 });
    expect(result.groups).toHaveLength(73);
    expect(result.membership.size).toBe(392);
    expect(result.groups.every((group) => group.level === 0 && group.parentId === null)).toBe(true);
    expect(result.character).toBe("category");
  });

  it("folds communities under 3 nodes into one Group named other", () => {
    const result = computeGroupingMembership(SAMPLE, [community]);
    const others = result.groups.filter((group) => group.other);
    expect(others).toHaveLength(1);
    expect(others[0]).toMatchObject({ label: "other", level: 0, parentId: null });
    // 27 communities have 3 or more nodes; the 46 smaller ones share "other".
    expect(result.groups).toHaveLength(28);
    const counted = result.groups.reduce((sum, group) => sum + group.memberCount, 0);
    expect(counted).toBe(392);
  });

  it("names a community by community_name, and an unnamed one after its best-linked member", () => {
    const result = computeGroupingMembership(SAMPLE, [community], { minGroupSize: 1 });
    const labels = result.groups.map((group) => group.label);
    expect(labels).toContain("EPUB Bible Import");
    const epub = result.groups.find((group) => group.label === "EPUB Bible Import")!;
    expect(epub.memberCount).toBe(28);
    const unnamed = result.groups.filter((group) => !SAMPLE.nodes.some(
      (node) => node.properties?.community_name === group.label
    ));
    expect(unnamed.length).toBeGreaterThan(0);
    for (const group of unnamed) {
      expect(group.memberCount === 1 || group.label.startsWith("Around ")).toBe(true);
    }
  });

  it("lists the largest Groups first", () => {
    const result = computeGroupingMembership(SAMPLE, [community], { minGroupSize: 1 });
    const counts = result.groups.map((group) => group.memberCount);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
  });
});

describe("group by folder on the shipped sample", () => {
  const result = computeGroupingMembership(SAMPLE, [folder]);
  const groups = byId(result);
  const src = result.groups.find((group) => group.level === 0 && group.label === "src")!;
  const services = result.groups.find((group) => group.label === "services")!;

  it("nests by directory level: src, then src/services", () => {
    expect(src).toBeDefined();
    expect(services).toMatchObject({ level: 1, parentId: src.id });
    expect(result.character).toBe("structural");
    expect(result.groups.every((group) => group.character === "structural")).toBe(true);
  });

  it("gives every node its folder path, outermost first", () => {
    const serviceNode = SAMPLE.nodes.find((node) =>
      sourceFileOf(node.id).startsWith("src/services/")
    )!;
    expect(result.membership.get(serviceNode.id)).toEqual([src.id, services.id]);
    const mock = SAMPLE.nodes.find((node) =>
      sourceFileOf(node.id).startsWith("src/__tests__/__mocks__/")
    )!;
    const path = result.membership.get(mock.id)!.map((id) => groups.get(id)!.label);
    expect(path).toEqual(["src", "__tests__", "__mocks__"]);
  });

  it("puts files at the top of the tree in a Group named top level", () => {
    const topLevel = result.groups.find((group) => group.label === "top level")!;
    expect(topLevel).toMatchObject({ level: 0, parentId: null, memberCount: 63 });
  });

  it("counts a folder's members through its sub-folders", () => {
    const children = result.groups.filter((group) => group.parentId === src.id);
    const childTotal = children.reduce((sum, group) => sum + group.memberCount, 0);
    expect(src.memberCount).toBe(childTotal + 29);
    expect(src.memberCount + 63).toBe(393);
  });
});

describe("group by folder then community", () => {
  const result = computeGroupingMembership(SAMPLE, [folder, community]);
  const groups = byId(result);

  it("nests each community inside the innermost folder of its members", () => {
    const communityGroups = result.groups.filter((group) => group.keyIndex === 1);
    expect(communityGroups.length).toBeGreaterThan(0);
    for (const group of communityGroups) {
      const parent = groups.get(group.parentId!)!;
      expect(parent.keyIndex).toBe(0);
      expect(group.level).toBe(parent.level + 1);
    }
    expect(result.character).toBe("mixed");
  });

  it("gives a node its folders and then its community", () => {
    const epubNode = SAMPLE.nodes.find(
      (node) =>
        node.properties?.community_name === "EPUB Bible Import" &&
        sourceFileOf(node.id).startsWith("src/services/")
    )!;
    const path = result.membership.get(epubNode.id)!.map((id) => groups.get(id)!);
    expect(path.map((group) => group.keyIndex)).toEqual([0, 0, 1]);
    expect(path.map((group) => group.label)).toEqual(["src", "services", "EPUB Bible Import"]);
  });

  it("lists a folder's sub-folders before its own communities, each largest first", () => {
    const src = result.groups.find((group) => group.level === 0 && group.label === "src")!;
    const children = result.groups.filter((group) => group.parentId === src.id && !group.other);
    const keyIndices = children.map((group) => group.keyIndex);
    expect(keyIndices).toEqual([...keyIndices].sort((a, b) => a - b));
    expect(keyIndices[0]).toBe(0);
    expect(keyIndices.at(-1)).toBe(1);
  });

  it("folds tiny communities into other in <folder>, never a Group of one or two", () => {
    for (const group of result.groups) {
      if (group.other) {
        expect(group.label).toBe(`other in ${groups.get(group.parentId!)!.label}`);
        continue;
      }
      expect(group.memberCount).toBeGreaterThanOrEqual(3);
    }
    expect(result.groups.some((group) => group.label === "other in services")).toBe(true);
  });
});

describe("stable Group ids", () => {
  it("keeps every id when the nodes arrive in another order", () => {
    const shuffled: GroupingGraphInput = {
      nodes: [...SAMPLE.nodes].reverse(),
      links: [...SAMPLE.links].reverse(),
    };
    for (const keys of [[community], [folder], [folder, community]]) {
      const a = computeGroupingMembership(SAMPLE, keys);
      const b = computeGroupingMembership(shuffled, keys);
      expect(b.groups).toEqual(a.groups);
    }
  });

  it("keeps each Group's id when an unrelated node joins the graph", () => {
    const before = computeGroupingMembership(SAMPLE, [folder, community], { minGroupSize: 1 });
    const grown: GroupingGraphInput = {
      nodes: [
        ...SAMPLE.nodes,
        { id: "zz_new", label: "new.ts", properties: { source_file: "docs/new.ts", community: 999 } },
      ],
      links: SAMPLE.links,
    };
    const after = byId(computeGroupingMembership(grown, [folder, community], { minGroupSize: 1 }));
    for (const group of before.groups) {
      expect(after.get(group.id)?.label, group.id).toBe(group.label);
    }
  });
});

describe("group by louvain", () => {
  let assignments: ReadonlyMap<string, number>;
  beforeAll(() => {
    assignments = valuesOf(SAMPLE, "louvain");
  });

  it("names every cluster after its best-linked member and asks for Louvain only once", () => {
    const asked: GroupingAlgorithm[] = [];
    const result = computeGroupingMembership(SAMPLE, [louvain], {
      algorithm: (algorithm) => {
        asked.push(algorithm);
        return ready(assignments);
      },
    });
    expect(asked).toEqual(["louvain"]);
    expect(result.groups.length).toBeGreaterThan(1);
    expect(result.pending).toBeUndefined();
    for (const group of result.groups) {
      if (group.other) continue;
      expect(group.id.startsWith("louvain:")).toBe(true);
      expect(group.label.startsWith("Around ")).toBe(true);
      expect(group.character).toBe("category");
    }
  });

  it("never asks for an algorithm when no key needs it", () => {
    computeGroupingMembership(SAMPLE, [folder, community], {
      algorithm: () => {
        throw new Error("An algorithm ran for a Grouping that doesn't use it");
      },
    });
  });
});

describe("group by components and k-core (#126)", () => {
  // Two pieces and a node with no links. Piece one: a four-node clique {a, b, c, d} (core 3), a
  // triangle {p, q, r} (core 2) hanging off d, and a five-node tail off a (core 1). Piece two:
  // x, y, z in a row (core 1).
  const ids = ["a", "b", "c", "d", "p", "q", "r", "t1", "t2", "t3", "t4", "t5", "x", "y", "z", "alone"];
  const pairs: Array<[string, string]> = [
    ["a", "b"], ["a", "c"], ["a", "d"], ["b", "c"], ["b", "d"], ["c", "d"],
    ["p", "q"], ["q", "r"], ["r", "p"], ["d", "p"],
    ["a", "t1"], ["t1", "t2"], ["t2", "t3"], ["t3", "t4"], ["t4", "t5"],
    ["x", "y"], ["y", "z"],
  ];
  const graph: GroupingGraphInput = {
    nodes: ids.map((id) => ({ id, label: id })),
    links: pairs.map(([source, target]) => ({ source, target })),
  };

  it("components: one Group per linked piece, named after its best-linked member; a node with no links is in none", () => {
    const result = computeGroupingMembership(graph, [components], {
      algorithm: () => ready(valuesOf(graph, "components")),
    });
    expect(result.groups.map((group) => [group.id, group.label, group.memberCount])).toEqual([
      ["components:a", "Around a", 12],
      ["components:x", "Around y", 3],
    ]);
    expect(result.membership.has("alone")).toBe(false);
    expect(result.membership.get("t5")).toEqual(["components:a"]);
  });

  it('k-core: one Group per shell, "core k", densest first whatever its size; core 0 is in none', () => {
    const result = computeGroupingMembership(graph, [kCore], {
      algorithm: () => ready(valuesOf(graph, "k-core")),
    });
    expect(result.groups.map((group) => [group.id, group.label, group.memberCount])).toEqual([
      ["k-core:3", "core 3", 4],
      ["k-core:2", "core 2", 3],
      ["k-core:1", "core 1", 8],
    ]);
    expect(result.membership.get("q")).toEqual(["k-core:2"]);
    expect(result.membership.has("alone")).toBe(false);
  });

  it("nests like any key: components then k-core", () => {
    const result = computeGroupingMembership(graph, [components, kCore], {
      algorithm: (algorithm) => ready(valuesOf(graph, algorithm)),
      minGroupSize: 1,
    });
    expect(result.membership.get("q")).toEqual(["components:a", "components:a|k-core:2"]);
    expect(result.membership.get("y")).toEqual(["components:x", "components:x|k-core:1"]);
  });

  it("before the first result: no Groups, and it says it is waiting", () => {
    const result = computeGroupingMembership(graph, [components], {
      algorithm: () => ({ values: null, current: false }),
    });
    expect(result.groups).toEqual([]);
    expect(result.pending).toBe("first");
  });

  it("while a newer graph's result is on its way, the last result's Groups stand in", () => {
    const last = valuesOf(graph, "components");
    const grown: GroupingGraphInput = { nodes: [...graph.nodes, { id: "new", label: "new" }], links: graph.links };
    const result = computeGroupingMembership(grown, [components], {
      algorithm: () => ({ values: last, current: false }),
    });
    expect(result.groups.map((group) => group.id)).toEqual(["components:a", "components:x"]);
    expect(result.membership.has("new")).toBe(false);
    expect(result.pending).toBe("refresh");
  });

  it("says in plain words when the algorithm failed on this graph", () => {
    const result = computeGroupingMembership(graph, [kCore], {
      algorithm: () => ({ values: null, current: false, error: "The background worker stopped; try again." }),
    });
    expect(result.groups).toEqual([]);
    expect(result.unavailable).toBe("Couldn't group by k-core. The background worker stopped; try again.");
    expect(result.unavailable).not.toMatch(/\u2014/);
  });

  it("names the Louvain key as communities in what it tells a person", () => {
    const result = computeGroupingMembership(graph, [{ kind: "algorithm", algorithm: "louvain" }], {
      algorithm: () => ({ values: null, current: false, error: "The background worker stopped; try again." }),
    });
    expect(result.unavailable).toBe("Couldn't group by communities. The background worker stopped; try again.");
  });
});

describe("group by a containment relation", () => {
  it("makes one Group per container, named after it, with the container inside", () => {
    const result = computeGroupingMembership(SAMPLE, [contains], { minGroupSize: 1 });
    expect(result.groups.length).toBeGreaterThan(0);
    for (const group of result.groups.filter((candidate) => !candidate.other && candidate.level === 0)) {
      const container = SAMPLE.nodes.find((node) => node.label === group.label);
      expect(container, group.label).toBeDefined();
    }
    const fileNode = SAMPLE.nodes.find((node) => node.id === "src_convertsuggester_ts")!;
    const groupIds = result.membership.get(fileNode.id)!;
    expect(byId(result).get(groupIds[0]!)!.label).toBe(fileNode.label);
    const child = SAMPLE.links.find(
      (link) => link.source === fileNode.id && link.type === "contains"
    )!;
    expect(result.membership.get(child.target)![0]).toBe(groupIds[0]);
    expect(result.character).toBe("structural");
  });
});

describe("scope and availability", () => {
  it("sorts only the nodes in scope", () => {
    const code = new Set(SAMPLE.nodes.filter((node) => node.type === "code").map((node) => node.id));
    const result = computeGroupingMembership(SAMPLE, [kind], { scope: code });
    expect(result.groups.map((group) => group.label)).toEqual(["code"]);
    expect(result.membership.size).toBe(code.size);
  });

  it("returns no Groups, and waits for nothing, when no algorithm can run here", () => {
    const result = computeGroupingMembership(SAMPLE, [{ kind: "algorithm", algorithm: "components" }]);
    expect(result.groups).toEqual([]);
    expect(result.membership.size).toBe(0);
    expect(result.pending).toBeUndefined();
  });
});

describe("naming and folding rules on a small graph", () => {
  // hub links to a, b, c; all four share community 1 (no name); d and e are community 2.
  const small: GroupingGraphInput = {
    nodes: [
      { id: "hub", label: "main.ts", properties: { community: 1, source_file: "src/main.ts" } },
      { id: "a", label: "a.ts", properties: { community: 1, source_file: "src/a.ts" } },
      { id: "b", label: "b.ts", properties: { community: 1, source_file: "src/b.ts" } },
      { id: "c", label: "c.ts", properties: { community: 1, source_file: "src/lib/c.ts" } },
      { id: "d", label: "d.ts", properties: { community: 2, source_file: "src/lib/d.ts" } },
      { id: "e", label: "e.ts", properties: { community: 2, source_file: "src/lib/e.ts" } },
    ],
    links: [
      { source: "hub", target: "a" },
      { source: "hub", target: "b" },
      { source: "hub", target: "c" },
      { source: "d", target: "e" },
    ],
  };

  it('names an unnamed Group "Around <best-linked member>", and a one-node Group after that node', () => {
    const result = computeGroupingMembership(small, [community], { minGroupSize: 1 });
    expect(result.groups.map((group) => group.label)).toEqual(["Around main.ts", "Around d.ts"]);
    const single = computeGroupingMembership(
      { nodes: small.nodes.slice(0, 1), links: [] },
      [community],
      { minGroupSize: 1 }
    );
    expect(single.groups.map((group) => group.label)).toEqual(["main.ts"]);
  });

  it('folds a tiny top-level Group into "other"', () => {
    const result = computeGroupingMembership(small, [community]);
    expect(result.groups.map((group) => [group.label, group.memberCount, group.other])).toEqual([
      ["Around main.ts", 4, false],
      ["other", 2, true],
    ]);
    expect(result.membership.get("d")).toEqual([result.groups[1]!.id]);
  });

  it("drops a level whose Groups are all tiny, leaving its nodes in the parent", () => {
    // Inside src/lib, community 1 has one node and community 2 has two: both under 3.
    const result = computeGroupingMembership(small, [folder, community]);
    const lib = result.groups.find((group) => group.label === "lib")!;
    expect(result.groups.some((group) => group.parentId === lib.id)).toBe(false);
    expect(result.membership.get("d")!.at(-1)).toBe(lib.id);
  });
});

describe("linkDegrees: the links each node has among a set of nodes", () => {
  const ids = new Set(["a", "b", "c", "d"]);

  it("adds one to each end of every link, parallel links each time, whichever way they point", () => {
    const degree = linkDegrees(ids, [
      { source: "a", target: "b" },
      { source: "b", target: "a" },
      { source: "a", target: "c" },
    ]);
    expect(Object.fromEntries(degree)).toEqual({ a: 3, b: 2, c: 1 });
  });

  it("leaves out a node with no links, self-links, and links to a node not in the set", () => {
    const degree = linkDegrees(ids, [
      { source: "a", target: "a" },
      { source: "b", target: "gone" },
      { source: "gone", target: "c" },
      { source: "c", target: "d" },
    ]);
    expect(Object.fromEntries(degree)).toEqual({ c: 1, d: 1 });
    expect(degree.has("a")).toBe(false);
  });

  it("reads the ends as text, so a numeric id matches its string", () => {
    const degree = linkDegrees(new Set(["1", "2"]), [{ source: 1, target: { toString: () => "2" } }]);
    expect(Object.fromEntries(degree)).toEqual({ "1": 1, "2": 1 });
  });
});

describe("bestLinkedId: the member a Group is named after", () => {
  const labels: Record<string, string> = { a: "Zed", b: "Alpha", c: "Alpha", d: "Mid" };
  const labelOf = (id: string) => labels[id] ?? id;

  it("is the member with the most links", () => {
    const degree = new Map([["a", 3], ["b", 1], ["c", 2], ["d", 3]]);
    // a and d tie on 3 links; Mid sorts before Zed.
    expect(bestLinkedId(["a", "b", "c", "d"], degree, labelOf)).toBe("d");
    expect(bestLinkedId(["b", "c"], degree, labelOf)).toBe("c");
  });

  it("breaks a tie on links by the smaller label, then by the smaller id", () => {
    const degree = new Map([["a", 2], ["b", 2], ["c", 2]]);
    expect(bestLinkedId(["a", "b"], degree, labelOf)).toBe("b");
    // b and c share the label Alpha, so the smaller id wins, whatever the order.
    expect(bestLinkedId(["c", "b"], degree, labelOf)).toBe("b");
    expect(bestLinkedId(["a", "c", "b"], degree, labelOf)).toBe("b");
  });

  it("counts a member with no entry as having no links", () => {
    expect(bestLinkedId(["b", "a"], new Map([["a", 1]]), labelOf)).toBe("a");
    expect(bestLinkedId(["c", "b"], new Map(), labelOf)).toBe("b");
  });

  it("is the one member of a Group of one", () => {
    expect(bestLinkedId(["d"], new Map(), labelOf)).toBe("d");
  });
});
