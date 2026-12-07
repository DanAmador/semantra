import { describe, expect, it, vi } from "vitest";

import {
  edgeLabelMidpoint,
  hoverEdgeLabelKey,
  PATH_LINK_LABEL_CAP,
  pathLinkLabels,
  pathQueryRoutes,
  sameLabels,
  type PathLinkLabel,
} from "./pathLinkLabels";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { pathThrough, type Effector } from "@/entities/query/model/derivedQuery";

type Brain = ReturnType<typeof createGraphologyBrain>;

const link = (brain: Brain, key: string, source: string, target: string, type: string, extra = {}) =>
  brain.mutate.addEdge(key, source, target, { id: key, source, target, type, active: true, ...extra });

/** n0 - n1 - ... - n<count>, edge e<i> joining n<i> and n<i+1>, plus an unrelated node x off n0. */
const chain = (count: number): Brain => {
  const brain = createGraphologyBrain();
  for (let i = 0; i <= count; i += 1) {
    brain.mutate.addNode(`n${i}`, { id: `n${i}`, label: `N${i}`, type: "Thing", active: true });
  }
  for (let i = 0; i < count; i += 1) link(brain, `e${i}`, `n${i}`, `n${i + 1}`, `rel${i}`);
  brain.mutate.addNode("x", { id: "x", label: "X", type: "Thing", active: true });
  link(brain, "off", "n0", "x", "elsewhere");
  return brain;
};

const ids = (count: number) => Array.from({ length: count + 1 }, (_, i) => `n${i}`);
const keys = (labels: PathLinkLabel[]) => labels.map((l) => l.key);

describe("pathLinkLabels, from a bare node set (a fetched path; its order is not trusted)", () => {
  it("names every link between the path nodes, in whatever order the set holds them", () => {
    const labels = pathLinkLabels(chain(3), [{ nodes: ["n2", "n0", "n3", "n1"] }]);
    expect(labels.map((l) => [l.key, l.label]).sort()).toEqual([
      ["e0", "rel0"],
      ["e1", "rel1"],
      ["e2", "rel2"],
    ]);
    expect(labels.find((l) => l.key === "e0")).toMatchObject({ sourceId: "n0", targetId: "n1" });
  });

  it("gives parallel links between one pair of nodes one label, joining the relation names", () => {
    const brain = chain(1);
    link(brain, "e0b", "n1", "n0", "friend of");
    link(brain, "e0c", "n0", "n1", "rival of");
    link(brain, "e0d", "n0", "n1", "ally of");
    const labels = pathLinkLabels(brain, [{ nodes: ["n0", "n1"] }]);
    expect(labels).toHaveLength(1);
    expect(labels[0]!.label).toBe("rel0 \u00b7 friend of +2");
  });

  it("joins two relation names with no remainder", () => {
    const brain = chain(1);
    link(brain, "e0b", "n0", "n1", "friend of");
    expect(pathLinkLabels(brain, [{ nodes: ["n0", "n1"] }])[0]!.label).toBe("rel0 \u00b7 friend of");
  });

  it("repeats nothing when parallel links share a relation name", () => {
    const brain = chain(1);
    link(brain, "e0b", "n0", "n1", "rel0");
    expect(pathLinkLabels(brain, [{ nodes: ["n0", "n1"] }])[0]!.label).toBe("rel0");
  });

  it("leaves out a stale isPath link whose other end is off the path", () => {
    const brain = chain(2);
    brain.graph.getEdgeAttributes("off")!.isPath = true;
    expect(keys(pathLinkLabels(brain, [{ nodes: ids(2) }])).sort()).toEqual(["e0", "e1"]);
  });

  it("has no labels with no path or a single node", () => {
    expect(pathLinkLabels(chain(3), [])).toEqual([]);
    expect(pathLinkLabels(chain(3), [{ nodes: [] }])).toEqual([]);
    expect(pathLinkLabels(chain(3), [{ nodes: ["n0"] }])).toEqual([]);
  });

  it("ignores path nodes that are not in the graph", () => {
    expect(keys(pathLinkLabels(chain(1), [{ nodes: ["ghost", "n0", "n1"] }]))).toEqual(["e0"]);
  });
});

describe("pathLinkLabels, from a route's own edges", () => {
  it("names exactly those links, in route order, whatever isPath says", () => {
    const brain = chain(3);
    link(brain, "chord", "n0", "n2", "shortcut");
    brain.graph.getEdgeAttributes("off")!.isPath = true;
    const labels = pathLinkLabels(brain, [{ nodes: ids(3), edges: ["e1", "e0", "gone"] }]);
    expect(keys(labels)).toEqual(["e1", "e0"]);
  });
});

