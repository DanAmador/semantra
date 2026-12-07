import { describe, expect, it } from "vitest";

import { louvainFoldHierarchy } from "./foldHierarchy";
import { EMPTY_FOLD_PLAN, foldPlan, type FoldSource, type FoldSourceLink } from "./foldPlan";

// Three communities A, B and C and two loose nodes, as ticket 040's prototype used. 20 links,
// among them a parallel and a reciprocal pair: a2 to b1 is linked twice one way and once back.
const A = ["a1", "a2", "a3", "a4", "a5"];
const B = ["b1", "b2", "b3", "b4"];
const C = ["c1", "c2", "c3"];
const LOOSE = ["x1", "x2"];
const NODES = [...A, ...B, ...C, ...LOOSE].sort();

const link = (key: string, source: string, target: string, type = "calls"): FoldSourceLink => ({ key, source, target, type });
const LINKS: FoldSourceLink[] = [
  ["a1", "a2"], ["a2", "a3"], ["a3", "a4"], ["a4", "a5"], ["a5", "a1"], ["a1", "a3"],
  ["b1", "b2"], ["b2", "b3"], ["b3", "b4"], ["b4", "b1"],
  ["c1", "c2"], ["c2", "c3"],
  ["a2", "b1"], ["a3", "b1"], ["a4", "c1"], ["b3", "c2"], ["a1", "x1"], ["c3", "x2"],
  ["b1", "a2"], ["a2", "b1"],
].map(([source, target], index) => link(`e${index}`, source!, target!, index % 2 === 0 ? "calls" : "imports"));
const SOURCE: FoldSource = { nodes: NODES.map((id) => ({ id })), links: LINKS };

// Rung 1: A, B and C. Rung 2 (the top): A with B, and C. The loose nodes are alone in both.
const cluster = (of: (id: string) => number) => NODES.map(of);
const RUNG1 = cluster((id) => (A.includes(id) ? 0 : B.includes(id) ? 1 : C.includes(id) ? 2 : id === "x1" ? 3 : 4));
const RUNG2 = cluster((id) => (A.includes(id) || B.includes(id) ? 0 : C.includes(id) ? 1 : id === "x1" ? 2 : 3));
const HIERARCHY = louvainFoldHierarchy({ nodes: NODES, levels: [RUNG1, RUNG2] });
const [GA, GB, GC] = ["louvain@1:a1", "louvain@1:b1", "louvain@1:c1"];
const GAB = "louvain:a1";

/** What the Scene would draw: the nodes shown and the links, a fold link counting for its `count`. */
const drawn = (source: FoldSource, plan: ReturnType<typeof foldPlan>) => {
  const hidden = new Set(plan.hubOf.keys());
  const covered = new Set(plan.covered);
  const nodes = source.nodes.map((node) => node.id).filter((id) => !hidden.has(id));
  const sourceLinks = source.links.filter(
    (l) => l.source !== l.target && !hidden.has(l.source) && !hidden.has(l.target) && !covered.has(l.key)
  );
  const counted = sourceLinks.length + plan.links.reduce((sum, l) => sum + l.count, 0);
  return { nodes, sourceLinks, counted };
};

