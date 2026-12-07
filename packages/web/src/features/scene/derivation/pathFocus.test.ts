import { afterEach, describe, expect, it } from "vitest";

import { assembleQuerySet, deriveExpectedFrame } from "./determinism/frameOracle";
import { evaluateTraversal } from "./evaluateTraversal";
import { clearPipelineCache, resolveSource } from "./pipelineResolvers";
import { getTransientQueries, SYSTEM_HOVER_QUERY_ID, SYSTEM_PATH_FOCUS_QUERY_ID } from "./systemQueries";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { byEdgeId, byId, pathThrough } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useDirectedWalkStore } from "@/features/interaction/state/directedWalkStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";

type Brain = ReturnType<typeof createGraphologyBrain>;

/**
 * a - b - c - x - y, a stray link a-c between two route nodes, and a lone node z. The path through
 * a, b and c routes a-b then b-c, so a-c joins two route nodes without being on the route.
 */
const scene = (): Brain => {
  const brain = createGraphologyBrain();
  for (const id of ["a", "b", "c", "x", "y", "z"]) brain.mutate.addNode(id, { id, label: id, type: "Part", active: true });
  for (const [s, t] of [["a", "b"], ["b", "c"], ["c", "x"], ["x", "y"], ["a", "c"]] as const) {
    brain.mutate.addEdge(`${s}-${t}`, s, t, { id: `${s}-${t}`, source: s, target: t, type: "contact", active: true });
  }
  return brain;
};

const pathQuery = (id: string, stops: string[][], overrides: Partial<NamedQuery> = {}): NamedQuery =>
  ({
    id,
    handle: id.replace(":", "_"),
    label: "Path",
    origin: "user",
    action: "highlight",
    target: "both",
    enabled: true,
    producer: { kind: "pipeline", source: pathThrough(stops), effectors: [] },
    ...overrides,
  }) as NamedQuery;

const frameOf = (brain: Brain) => {
  const { queries, bindings } = assembleQuerySet(brain);
  return deriveExpectedFrame(brain, queries, bindings);
};

const dimmedNodes = (brain: Brain) =>
  [...frameOf(brain).nodeAttrs].filter(([, attrs]) => attrs.isDimmed).map(([id]) => id).sort();
const dimmedEdges = (brain: Brain) =>
  [...frameOf(brain).edgeAttrs].filter(([, attrs]) => attrs.isDimmed).map(([key]) => key).sort();

afterEach(() => {
  useNamedQueryStore.getState().clear();
  useSelectionStore.getState().clear("all");
  useSelectionStore.getState().setInspectedNodeId(null);
  useHoverStore.getState().clearHovered();
  useDirectedWalkStore.setState({ walk: null });
  clearPipelineCache();
});