describe("pathLinkLabels, cap and cost", () => {
  it("caps the labels", () => {
    const many = PATH_LINK_LABEL_CAP + 12;
    expect(pathLinkLabels(chain(many), [{ nodes: ids(many) }])).toHaveLength(PATH_LINK_LABEL_CAP);
  });

  it("takes a route's own links in route order, not alphabetical key order", () => {
    const many = PATH_LINK_LABEL_CAP + 12;
    const edges = Array.from({ length: many }, (_, i) => `e${i}`);
    const expected = Array.from({ length: PATH_LINK_LABEL_CAP }, (_, i) => `e${i}`);
    expect(keys(pathLinkLabels(chain(many), [{ nodes: ids(many), edges }]))).toEqual(expected);
  });

  const hub = (leaves: number): Brain => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("hub", { id: "hub", label: "Hub", type: "Thing", active: true });
    for (let i = 0; i < leaves; i += 1) {
      brain.mutate.addNode(`leaf${i}`, { id: `leaf${i}`, label: "L", type: "Thing", active: true });
      link(brain, `h${i}`, "hub", `leaf${i}`, "has");
    }
    return brain;
  };

  it("does not walk a hub's thousands of links to name one link of the path", () => {
    const brain = hub(3000);
    const spy = vi.spyOn(brain.graph, "extremities");
    expect(keys(pathLinkLabels(brain, [{ nodes: ["hub", "leaf7"] }]))).toEqual(["h7"]);
    expect(spy.mock.calls.length).toBeLessThan(20);
  });

  it("stops walking once the cap is reached", () => {
    const brain = hub(500);
    const spy = vi.spyOn(brain.graph, "extremities");
    const nodes = ["hub", ...Array.from({ length: 100 }, (_, i) => `leaf${i}`)];
    expect(pathLinkLabels(brain, [{ nodes }])).toHaveLength(PATH_LINK_LABEL_CAP);
    expect(spy.mock.calls.length).toBeLessThanOrEqual(4 * PATH_LINK_LABEL_CAP);
  });
});

describe("pathQueryRoutes", () => {
  const producer = (stops: string[][], effectors: Effector[] = []) => ({ source: pathThrough(stops), effectors });

  it("is the route a path Query draws: its nodes and its edges, in order", () => {
    const [route] = pathQueryRoutes(chain(3), [producer([["n0"], ["n2"]])]);
    expect([...route!.nodes]).toEqual(["n0", "n1", "n2"]);
    expect([...route!.edges!]).toEqual(["e0", "e1"]);
  });

  it("shares the derivation's per-topology cache", () => {
    const brain = chain(3);
    const first = pathQueryRoutes(brain, [producer([["n0"], ["n3"]])])[0]!;
    const again = pathQueryRoutes(brain, [producer([["n0"], ["n3"]])])[0]!;
    expect(again.nodes).toBe(first.nodes);
  });

  it("applies the Query's effectors", () => {
    const widened: Effector[] = [{ kind: "neighbors", depth: 1, direction: "both" }];
    const [route] = pathQueryRoutes(chain(3), [producer([["n1"], ["n2"]], widened)]);
    expect(new Set(route!.nodes).has("n0")).toBe(true);
  });

  it("is empty with no path Query", () => {
    expect(pathQueryRoutes(chain(3), [])).toEqual([]);
  });
});

describe("sameLabels", () => {
  const base: PathLinkLabel = { key: "e", label: "r", sourceId: "a", targetId: "b", curvature: 0 };
  it("is true for the same links", () => {
    expect(sameLabels([base], [{ ...base }])).toBe(true);
  });
  it("is false when a link's endpoints, curvature or relation changed under the same key", () => {
    expect(sameLabels([base], [{ ...base, targetId: "c" }])).toBe(false);
    expect(sameLabels([base], [{ ...base, sourceId: "c" }])).toBe(false);
    expect(sameLabels([base], [{ ...base, curvature: 0.3 }])).toBe(false);
    expect(sameLabels([base], [{ ...base, label: "s" }])).toBe(false);
    expect(sameLabels([base], [])).toBe(false);
  });
});

describe("hoverEdgeLabelKey", () => {
  const path = [{ key: "e0" }, { key: "e1" }];
  it("keeps the hover label for a link off the path", () => {
    expect(hoverEdgeLabelKey("off", path)).toBe("off");
  });
  it("drops it for a link the path already names, so it shows one label", () => {
    expect(hoverEdgeLabelKey("e1", path)).toBeNull();
  });
  it("is null when nothing is hovered", () => {
    expect(hoverEdgeLabelKey(null, path)).toBeNull();
  });
});

describe("edgeLabelMidpoint", () => {
  const out = { v: [0, 0, 0], set(x: number, y: number, z: number) { this.v = [x, y, z]; } };
  const positions = new Float32Array([0, 0, 0, 0, 10, 20, 30, 0]);
  it("sits halfway along a straight link and follows the buffer", () => {
    edgeLabelMidpoint(positions, 0, 1, 0, out);
    expect(out.v).toEqual([5, 10, 15]);
    positions[4] = 20;
    edgeLabelMidpoint(positions, 0, 1, 0, out);
    expect(out.v).toEqual([10, 10, 15]);
  });
  it("bows sideways with curvature", () => {
    edgeLabelMidpoint(new Float32Array([0, 0, 0, 0, 10, 0, 0, 0]), 0, 1, 0.5, out);
    expect(out.v[0]).toBeCloseTo(5);
    expect(out.v[1]).toBeCloseTo(2.5);
  });
});