describe("foldPlan: one layer on a fixture with known Groups", () => {
  const plan = foldPlan(SOURCE, HIERARCHY, { layer: 1 });

  it("folds each rung-1 Group into its best-linked member and shows those and the loose nodes", () => {
    // a2 has 5 links in A, b1 has 6 in B, c2 has 3 in C.
    expect([...plan.hubs.keys()].sort()).toEqual(["a2", "b1", "c2"]);
    expect(plan.hubs.get("a2")).toMatchObject({ groupId: GA, rung: 1, members: A });
    expect(plan.hubs.get("b1")).toMatchObject({ groupId: GB, members: B });
    expect(plan.hubs.get("c2")).toMatchObject({ groupId: GC, members: C });
    expect(drawn(SOURCE, plan).nodes).toEqual(["a2", "b1", "c2", "x1", "x2"]);
    expect(plan.hubOf.get("a1")).toBe("a2");
    expect(plan.hubOf.has("a2")).toBe(false);
  });

  it("draws one link per pair of shown nodes, counting the source links that join them", () => {
    expect(plan.links.map((l) => [l.id, l.count])).toEqual([
      ["foldlink:a2|b1", 4],
      ["foldlink:a2|c2", 1],
      ["foldlink:a2|x1", 1],
      ["foldlink:b1|c2", 1],
      ["foldlink:c2|x2", 1],
    ]);
  });

  it("counts a reciprocal pair once, with a count per direction", () => {
    // a2 to b1: e12, e19 and a3 to b1 (e13) go a2 to b1, e18 goes back.
    const ab = plan.links.find((l) => l.id === "foldlink:a2|b1")!;
    expect(ab).toMatchObject({ source: "a2", target: "b1", forward: 3, reverse: 1, bidirectional: true, weight: 4 });
    expect(ab.types).toEqual({ calls: 2, imports: 2 });
    expect([...ab.edgeKeys].sort()).toEqual(["e12", "e13", "e18", "e19"]);
    // The links that already joined the two hubs are hidden so the pair draws once.
    expect([...plan.covered].sort()).toEqual(["e12", "e18", "e19"]);
  });

  it("orients a link along its larger direction", () => {
    const flipped = foldPlan(
      { nodes: SOURCE.nodes, links: [...LINKS.filter((l) => !["e12", "e19"].includes(l.key)), link("n1", "b1", "a2"), link("n2", "b1", "a2")] },
      HIERARCHY,
      { layer: 1 }
    );
    const ab = flipped.links.find((l) => l.id === "foldlink:a2|b1")!;
    expect(ab).toMatchObject({ source: "b1", target: "a2", forward: 3, reverse: 1, bidirectional: true });
  });

  it("accounts for every source link: counted on a fold link or a source link, or inside a Group", () => {
    expect(drawn(SOURCE, plan).counted + plan.inside).toBe(LINKS.length);
    expect(plan.inside).toBe(12);
  });

  it("leaves a lone direct link as the source link", () => {
    const source: FoldSource = { nodes: [...SOURCE.nodes, { id: "x3" }], links: [...LINKS, link("lone", "x3", "a2")] };
    const withLone = foldPlan(source, HIERARCHY, { layer: 1 });
    expect(withLone.links.some((l) => l.edgeKeys.includes("lone"))).toBe(false);
    expect(withLone.covered).not.toContain("lone");
    expect(drawn(source, withLone).sourceLinks.map((l) => l.key)).toContain("lone");
  });

  it("leaves the links between loose nodes alone, parallel ones included", () => {
    const source: FoldSource = {
      nodes: [...SOURCE.nodes, { id: "y1" }, { id: "y2" }],
      links: [...LINKS, link("p1", "y1", "y2"), link("p2", "y1", "y2")],
    };
    const result = foldPlan(source, HIERARCHY, { layer: 1 });
    expect(result.links.every((l) => !l.edgeKeys.includes("p1"))).toBe(true);
    expect(result.covered).not.toContain("p1");
  });
});

describe("foldPlan: the next layers", () => {
  it("folds the finer Groups into the coarser, whose hub is the hub of the finer Group that holds it", () => {
    const plan = foldPlan(SOURCE, HIERARCHY, { layer: 2 });
    expect([...plan.hubs.keys()].sort()).toEqual(["b1", "c2"]);
    // b1 was already the hub of B: a Group's hub stays where it is when it opens.
    expect(plan.hubs.get("b1")).toMatchObject({ groupId: GAB, rung: 2, members: [...A, ...B] });
    expect(drawn(SOURCE, plan).nodes).toEqual(["b1", "c2", "x1", "x2"]);
    expect(plan.links.map((l) => [l.id, l.count])).toEqual([
      ["foldlink:b1|c2", 2],
      ["foldlink:b1|x1", 1],
      ["foldlink:c2|x2", 1],
    ]);
  });

  it("never compounds an earlier count: both layers add up to the source links", () => {
    for (const layer of [1, 2]) {
      const plan = foldPlan(SOURCE, HIERARCHY, { layer });
      expect(drawn(SOURCE, plan).counted + plan.inside).toBe(LINKS.length);
    }
    expect(foldPlan(SOURCE, HIERARCHY, { layer: 2 }).inside).toBe(16);
  });

  it("folds to the top for a layer above it", () => {
    expect(foldPlan(SOURCE, HIERARCHY, { layer: 9 })).toEqual(foldPlan(SOURCE, HIERARCHY, { layer: 2 }));
  });

  it("folds nothing at layer 0 without a shut Group, and with no fold", () => {
    expect(foldPlan(SOURCE, HIERARCHY, { layer: 0 })).toBe(EMPTY_FOLD_PLAN);
    expect(foldPlan(SOURCE, HIERARCHY, undefined)).toBe(EMPTY_FOLD_PLAN);
    expect(foldPlan(SOURCE, HIERARCHY, { layer: 1, open: [GA, GB, GC] })).toBe(EMPTY_FOLD_PLAN);
  });
});