describe("while a path is shown, everything off its route fades (#237)", () => {
  it("dims every node and link off the route, a stray link between two route nodes included", () => {
    const brain = scene();
    useNamedQueryStore.getState().upsert(pathQuery("path:1", [["a"], ["b"], ["c"]]));

    expect(dimmedNodes(brain)).toEqual(["x", "y", "z"]);
    expect(dimmedEdges(brain)).toEqual(["a-c", "c-x", "x-y"]);
    const frame = frameOf(brain);
    expect(frame.edgeAttrs.get("a-b")).toMatchObject({ isPath: true, isDimmed: false });
    expect(frame.edgeAttrs.get("b-c")).toMatchObject({ isPath: true, isDimmed: false });
  });

  it("lifts when the path is switched off or deleted", () => {
    const brain = scene();
    useNamedQueryStore.getState().upsert(pathQuery("path:1", [["a"], ["c"]]));
    expect(dimmedNodes(brain).length).toBeGreaterThan(0);

    useNamedQueryStore.getState().setEnabled("path:1", false);
    expect(dimmedNodes(brain)).toEqual([]);
    expect(dimmedEdges(brain)).toEqual([]);
    expect(getTransientQueries(brain).some((entry) => entry.query.id === SYSTEM_PATH_FOCUS_QUERY_ID)).toBe(false);

    useNamedQueryStore.getState().setEnabled("path:1", true);
    expect(dimmedNodes(brain).length).toBeGreaterThan(0);
    useNamedQueryStore.getState().setAll([]);
    expect(dimmedNodes(brain)).toEqual([]);
  });

  it("fades everything off both routes when two paths show", () => {
    const brain = scene();
    useNamedQueryStore.getState().upsert(pathQuery("path:1", [["a"], ["b"]]));
    useNamedQueryStore.getState().upsert(pathQuery("path:2", [["x"], ["y"]]));

    expect(dimmedNodes(brain)).toEqual(["c", "z"]);
    expect(dimmedEdges(brain)).toEqual(["a-c", "b-c", "c-x"]);
  });

  it("only a path that highlights fades the rest, not one that dims or hides", () => {
    const brain = scene();
    useNamedQueryStore.getState().upsert(pathQuery("path:1", [["a"], ["c"]], { action: "dim" }));
    expect(getTransientQueries(brain).some((entry) => entry.query.id === SYSTEM_PATH_FOCUS_QUERY_ID)).toBe(false);
  });

  it("does not fade the Scene for a path with no route on the graph", () => {
    const brain = scene();
    useNamedQueryStore.getState().upsert(pathQuery("path:1", [["gone"], ["a"]]));
    expect(dimmedNodes(brain)).toEqual([]);
  });

  it("lifts a selected node off the route out of the fade, with its links", () => {
    const brain = scene();
    useNamedQueryStore.getState().upsert(pathQuery("path:1", [["a"], ["b"]]));
    useSelectionStore.getState().applyNodes(new Set(["x"]));

    const frame = frameOf(brain);
    expect(frame.nodeAttrs.get("x")).toMatchObject({ isDimmed: false, isActive: true });
    expect(frame.edgeAttrs.get("c-x")?.isDimmed).toBe(false);
    expect(frame.edgeAttrs.get("x-y")?.isDimmed).toBe(false);
    // The rest stays faded.
    expect(frame.nodeAttrs.get("z")?.isDimmed).toBe(true);
    expect(frame.edgeAttrs.get("a-c")?.isDimmed).toBe(true);
  });

  it("lifts a selected link off the route", () => {
    const brain = scene();
    useNamedQueryStore.getState().upsert(pathQuery("path:1", [["a"], ["b"]]));
    useSelectionStore.getState().applyEdges(new Set(["a-c"]));
    expect(frameOf(brain).edgeAttrs.get("a-c")?.isDimmed).toBe(false);
  });

  it("sits before hover in the cascade, so hover, selection and preview paint over it", () => {
    const brain = scene();
    useNamedQueryStore.getState().upsert(pathQuery("path:1", [["a"], ["b"]]));
    useHoverStore.getState().setHoveredNode("z");
    const ids = getTransientQueries(brain).map((entry) => entry.query.id);
    expect(ids.indexOf(SYSTEM_PATH_FOCUS_QUERY_ID)).toBeGreaterThan(-1);
    expect(ids.indexOf(SYSTEM_PATH_FOCUS_QUERY_ID)).toBeLessThan(ids.indexOf(SYSTEM_HOVER_QUERY_ID));
    expect(frameOf(brain).nodeAttrs.get("z")).toMatchObject({ isHovered: true });
  });
});

describe("a path's stops (#236 stop rings)", () => {
  it("marks the stops of a path that highlights, not the nodes between them", () => {
    const brain = scene();
    const result = evaluateTraversal(brain, [pathQuery("path:1", [["a"], ["x"]])]);
    expect([...result.pathStopNodeIds].sort()).toEqual(["a", "x"]);
  });

  it("marks no stops for a path that is off, or dims", () => {
    const brain = scene();
    expect(evaluateTraversal(brain, [pathQuery("path:1", [["a"], ["x"]], { enabled: false })]).pathStopNodeIds.size).toBe(0);
    expect(evaluateTraversal(brain, [pathQuery("path:1", [["a"], ["x"]], { action: "dim" })]).pathStopNodeIds.size).toBe(0);
  });
});

describe("`not` over a set that holds links", () => {
  it("leaves every other link too, so a complement of a route covers the links off it", () => {
    const brain = scene();
    const resolved = resolveSource(brain, { kind: "not", source: byEdgeId(["a-b", "b-c"]) });
    expect([...resolved.edges].sort()).toEqual(["a-c", "c-x", "x-y"]);
  });

  it("stays nodes only over a set of nodes only", () => {
    const brain = scene();
    const resolved = resolveSource(brain, { kind: "not", source: byId(["a"]) });
    expect(resolved.edges.size).toBe(0);
    expect([...resolved.nodes].sort()).toEqual(["b", "c", "x", "y", "z"]);
  });
});

