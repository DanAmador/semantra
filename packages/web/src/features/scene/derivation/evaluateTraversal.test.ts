import { beforeEach, describe, expect, it } from "vitest";

import { cachedQueryMap, evaluateTraversal } from "./evaluateTraversal";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import {
  byEdgeId,
  byId,
  byKind,
  byQueryResult,
  edgePattern,
  neighbors,
} from "@/entities/query/model/derivedQuery";
import type { Effector, Source } from "@/entities/query/model/derivedQuery";
import { resultIdForNamedQuery } from "@/entities/query/model/namedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { semanticQueryDescriptor } from "@/entities/query/model/semanticQuery";
import type { BindingAction, Query } from "@/entities/query/model/unifiedQuery";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";


const seedBrain = () => {
  const brain = createGraphologyBrain();
  brain.mutate.addNode("p1", { id: "p1", label: "P1", type: "Person", active: true });
  brain.mutate.addNode("p2", { id: "p2", label: "P2", type: "Person", active: true });
  brain.mutate.addNode("c1", { id: "c1", label: "C1", type: "Company", active: true });
  return brain;
};

const seedBrainWithEdges = () => {
  const brain = seedBrain();
  brain.mutate.addEdge("e1", "p1", "c1", {
    id: "e1",
    source: "p1",
    target: "c1",
    type: "works_at",
    active: true,
  });
  brain.mutate.addEdge("e2", "p2", "c1", {
    id: "e2",
    source: "p2",
    target: "c1",
    type: "works_at",
    active: true,
  });
  return brain;
};

/**
 * Build a pipeline-producer NamedQuery from a Source → Effector → Action triple
 * — the 2-arg `evaluateTraversal(brain, NamedQuery[])` shape these tests drive,
 * after the legacy `DerivedQuery[]` overload was retired. Actions are the
 * materialized `BindingAction`s, so no cast is needed.
 */
const namedQuery = (spec: {
  id: string;
  source: Source;
  effectors?: Effector[];
  action: BindingAction;
  enabled?: boolean;
}): NamedQuery => ({
  id: spec.id,
  handle: spec.id.replace(/[^a-zA-Z0-9]/g, ""),
  producer: { kind: "pipeline", source: spec.source, effectors: spec.effectors ?? [] },
  action: spec.action,
  ...(spec.enabled !== undefined ? { enabled: spec.enabled } : {}),
});

const hideKind = (kind: string): NamedQuery =>
  namedQuery({ id: `kind-hide:${kind}`, source: byKind(kind), effectors: [], action: "hide" });