describe("foldPlan: opening and shutting a single Group", () => {
  it("shuts one Group at layer 0", () => {
    const plan = foldPlan(SOURCE, HIERARCHY, { layer: 0, shut: [GB] });
    expect([...plan.hubs.keys()]).toEqual(["b1"]);
    expect(drawn(SOURCE, plan).nodes).toEqual(["a1", "a2", "a3", "a4", "a5", "b1", "c1", "c2", "c3", "x1", "x2"]);
    expect(drawn(SOURCE, plan).counted + plan.inside).toBe(LINKS.length);
  });

  it("opens one Group inside a folded layer", () => {
    const plan = foldPlan(SOURCE, HIERARCHY, { layer: 1, open: [GA] });
    expect([...plan.hubs.keys()].sort()).toEqual(["b1", "c2"]);
    expect(drawn(SOURCE, plan).nodes).toEqual(["a1", "a2", "a3", "a4", "a5", "b1", "c2", "x1", "x2"]);
    expect(drawn(SOURCE, plan).counted + plan.inside).toBe(LINKS.length);
  });

  it("opens a Group of the top layer into the rung below it", () => {
    // Opening A with B leaves their rung-1 Groups folded, as that rung is within the layer.
    const plan = foldPlan(SOURCE, HIERARCHY, { layer: 2, open: [GAB] });
    expect([...plan.hubs.keys()].sort()).toEqual(["a2", "b1", "c2"]);
    expect(plan.hubs.get("b1")).toMatchObject({ groupId: GB });
  });

  it("lets a shut Group inside an open one fold, and an open Group inside a shut one stay folded", () => {
    expect([...foldPlan(SOURCE, HIERARCHY, { layer: 2, open: [GAB], shut: [GA] }).hubs.keys()].sort()).toEqual(["a2", "b1", "c2"]);
    const outer = foldPlan(SOURCE, HIERARCHY, { layer: 0, shut: [GAB], open: [GA] });
    expect([...outer.hubs.keys()]).toEqual(["b1"]);
    expect(outer.hubs.get("b1")!.members).toEqual([...A, ...B]);
  });

  it("ignores a Group id it does not know", () => {
    expect(foldPlan(SOURCE, HIERARCHY, { layer: 1, open: ["nope"], shut: ["nada"] })).toEqual(foldPlan(SOURCE, HIERARCHY, { layer: 1 }));
  });
});