describe("a selected node fades the rest like a path does (quiet-scene 138)", () => {
  it("rings the node, keeps its neighbours and their links at full strength, fades the rest", () => {
    const brain = scene();
    useSelectionStore.getState().applyNodes(new Set(["x"]));

    const frame = frameOf(brain);
    expect(frame.nodeAttrs.get("x")).toMatchObject({ isActive: true, isDimmed: false });
    for (const neighbour of ["c", "y"]) {
      expect(frame.nodeAttrs.get(neighbour)).toMatchObject({ isDimmed: false, isHighlighted: false, isActive: false });
    }
    expect(dimmedNodes(brain)).toEqual(["a", "b", "z"]);
    expect(dimmedEdges(brain)).toEqual(["a-b", "a-c", "b-c"]);
  });

  it("lifts with the selection", () => {
    const brain = scene();
    useSelectionStore.getState().applyNodes(new Set(["x"]));
    expect(dimmedNodes(brain).length).toBeGreaterThan(0);
    useSelectionStore.getState().clear("all");
    expect(dimmedNodes(brain)).toEqual([]);
    expect(dimmedEdges(brain)).toEqual([]);
  });

  it("fades nothing for a selected link alone, or a node only being dragged", () => {
    const brain = scene();
    useSelectionStore.getState().applyEdges(new Set(["a-b"]));
    expect(dimmedNodes(brain)).toEqual([]);
    useSelectionStore.getState().clear("all");
    useSelectionStore.getState().setDragNodes(new Set(["x"]));
    expect(dimmedNodes(brain)).toEqual([]);
  });
});

/** A walk standing at `anchor`, as the arrow keys leave it (only the fields the fade reads matter). */
const walkAt = (
  anchor: string,
  heading: "forward" | "back",
  more: Partial<{ depth: number; hideRest: boolean; trail: { nodeIds: string[]; edgeKeys: string[] } }> = {},
) => {
  useSelectionStore.getState().applyNodes(new Set([anchor]));
  useDirectedWalkStore.setState({
    walk: {
      anchor,
      heading,
      choices: { ids: [], edgeKeys: [], pick: -1 },
      trail: { nodeIds: [anchor], edgeKeys: [] },
      depth: 1,
      hideRest: false,
      ...more,
    },
  });
};

const hiddenEdges = (brain: Brain) =>
  [...frameOf(brain).edgeAttrs].filter(([, attrs]) => !attrs.active).map(([key]) => key).sort();
const hiddenNodes = (brain: Brain) =>
  [...frameOf(brain).nodeAttrs].filter(([, attrs]) => !attrs.active).map(([id]) => id).sort();
const pathEdges = (brain: Brain) =>
  [...frameOf(brain).edgeAttrs].filter(([, attrs]) => attrs.isPath).map(([key]) => key).sort();
// The live sync paints `isActive` from the `select` action's links (`useDerivationSync.ts`); the frame
// oracle reads the selection store instead, so the walk's pick is read off the derivation itself.
const activeEdges = (brain: Brain) => {
  const { queries, bindings } = assembleQuerySet(brain);
  return [...evaluateTraversal(brain, bindings, queries).selectedEdgeKeys].sort();
};
const highlightedEdges = (brain: Brain) =>
  [...frameOf(brain).edgeAttrs].filter(([, attrs]) => attrs.isHighlighted).map(([key]) => key).sort();