describe("evaluateTraversal", () => {
  beforeEach(() => {
    useSemanticQueryResultStore.getState().clear();
    queryResultRegistry.clear();
  });

  it("resolves byKind → hide into the matching node ids", () => {
    const brain = seedBrain();
    const result = evaluateTraversal(brain, [hideKind("Person")]);

    expect([...result.hiddenNodeIds].sort()).toEqual(["p1", "p2"]);
    expect(result.hiddenNodeIds.has("c1")).toBe(false);
    expect(result.nodeState.get("p1")).toEqual({ isVisible: false });
  });

  it("re-shows nodes when the hide query is removed (empty query list)", () => {
    const brain = seedBrain();
    const hidden = evaluateTraversal(brain, [hideKind("Person")]);
    expect(hidden.hiddenNodeIds.size).toBe(2);

    const shown = evaluateTraversal(brain, []);
    expect(shown.hiddenNodeIds.size).toBe(0);
    expect(shown.nodeState.size).toBe(0);
  });

  it("only materializes the hide effect; reserved effects do not hide", () => {
    const brain = seedBrain();
    const dimPeople = namedQuery({
      id: "dim:Person",
      source: byKind("Person"),
      effectors: [],
      action: "dim",
    });

    const result = evaluateTraversal(brain, [dimPeople]);
    expect(result.hiddenNodeIds.size).toBe(0);
  });

  it("the later query wins when two appearances hit one node (dim then hide → hidden)", () => {
    const brain = seedBrain();
    const dim = namedQuery({
      id: "dim:p1",
      source: byId(["p1"]),
      effectors: [],
      action: "dim",
    });
    const hide = namedQuery({
      id: "hide:p1",
      source: byId(["p1"]),
      effectors: [],
      action: "hide",
    });

    const result = evaluateTraversal(brain, [dim, hide]);
    expect(result.hiddenNodeIds.has("p1")).toBe(true);
  });

  it("skips disabled queries (enabled === false) so toggling off restores state", () => {
    const brain = seedBrain();
    const disabled = { ...hideKind("Person"), enabled: false };

    const result = evaluateTraversal(brain, [disabled]);
    expect(result.hiddenNodeIds.size).toBe(0);

    // Re-enabling (enabled omitted/true) hides again.
    const enabled = evaluateTraversal(brain, [{ ...disabled, enabled: true }]);
    expect([...enabled.hiddenNodeIds].sort()).toEqual(["p1", "p2"]);
  });

  it("a later query overrides an earlier one on shared nodes (hide then dim → dimmed)", () => {
    const brain = seedBrain();
    const hide = hideKind("Person");
    const laterDim = namedQuery({
      id: "dim:p1",
      source: byId(["p1"]),
      effectors: [],
      action: "dim",
    });

    const result = evaluateTraversal(brain, [hide, laterDim]);
    // p1 is re-claimed by the later dim, so it is not hidden; p2 still is.
    expect(result.hiddenNodeIds.has("p1")).toBe(false);
    expect(result.hiddenNodeIds.has("p2")).toBe(true);
  });

  it("resolves semantic query result selectors into dimmed nodes", () => {
    const brain = seedBrain();
    const descriptor = semanticQueryDescriptor("semantic:test", {
      queryText: "person",
      threshold01: 0.5,
      limit: 100,
      scope: "attached-scene",
    });
    const semanticStore = useSemanticQueryResultStore.getState();
    semanticStore.upsertDescriptor(descriptor, true);
    semanticStore.setRows(
      descriptor.id,
      [
        {
          queryId: descriptor.id,
          sourceId: "project-a",
          nodeId: "p1",
          score: 0.75,
          rank: 1,
          inScene: true,
          passesThreshold: true,
        },
        {
          queryId: descriptor.id,
          sourceId: "project-a",
          nodeId: "p2",
          score: 0.25,
          rank: 2,
          inScene: true,
          passesThreshold: false,
        },
      ],
      []
    );

    const query = namedQuery({
      id: "dim:semantic",
      source: byQueryResult(descriptor.id, 0.5),
      effectors: [],
      action: "dim",
    });

    const result = evaluateTraversal(brain, [query]);
    expect([...result.dimmedNodeIds]).toEqual(["p1"]);
    expect(result.nodeState.get("p1")).toMatchObject({ isDimmed: true });
  });

  // SU2: a sink producer (what the `semantic` verb authors) is first-class in
  // derivation — its scored registry node-set drives any appearance action, not
  // just attract.
  it("SU2: a sink query with a highlight action paints its registry node-set", () => {
    const brain = seedBrain();
    const sink: NamedQuery = {
      id: "sink:semantic:1",
      handle: "sinksemantic",
      producer: {
        kind: "sink",
        text: "person",
        threshold01: 0.5,
        limit: 50,
        scope: "attached-scene",
      },
      action: "highlight",
    };
    // The SU1 scored record sits at the sink's canonical result id.
    queryResultRegistry.register({
      kind: "generator",
      resultId: resultIdForNamedQuery(sink),
      sourceId: "",
      nodeIds: new Set(["p1", "p2"]),
      scoreByNodeId: new Map([
        ["p1", 0.9],
        ["p2", 0.6],
      ]),
    });

    const result = evaluateTraversal(brain, [sink]);
    expect([...result.highlightedNodeIds].sort()).toEqual(["p1", "p2"]);
    expect(result.nodeState.get("p1")).toMatchObject({ isHighlighted: true });
    // Sinks are node-only: no edges contributed.
    expect(result.highlightedEdgeKeys.size).toBe(0);
  });

  // SU8: a compound producer resolves through the same seam as generators — its
  // registered union record (node-only) drives any appearance action.
  it("SU8: a compound query with a highlight action paints its registered union", () => {
    const brain = seedBrain();
    const compound: NamedQuery = {
      id: "compound:1",
      handle: "compound1",
      producer: { kind: "compound", op: "union", children: [] },
      action: "highlight",
    };
    // recomputeCompoundCount registers the union under the parent's result id.
    queryResultRegistry.register({
      kind: "pipeline",
      resultId: resultIdForNamedQuery(compound),
      nodeIds: new Set(["p1", "p2"]),
    });

    const result = evaluateTraversal(brain, [compound]);
    expect([...result.highlightedNodeIds].sort()).toEqual(["p1", "p2"]);
    expect(result.nodeState.get("p1")).toMatchObject({ isHighlighted: true });
    // Compounds are node-only: no edges contributed.
    expect(result.highlightedEdgeKeys.size).toBe(0);
  });

  it("resolves label effect → labeledNodeIds + isLabeled node state", () => {
    const brain = seedBrain();
    const select = namedQuery({
      id: "selection:nodes",
      source: byId(["p1", "p2"]),
      effectors: [],
      action: "label",
    });

    const result = evaluateTraversal(brain, [select]);
    expect([...result.labeledNodeIds].sort()).toEqual(["p1", "p2"]);
    expect(result.nodeState.get("p1")).toMatchObject({ isLabeled: true });
    expect(result.labeledEdgeKeys.size).toBe(0);
  });

  it("folds a neighbors effector over the source before applying the action", () => {
    // Edges: p1→c1, p2→c1. Highlighting Company + 1 neighbor should pull in
    // the people connected to c1 alongside the company itself.
    const brain = seedBrainWithEdges();
    const query = namedQuery({
      id: "highlight:company+neighbors",
      source: byKind("Company"),
      effectors: [neighbors(1, "both")],
      action: "highlight",
    });

    const result = evaluateTraversal(brain, [query]);
    expect([...result.highlightedNodeIds].sort()).toEqual(["c1", "p1", "p2"]);
    expect(result.nodeState.get("p1")).toMatchObject({ isHighlighted: true });
    expect(result.nodeState.get("c1")).toMatchObject({ isHighlighted: true });
  });

  it("resolves byEdgeId → label into labeledEdgeKeys + isLabeled edge state", () => {
    const brain = seedBrainWithEdges();
    const select = namedQuery({
      id: "selection:edges",
      source: byEdgeId(["e1"]),
      effectors: [],
      action: "label",
    });

    const result = evaluateTraversal(brain, [select]);
    expect([...result.labeledEdgeKeys]).toEqual(["e1"]);
    expect(result.edgeState.get("e1")).toEqual({ isLabeled: true });
    expect(result.labeledNodeIds.size).toBe(0);
  });

  it("drops byEdgeId keys absent from the graph", () => {
    const brain = seedBrainWithEdges();
    const select = namedQuery({
      id: "selection:edges",
      source: byEdgeId(["e1", "missing"]),
      effectors: [],
      action: "label",
    });

    const result = evaluateTraversal(brain, [select]);
    expect([...result.labeledEdgeKeys]).toEqual(["e1"]);
  });

  it("select coexists with hide on the same node (independent flags)", () => {
    const brain = seedBrain();
    const hide = hideKind("Person");
    const select = namedQuery({
      id: "selection:nodes",
      source: byId(["p1"]),
      effectors: [],
      action: "label",
    });

    const result = evaluateTraversal(brain, [hide, select]);
    // p1 is both hidden (filter) and selected — selection does not un-hide it.
    expect(result.hiddenNodeIds.has("p1")).toBe(true);
    expect(result.labeledNodeIds.has("p1")).toBe(true);
    expect(result.nodeState.get("p1")).toMatchObject({
      isVisible: false,
      isLabeled: true,
    });
  });

  it("a select yields nodes plus the edges its source resolves (no target knob)", () => {
    const brain = seedBrainWithEdges();
    const select = namedQuery({
      id: "selection:both",
      // A query is always a node set; edges come along when the source yields
      // them (here a source-level `or` that resolves to both at once).
      source: { kind: "or", sources: [byId(["p1"]), byEdgeId(["e1"])] },
      effectors: [],
      action: "label",
    });

    const result = evaluateTraversal(brain, [select]);
    expect([...result.labeledNodeIds]).toEqual(["p1"]);
    expect([...result.labeledEdgeKeys]).toEqual(["e1"]);
  });

  it("select over an edgePattern paints the matched edges and subject nodes", () => {
    // Edges: p1→c1, p2→c1 (type works_at). An outgoing typed pattern selects
    // the subject (Person) nodes AND carries the matched edges — proving
    // `select` paints edges with no paint-layer change (REQ-006).
    const brain = seedBrainWithEdges();
    const select = namedQuery({
      id: "selection:edgePattern",
      source: edgePattern(byKind("Person"), "out", "works_at", byKind("Company")),
      effectors: [],
      action: "label",
    });

    const result = evaluateTraversal(brain, [select]);
    expect([...result.labeledEdgeKeys].sort()).toEqual(["e1", "e2"]);
    expect(result.edgeState.get("e1")).toEqual({ isLabeled: true });
    expect(result.edgeState.get("e2")).toEqual({ isLabeled: true });
    expect([...result.labeledNodeIds].sort()).toEqual(["p1", "p2"]);
    expect(result.nodeState.get("p1")).toMatchObject({ isLabeled: true });
  });

  it("the last query wins on appearance conflict (list order, not priority)", () => {
    const brain = seedBrain();
    const hide = namedQuery({
      id: "hide:p1",
      source: byId(["p1"]),
      effectors: [],
      action: "hide",
    });
    const highlight = namedQuery({
      id: "highlight:p1",
      source: byId(["p1"]),
      effectors: [],
      action: "highlight",
    });

    // hide first, highlight last → highlight wins.
    expect(
      evaluateTraversal(brain, [hide, highlight]).highlightedNodeIds.has("p1")
    ).toBe(true);
    // reversed order → hide wins.
    expect(
      evaluateTraversal(brain, [highlight, hide]).hiddenNodeIds.has("p1")
    ).toBe(true);
  });

  it("select coexists with dim/highlight without entering effect precedence", () => {
    const brain = seedBrain();
    const dim = namedQuery({
      id: "dim:p1",
      source: byId(["p1"]),
      effectors: [],
      action: "dim",
    });
    const select = namedQuery({
      id: "selection:nodes",
      source: byId(["p1"]),
      effectors: [],
      action: "label",
    });

    const result = evaluateTraversal(brain, [dim, select]);
    expect(result.dimmedNodeIds.has("p1")).toBe(true);
    expect(result.labeledNodeIds.has("p1")).toBe(true);
    expect(result.nodeState.get("p1")).toMatchObject({
      isDimmed: true,
      isLabeled: true,
    });
  });

  it("supports the new ActionBinding and Query signature", () => {
    const brain = seedBrain();
    const query = {
      id: "q-person",
      handle: "people",
      producer: {
        kind: "pipeline" as const,
        source: byKind("Person"),
        effectors: [],
      },
    };
    const binding = {
      queryId: "q-person",
      action: "hide" as const,
      enabled: true,
      origin: "user" as const,
    };

    const result = evaluateTraversal(brain, [binding], [query]);
    expect([...result.hiddenNodeIds].sort()).toEqual(["p1", "p2"]);
  });

  it("resolves hover action into hoveredNodeIds + isHovered node and edge states", () => {
    const brain = seedBrainWithEdges();
    const hoverQuery = {
      id: "hover:p1",
      handle: "hover",
      producer: {
        kind: "pipeline" as const,
        source: {
          kind: "edgePattern" as const,
          from: byId(["p1"]),
          direction: "both" as const,
        },
        effectors: [],
      },
    };
    const hoverBinding = {
      queryId: "hover:p1",
      action: "hover" as const,
      enabled: true,
      origin: "system" as const,
      transient: true,
    };

    const result = evaluateTraversal(brain, [hoverBinding], [hoverQuery]);
    expect([...result.hoveredNodeIds].sort()).toEqual(["p1"]);
    expect([...result.hoveredEdgeKeys].sort()).toEqual(["e1"]);
    expect(result.nodeState.get("p1")).toMatchObject({ isHovered: true });
    expect(result.edgeState.get("e1")).toEqual({ isHovered: true });
  });

  it("resolves preview action into previewedNodeIds + isPreviewed node state", () => {
    const brain = seedBrain();
    const previewQuery = {
      id: "preview:p1",
      handle: "preview",
      producer: {
        kind: "pipeline" as const,
        source: byId(["p1"]),
        effectors: [],
      },
    };
    const previewBinding = {
      queryId: "preview:p1",
      action: "preview" as const,
      enabled: true,
      origin: "system" as const,
      transient: true,
    };

    const result = evaluateTraversal(brain, [previewBinding], [previewQuery]);
    expect([...result.previewedNodeIds].sort()).toEqual(["p1"]);
    expect(result.nodeState.get("p1")).toMatchObject({ isPreviewed: true });
  });

  it("resolves preview action into previewedEdgeKeys + isPreviewed edge state", () => {
    const brain = seedBrainWithEdges();
    const previewQuery = {
      id: "preview:e1",
      handle: "preview",
      producer: {
        kind: "pipeline" as const,
        source: byEdgeId(["e1"]),
        effectors: [],
      },
    };
    const previewBinding = {
      queryId: "preview:e1",
      action: "preview" as const,
      enabled: true,
      origin: "system" as const,
      transient: true,
    };

    const result = evaluateTraversal(brain, [previewBinding], [previewQuery]);
    expect([...result.previewedEdgeKeys]).toEqual(["e1"]);
    expect(result.edgeState.get("e1")).toMatchObject({ isPreviewed: true });
  });

  it("resolves a hide action binding with target: 'edges' to hide targeted edges but keep incident nodes visible", () => {
    const brain = seedBrainWithEdges();
    const edgeQuery = {
      id: "edge-hide:works_at",
      handle: "edgehideworksat",
      producer: {
        kind: "pipeline" as const,
        source: byEdgeId(["e1"]),
        effectors: [],
      },
    };
    const edgeBinding = {
      queryId: "edge-hide:works_at",
      action: "hide" as const,
      target: "edges" as const,
      enabled: true,
      origin: "system" as const,
    };

    const result = evaluateTraversal(brain, [edgeBinding], [edgeQuery]);

    expect([...result.hiddenEdgeKeys]).toEqual(["e1"]);
    expect(result.edgeState.get("e1")).toEqual({ isVisible: false });
    expect(result.hiddenNodeIds.size).toBe(0);
    expect(result.nodeState.get("p1")).toBeUndefined();
    expect(result.nodeState.get("c1")).toBeUndefined();
  });
});

describe("cachedQueryMap (queryMap identity reuse)", () => {
  it("builds once per array identity and reuses the map across calls", () => {
    const arr: NamedQuery[] = [
      namedQuery({ id: "q1", source: byId(["p1"]), action: "hide" }),
    ];
    let builds = 0;
    const build = (): Map<string, Query> => {
      builds++;
      return new Map(arr.map((q) => [q.id, q]));
    };

    const first = cachedQueryMap(arr, build);
    const second = cachedQueryMap(arr, build);

    expect(second).toBe(first); // same array ref → same cached map instance
    expect(builds).toBe(1); // built only on the first call
  });

  it("rebuilds for a different array identity", () => {
    const build = (): Map<string, Query> => new Map();
    const a = cachedQueryMap([], build);
    const b = cachedQueryMap([], build); // distinct [] reference

    expect(b).not.toBe(a);
  });
});