describe("foldPlan: nodes other Queries hide", () => {
  it("hands a hidden hub over to the next best-linked member and drops the links of hidden nodes", () => {
    const plan = foldPlan(SOURCE, HIERARCHY, { layer: 1 }, { nodes: new Set(["a2", "x1"]) });
    // a1 and a3 tie on 4 links; the smaller label wins.
    expect(plan.hubs.has("a2")).toBe(false);
    expect(plan.hubs.get("a1")).toMatchObject({ groupId: GA, members: ["a1", "a3", "a4", "a5"] });
    expect(plan.hubOf.has("a2")).toBe(false);
    expect(plan.links.some((l) => l.id.includes("x1") || l.id.includes("a2"))).toBe(false);
    // The counts follow the members left shown.
    const excluded = new Set(["a2", "x1"]);
    const live = SOURCE.links.filter((l) => !excluded.has(l.source) && !excluded.has(l.target));
    expect(drawn({ nodes: SOURCE.nodes.filter((n) => !excluded.has(n.id)), links: live }, plan).counted + plan.inside).toBe(live.length);
  });

  it("hands over past more than one hidden member", () => {
    // a1 and a2 hidden together: a3 (4 links) is the next best-linked.
    const plan = foldPlan(SOURCE, HIERARCHY, { layer: 1 }, { nodes: new Set(["a1", "a2"]) });
    expect(plan.hubs.get("a3")).toMatchObject({ groupId: GA, members: ["a3", "a4", "a5"] });
  });

  it("does not count a source link another Query hides, and makes no link from links all hidden", () => {
    const hidden = new Set(["e12", "e13", "e18", "e19"]);
    const plan = foldPlan(SOURCE, HIERARCHY, { layer: 1 }, { links: hidden });
    expect(plan.links.some((l) => l.id === "foldlink:a2|b1")).toBe(false);
    expect(plan.covered).toEqual([]);
    expect(plan.links.map((l) => l.id)).toEqual(["foldlink:a2|c2", "foldlink:a2|x1", "foldlink:b1|c2", "foldlink:c2|x2"]);
    // Everything not hidden is still counted once.
    const counted = plan.links.reduce((sum, l) => sum + l.count, 0);
    expect(counted + plan.inside).toBe(LINKS.length - hidden.size);
  });

  it("is the same scene whatever the order Queries hide in: a plan reads only the sets", () => {
    const a = foldPlan(SOURCE, HIERARCHY, { layer: 1 }, { nodes: new Set(["a3"]) });
    const b = foldPlan({ ...SOURCE }, HIERARCHY, { layer: 1 }, { nodes: new Set(["a3"]) });
    expect(b).toEqual(a);
    expect(a.hubs.get("a2")!.members).toEqual(["a1", "a2", "a4", "a5"]);
  });

  it("does not fold a Group other Queries leave a single node", () => {
    const plan = foldPlan(SOURCE, HIERARCHY, { layer: 1 }, { nodes: new Set(["c1", "c3"]) });
    expect(plan.hubs.has("c2")).toBe(false);
  });
});

describe("foldPlan: memo and purity", () => {
  it("answers the same plan for the same inputs, and a new one when the fold changes", () => {
    const first = foldPlan(SOURCE, HIERARCHY, { layer: 1 });
    expect(foldPlan(SOURCE, HIERARCHY, { layer: 1 })).toBe(first);
    expect(foldPlan(SOURCE, HIERARCHY, { layer: 2 })).not.toBe(first);
  });

  it("does not change its input", () => {
    const before = JSON.stringify(SOURCE);
    foldPlan(SOURCE, HIERARCHY, { layer: 1, shut: [GB] });
    expect(JSON.stringify(SOURCE)).toBe(before);
  });
});

describe("foldPlan: the name a hub's label reads", () => {
  const sourceWithLabels: FoldSource = {
    nodes: NODES.map((id) => ({ id, label: `${id}.ts` })),
    links: LINKS,
  };

  it("is the Group's own name when the Scene draws one", () => {
    const named = louvainFoldHierarchy(
      { nodes: NODES, levels: [RUNG1, RUNG2] },
      new Map([[GAB, "The A and B module"]])
    );
    const plan = foldPlan(sourceWithLabels, named, { layer: 2 });
    expect(plan.hubs.get("b1")).toMatchObject({ groupId: GAB, label: "The A and B module" });
  });

  it("is 'Around' the hub for a rung the Scene does not draw, as the legend names its Groups", () => {
    const plan = foldPlan(sourceWithLabels, HIERARCHY, { layer: 1 });
    expect(plan.hubs.get("a2")!.label).toBe("Around a2.ts");
    expect(plan.hubs.get("b1")!.label).toBe("Around b1.ts");
  });

  it("falls back to the hub's id when the node has no label", () => {
    const plan = foldPlan(SOURCE, HIERARCHY, { layer: 1 });
    expect(plan.hubs.get("a2")!.label).toBe("Around a2");
  });
});