describe("the arrow keys' walk keeps only its trail and reach out of the fade (obsidian-demo 152, 153)", () => {
  it("keeps the walk's node, its choices and their links at reach 1, fades its other links, and labels the pick", () => {
    const brain = scene();
    // Heading back from x: its one incoming link is c-x; its outgoing x-y is not a choice.
    walkAt("x", "back");
    useDirectedWalkStore.setState((state) => ({ walk: { ...state.walk!, choices: { ids: ["c"], edgeKeys: ["c-x"], pick: 0 } } }));

    expect(dimmedNodes(brain)).toEqual(["a", "b", "y", "z"]);
    expect(dimmedEdges(brain)).toEqual(["a-b", "a-c", "b-c", "x-y"]);
    const { queries, bindings } = assembleQuerySet(brain);
    expect([...evaluateTraversal(brain, bindings, queries).labeledNodeIds].sort()).toEqual(["c", "x"]);
  });

  it("reaches two steps back along incoming links at reach 2", () => {
    const brain = scene();
    walkAt("x", "back", { depth: 2 });
    // In to x: c; in to c: b and a. a-b runs into b, which is three steps back.
    expect(dimmedNodes(brain)).toEqual(["y", "z"]);
    expect(dimmedEdges(brain)).toEqual(["a-b", "x-y"]);
  });

  it("reaches along outgoing links forward, one step at reach 1 and two at reach 2", () => {
    const brain = scene();
    walkAt("a", "forward");
    expect(dimmedNodes(brain)).toEqual(["x", "y", "z"]);
    expect(dimmedEdges(brain)).toEqual(["b-c", "c-x", "x-y"]);

    walkAt("a", "forward", { depth: 2 });
    expect(dimmedNodes(brain)).toEqual(["y", "z"]);
    expect(dimmedEdges(brain)).toEqual(["x-y"]);
  });

  it("highlights the links it can reach, so each pulses its direction, one step more at each reach", () => {
    const brain = scene();
    walkAt("a", "forward");
    expect(highlightedEdges(brain)).toEqual(["a-b", "a-c"]);
    walkAt("a", "forward", { depth: 2 });
    expect(highlightedEdges(brain)).toEqual(["a-b", "a-c", "b-c", "c-x"]);
  });

  it("draws the pick's link in the selected look, apart from the rest of the reach, until the walk ends", () => {
    const brain = scene();
    walkAt("a", "forward");
    useDirectedWalkStore.setState((state) => ({ walk: { ...state.walk!, choices: { ids: ["b", "c"], edgeKeys: ["a-b", "a-c"], pick: 1 } } }));
    expect(activeEdges(brain)).toEqual(["a-c"]);
    useDirectedWalkStore.setState({ walk: null });
    expect(activeEdges(brain)).toEqual([]);
  });

  it("keeps the trail out of the fade and draws its links in the path look", () => {
    const brain = scene();
    walkAt("c", "forward", { trail: { nodeIds: ["a", "c"], edgeKeys: ["a-c"] } });
    expect(dimmedNodes(brain)).toEqual(["b", "y", "z"]);
    expect(dimmedEdges(brain)).toEqual(["a-b", "b-c", "x-y"]);
    expect(pathEdges(brain)).toEqual(["a-c"]);
  });

  it("with the rest hidden, hides the links off the trail and reach, and only fades the notes", () => {
    const brain = scene();
    walkAt("c", "forward", { trail: { nodeIds: ["a", "c"], edgeKeys: ["a-c"] }, hideRest: true });
    expect(hiddenEdges(brain)).toEqual(["a-b", "b-c", "x-y"]);
    expect(hiddenNodes(brain)).toEqual([]);
    expect(dimmedNodes(brain)).toEqual(["b", "y", "z"]);
  });

  it("clears the fade, the hide and the trail's look once the walk ends", () => {
    const brain = scene();
    walkAt("c", "forward", { trail: { nodeIds: ["a", "c"], edgeKeys: ["a-c"] }, hideRest: true, depth: 3 });
    useDirectedWalkStore.setState({ walk: null });
    expect(hiddenEdges(brain)).toEqual([]);
    expect(pathEdges(brain)).toEqual([]);
    expect(highlightedEdges(brain)).toEqual([]);
    // The selection alone: its whole neighbourhood stays out of the fade.
    expect(dimmedNodes(brain)).toEqual(["y", "z"]);
    useSelectionStore.getState().clear("all");
    expect(dimmedNodes(brain)).toEqual([]);
  });

  it("falls back to the whole neighbourhood once the walk ends", () => {
    const brain = scene();
    walkAt("x", "back");
    useDirectedWalkStore.setState({ walk: null });
    expect(dimmedNodes(brain)).toEqual(["a", "b", "z"]);
  });
});

describe("a path names its two ends (quiet-scene 138)", () => {
  const labelled = (brain: Brain, query: NamedQuery) =>
    [...evaluateTraversal(brain, [{ ...query, action: "label" }] as NamedQuery[]).labeledNodeIds].sort();

  it("labels the first and last stop, not the nodes between", () => {
    const brain = scene();
    expect(labelled(brain, pathQuery("path:1", [["a"], ["b"], ["c"], ["x"]]))).toEqual(["a", "x"]);
  });

  it("labels no node for a route that is empty on the graph", () => {
    const brain = scene();
    expect(labelled(brain, pathQuery("path:1", [["gone"], ["a"]]))).toEqual([]);
  });
});
