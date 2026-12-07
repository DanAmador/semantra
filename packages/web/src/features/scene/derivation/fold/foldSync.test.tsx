// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { foldNeighbours } from "./foldNeighbours";
import { foldPlanOf } from "./foldPlanStore";
import { NO_FOLD_TRACKING, syncFold } from "./foldSync";

import { createGraphologyBrain, type GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore, useHoverStore } from "@/entities/brain/store";
import { useOntologyQueryStore } from "@/entities/ontology/store/ontologyQueryStore";
import { liveGroupingLine, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { byEdgeId, byId } from "@/entities/query/model/derivedQuery";
import type { GroupingKey } from "@/entities/query/model/grouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { upsertTransientSystemQuery } from "@/features/interaction/lib/upsertTransientSystemQuery";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { clearLocalizedTugsForTest, getActiveLocalizedTugs } from "@/features/scene/derivation/attractTugLowering";
import { auditFrame } from "@/features/scene/derivation/determinism/frameAudit";
import { assembleQuerySet, captureActualFrame, deriveExpectedFrame } from "@/features/scene/derivation/determinism/frameOracle";
import { groupingGraphInputOf } from "@/features/scene/derivation/groupings/brainGroupingInput";
import { clearPipelineCache } from "@/features/scene/derivation/pipelineResolvers";
import { useDerivationSync } from "@/features/scene/derivation/useDerivationSync";
import { useLabelVisualSync } from "@/features/scene/graph/view/Graph/Coordinator/useLabelVisualSync";
import { useGraphProjection } from "@/features/scene/graph/view/Graph/projection/useGraphProjection";
import { useLabelStore } from "@/shared/store/labelStore";

/**
 * The fold through the real pipeline (ticket semantra/supernodes/044): a live Grouping line with
 * a `fold`, `useDerivationSync` (plan, marks, `system:fold-hide`) and `useGraphProjection` (the
 * fold links), on a fixture with known Groups. The Groups are two nested field keys, so the test
 * does not depend on an algorithm's result: rung 1 is A, B and C; rung 2 is A with B, and C.
 */

afterEach(() => {
  cleanup();
  clearLocalizedTugsForTest();
  vi.useRealTimers();
  useNamedQueryStore.getState().clear();
  useHoverStore.getState().clearHovered();
  useSelectionStore.getState().applyNodes(new Set(), "replace");
  useOntologyQueryStore.getState().setPruneOrphans(false);
});

const nextFrame = async () => {
  await act(async () => {
    vi.advanceTimersToNextFrame();
  });
};

const A = ["a1", "a2", "a3", "a4", "a5"];
const B = ["b1", "b2", "b3", "b4"];
const C = ["c1", "c2", "c3"];
const LOOSE = ["x1", "x2"];
const LINKS = [
  ["a1", "a2"], ["a2", "a3"], ["a3", "a4"], ["a4", "a5"], ["a5", "a1"], ["a1", "a3"],
  ["b1", "b2"], ["b2", "b3"], ["b3", "b4"], ["b4", "b1"],
  ["c1", "c2"], ["c2", "c3"],
  ["a2", "b1"], ["a3", "b1"], ["a4", "c1"], ["b3", "c2"], ["a1", "x1"], ["c3", "x2"],
  ["b1", "a2"], ["a2", "b1"],
].map(([source, target], index) => ({ key: `e${index}`, source: source!, target: target!, type: index % 2 === 0 ? "calls" : "imports" }));

const KEYS: GroupingKey[] = [
  { kind: "field", field: "super" },
  { kind: "field", field: "group" },
];

const seedBrain = (): GraphologyBrain => {
  const brain = createGraphologyBrain();
  const place = (id: string) =>
    A.includes(id)
      ? { super: "AB", group: "A" }
      : B.includes(id)
        ? { super: "AB", group: "B" }
        : C.includes(id)
          ? { super: "CC", group: "C" }
          : {};
  for (const id of [...A, ...B, ...C, ...LOOSE]) {
    brain.mutate.addNode(id, {
      id,
      label: id,
      type: id.startsWith("x") ? "Loose" : "Func",
      active: true,
      sourceId: "fixture",
      properties: place(id),
    });
  }
  for (const link of LINKS) {
    brain.mutate.addEdge(link.key, link.source, link.target, {
      id: link.key,
      source: link.source,
      target: link.target,
      type: link.type,
      active: true,
      sourceId: "fixture",
    });
  }
  return brain;
};

const mount = (brain: GraphologyBrain = seedBrain()) => {
  // The pipeline cache is global and checks versions, not which brain: a brain from an earlier test
  // with the same counters would hit its entries. A real Scene clears it when the brain is cleared.
  clearPipelineCache();
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  useGraphStore.setState({ brain });
  const hook = renderHook(() => {
    useDerivationSync();
    return useGraphProjection();
  });
  return { brain, hook };
};
type Hook = ReturnType<typeof mount>["hook"];

interface ProjectionLink {
  id: string;
  source: string;
  target: string;
  fold?: boolean;
  count?: number;
  forward?: number;
  reverse?: number;
  bidirectional?: boolean;
  active?: boolean;
}
const projectionLinks = (hook: Hook) => hook.result.current.projectionRef.current.links as unknown as ProjectionLink[];
/** The nodes the Scene shows: a hide is not a removal, so the projection keeps hidden nodes (they fade out). */
const projectionNodes = (hook: Hook) => {
  const { graph } = useGraphStore.getState().brain;
  return hook.result.current.projectionRef.current.nodes
    .map((node) => String(node.id))
    .filter((id) => !graph.hasNode(id) || graph.getNodeAttribute(id, "active") !== false)
    .sort();
};

/** The links the Scene draws: not hidden, both ends shown; a fold link counts for its `count`. */
const drawn = (hook: Hook, brain: GraphologyBrain) => {
  const nodes = new Set(projectionNodes(hook));
  return projectionLinks(hook).filter(
    (link) =>
      nodes.has(link.source) &&
      nodes.has(link.target) &&
      (link.fold === true || brain.graph.getEdgeAttribute(link.id, "active") !== false)
  );
};
const counted = (links: ProjectionLink[]) => links.reduce((sum, link) => sum + (link.fold ? (link.count ?? 0) : 1), 0);

/** Every node's and link's attributes in the brain, for the round trip. */
const snapshotOf = (brain: GraphologyBrain) => {
  const nodes: Record<string, unknown> = {};
  brain.graph.forEachNode((id, attrs) => {
    nodes[id] = { ...attrs };
  });
  const links: Record<string, unknown> = {};
  brain.graph.forEachEdge((key, attrs) => {
    links[key] = { ...attrs };
  });
  return { nodes, links };
};

const liveId = () => liveGroupingLine(useNamedQueryStore.getState().queries)!.id;
/** A press: the fold command runs (it is async), then the derivation and the projection settle. */
const setFoldOnLine = async (fold: { layer: number; open?: string[]; shut?: string[] } | null) => {
  await act(async () => {
    await runQueryCommand({ family: "grouping", kind: "setFold", id: liveId(), fold });
  });
  await nextFrame();
};

const GA = "field:super=AB|field:group=A";
const GB = "field:super=AB|field:group=B";

const startFolded = async () => {
  const { brain, hook } = mount();
  await nextFrame();
  act(() => {
    setLiveGrouping({ keys: KEYS });
  });
  await nextFrame();
  return { brain, hook };
};

describe("the fold through derivation and the projection", () => {
  it("folds one layer: the hubs show, the others hide, and the fold links count the source links", async () => {
    const { brain, hook } = await startFolded();
    expect(projectionNodes(hook)).toHaveLength(14);

    await setFoldOnLine({ layer: 1 });

    expect(projectionNodes(hook)).toEqual(["a2", "b1", "c2", "x1", "x2"]);
    expect(brain.graph.getNodeAttribute("a2", "foldMemberCount")).toBe(5);
    expect(brain.graph.getNodeAttribute("a2", "foldRung")).toBe(1);
    expect(brain.graph.getNodeAttribute("a1", "foldedInto")).toBe("a2");
    expect(brain.graph.getNodeAttribute("a1", "active")).toBe(false);

    const links = drawn(hook, brain);
    const fold = links.filter((link) => link.fold);
    expect(fold.map((link) => [link.id, link.count]).sort()).toEqual([
      ["foldlink:a2|b1", 4],
      ["foldlink:a2|c2", 1],
      ["foldlink:a2|x1", 1],
      ["foldlink:b1|c2", 1],
      ["foldlink:c2|x2", 1],
    ]);
    // The reciprocal pair is one link, with a count each way.
    expect(fold.find((link) => link.id === "foldlink:a2|b1")).toMatchObject({ forward: 3, reverse: 1, bidirectional: true });
    // Every source link is on a fold link, drawn as itself, or inside a Group.
    expect(counted(links) + foldPlanOf(brain).inside).toBe(LINKS.length);
    // The brain never holds a fold link.
    expect(brain.graph.size).toBe(LINKS.length);
    expect(groupingGraphInputOf(brain).links).toHaveLength(LINKS.length);
  });

  it("folds the next layer into the coarser Groups, and keeps the hub of the finer Group that holds it", async () => {
    const { brain, hook } = await startFolded();
    await setFoldOnLine({ layer: 2 });

    expect(projectionNodes(hook)).toEqual(["b1", "c2", "x1", "x2"]);
    expect(brain.graph.getNodeAttribute("b1", "foldMemberCount")).toBe(9);
    expect(brain.graph.getNodeAttribute("b1", "foldRung")).toBe(2);
    expect(brain.graph.getNodeAttribute("a2", "foldedInto")).toBe("b1");
    const links = drawn(hook, brain);
    expect(links.filter((link) => link.fold).map((link) => [link.id, link.count]).sort()).toEqual([
      ["foldlink:b1|c2", 2],
      ["foldlink:b1|x1", 1],
      ["foldlink:c2|x2", 1],
    ]);
    expect(counted(links) + foldPlanOf(brain).inside).toBe(LINKS.length);
  });

  it("gives back exactly the starting nodes, links and marks on the round trip, layer by layer", async () => {
    const { brain, hook } = await startFolded();
    const startNodes = projectionNodes(hook);
    const startLinks = drawn(hook, brain).map((link) => link.id).sort();
    const startBrain = snapshotOf(brain);

    for (const layer of [1, 2]) {
      await setFoldOnLine({ layer });
      expect(projectionNodes(hook)).not.toEqual(startNodes);
    }
    // Expand one layer, then all the way.
    await setFoldOnLine({ layer: 1 });
    expect(projectionNodes(hook)).toEqual(["a2", "b1", "c2", "x1", "x2"]);
    await setFoldOnLine(null);

    expect(projectionNodes(hook)).toEqual(startNodes);
    expect(drawn(hook, brain).map((link) => link.id).sort()).toEqual(startLinks);
    expect(projectionLinks(hook).some((link) => link.fold)).toBe(false);
    // No mark is left behind and every attribute is as it was.
    expect(snapshotOf(brain)).toEqual(startBrain);
  });

  it("shuts one Group by itself and opens it again", async () => {
    const { brain, hook } = await startFolded();
    await setFoldOnLine({ layer: 0, shut: [GB] });
    expect(projectionNodes(hook)).toEqual(["a1", "a2", "a3", "a4", "a5", "b1", "c1", "c2", "c3", "x1", "x2"]);
    expect(brain.graph.getNodeAttribute("b1", "foldGroupId")).toBe(GB);
    expect(counted(drawn(hook, brain)) + foldPlanOf(brain).inside).toBe(LINKS.length);

    // A folded layer with one Group opened.
    await setFoldOnLine({ layer: 1, open: [GA] });
    expect(projectionNodes(hook)).toEqual(["a1", "a2", "a3", "a4", "a5", "b1", "c2", "x1", "x2"]);
    expect(brain.graph.getNodeAttribute("a1", "foldedInto")).toBeUndefined();
    expect(counted(drawn(hook, brain)) + foldPlanOf(brain).inside).toBe(LINKS.length);
  });

  it("clears the fold when the Grouping's keys change", async () => {
    const { brain, hook } = await startFolded();
    await setFoldOnLine({ layer: 1 });
    expect(projectionNodes(hook)).toHaveLength(5);
    act(() => {
      setLiveGrouping({ keys: [{ kind: "field", field: "group" }] });
    });
    await nextFrame();
    expect(liveGroupingLine(useNamedQueryStore.getState().queries)!.producer.fold).toBeUndefined();
    expect(projectionNodes(hook)).toHaveLength(14);
    expect(brain.graph.getNodeAttribute("a1", "foldedInto")).toBeUndefined();
  });

  it("lights the hub when a hidden member is hovered or selected", async () => {
    const { brain } = await startFolded();
    await setFoldOnLine({ layer: 1 });
    act(() => useHoverStore.getState().setHoveredNode("a1"));
    await nextFrame();
    expect(brain.graph.getNodeAttribute("a2", "isHovered")).toBe(true);
    act(() => useHoverStore.getState().clearHovered());
    act(() => useSelectionStore.getState().applyNodes(new Set(["b2"]), "replace"));
    await nextFrame();
    expect(brain.graph.getNodeAttribute("b1", "isActive")).toBe(true);
  });

  it("survives an ordinary projection reconcile and leaves the topology version alone", async () => {
    const { brain, hook } = await startFolded();
    const before = brain.topologyVersion;
    await setFoldOnLine({ layer: 1 });
    expect(brain.topologyVersion).toBe(before);
    const foldLinks = projectionLinks(hook).filter((link) => link.fold).length;
    expect(foldLinks).toBe(5);
    act(() => brain.mutate.addNode("late", { id: "late", label: "late", type: "Func", active: true, sourceId: "fixture" }));
    await nextFrame();
    expect(projectionLinks(hook).filter((link) => link.fold).length).toBe(foldLinks);
  });

  it("keeps a hub, and a node a fold link ends at, when Prune orphans is on", async () => {
    const { brain } = await startFolded();
    act(() => useOntologyQueryStore.getState().setPruneOrphans(true));
    await setFoldOnLine({ layer: 1 });
    // x1's only source link goes to a1, which hides; the fold link a2 to x1 keeps it.
    expect(brain.graph.getNodeAttribute("x1", "active")).not.toBe(false);
    expect(brain.graph.getNodeAttribute("x2", "active")).not.toBe(false);
    for (const hub of ["a2", "b1", "c2"]) expect(brain.graph.getNodeAttribute(hub, "active")).not.toBe(false);
  });

  it("walks from a hub to the hubs and nodes its fold links reach, and from a hidden member as from its hub", async () => {
    const { brain } = await startFolded();
    expect([...foldNeighbours(brain, "x1")]).toEqual(["a1"]);
    await setFoldOnLine({ layer: 1 });
    expect(foldNeighbours(brain, "a2").sort()).toEqual(["b1", "c2", "x1"]);
    expect(foldNeighbours(brain, "a1").sort()).toEqual(["b1", "c2", "x1"]);
    expect(foldNeighbours(brain, "x1")).toEqual(["a2"]);
  });

  it("labels each hub with its Group's name and member count, and the audit finds a witness for every label", async () => {
    const { brain } = await startFolded();
    const sync = renderHook(() => useLabelVisualSync({ accumulatorRef: { current: null as never }, brain }));
    await setFoldOnLine({ layer: 1 });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    // The hubs ask for a label through a system query, and only the hubs.
    expect([...useLabelStore.getState().derivationLabelNodeIds].sort()).toEqual(["a2", "b1", "c2"]);
    const labels = useLabelStore.getState().labels;
    expect(labels.get("a2")?.label).toBe("A \u00b7 5");
    expect(labels.get("b1")?.label).toBe("B \u00b7 4");
    expect(labels.get("c2")?.label).toBe("C \u00b7 3");
    expect(auditFrame(brain, assembleQuerySet(brain))).toEqual([]);

    // The next rung folds A and B into one hub that names the Group they make together.
    await setFoldOnLine({ layer: 2 });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(useLabelStore.getState().labels.get("b1")?.label).toBe("AB \u00b7 9");
    expect(useLabelStore.getState().labels.has("a2")).toBe(false);

    // Opened again, the nodes are labelled by nobody and the hub reads as itself.
    await setFoldOnLine(null);
    await act(async () => {
      await Promise.resolve();
    });
    expect(useLabelStore.getState().labels.size).toBe(0);
    sync.unmount();
  });

  it("tugs the members of a Group that opens out around its hub, and tugs nothing when a Group folds", async () => {
    const { brain } = await startFolded();
    await setFoldOnLine({ layer: 1 });
    expect(getActiveLocalizedTugs()).toEqual([]);

    await setFoldOnLine({ layer: 0 });
    const tugs = getActiveLocalizedTugs();
    expect(tugs.map((tug) => [tug.targetNodeId, [...tug.nodeIds]])).toEqual([
      ["a2", A.filter((id) => id !== "a2")],
      ["b1", B.filter((id) => id !== "b1")],
      ["c2", C.filter((id) => id !== "c2")],
    ]);
    expect(tugs.every((tug) => tug.direction === "out")).toBe(true);
    // The tug is a witness the determinism audit finds in the query set, not a second channel.
    expect(auditFrame(brain, assembleQuerySet(brain))).toEqual([]);

    clearLocalizedTugsForTest();
    await setFoldOnLine({ layer: 1 });
    await setFoldOnLine({ layer: 2 });
    expect(getActiveLocalizedTugs()).toEqual([]);
  });

  it("names no node another Query hides in the tug when the fold goes off, though no fold is worked out then", () => {
    clearPipelineCache();
    const brain = seedBrain();
    useGraphStore.setState({ brain });
    setLiveGrouping({ keys: KEYS });
    const line = liveGroupingLine(useNamedQueryStore.getState().queries)!;
    const setFoldOnStore = (fold: { layer: number } | null) => {
      const { fold: _gone, ...rest } = line.producer;
      useNamedQueryStore.getState().upsert({ ...line, producer: fold ? { ...rest, fold } : rest });
    };
    setFoldOnStore({ layer: 1 });
    const folded = syncFold(brain, useNamedQueryStore.getState().queries, NO_FOLD_TRACKING);
    expect(folded.plan.hubOf.get("a3")).toBe("a2");

    // Expand, in the tick another Query hides a3: it is neither a member to bring back nor named.
    setFoldOnStore(null);
    syncFold(brain, useNamedQueryStore.getState().queries, folded, () => ({ nodes: new Set(["a3"]) }));
    const named = getActiveLocalizedTugs().flatMap((tug) => [tug.targetNodeId, ...tug.nodeIds]);
    expect(named).toContain("a1");
    expect(named).not.toContain("a3");
  });

  it("opens one rung at a time: a bigger Group opening brings back only the hubs it hid", async () => {
    await startFolded();
    await setFoldOnLine({ layer: 2 });
    clearLocalizedTugsForTest();
    await setFoldOnLine({ layer: 1 });
    const tugs = getActiveLocalizedTugs();
    // The AB Group's hub is b1: it opens into A (hub a2) and B (hub b1), and a2 comes back with A's other members still hidden.
    expect(tugs.map((tug) => [tug.targetNodeId, [...tug.nodeIds]])).toEqual([["b1", ["a2"]]]);
  });

  it("paints a frame the determinism oracle and audit explain, a hovered hidden member included", async () => {
    const { brain } = await startFolded();
    await setFoldOnLine({ layer: 1 });
    act(() => useHoverStore.getState().setHoveredNode("a1"));
    act(() => useSelectionStore.getState().applyNodes(new Set(["b2"]), "replace"));
    await nextFrame();
    expect(auditFrame(brain, assembleQuerySet(brain))).toEqual([]);
    const querySet = assembleQuerySet(brain);
    const expected = deriveExpectedFrame(brain, querySet.queries, querySet.bindings);
    const actual = captureActualFrame(brain);
    for (const [id, attrs] of expected.nodeAttrs) expect(actual.nodeAttrs.get(id), id).toEqual(attrs);
    for (const [key, attrs] of expected.edgeAttrs) expect(actual.edgeAttrs.get(key), key).toEqual(attrs);
  });

  it("hands a hub another Query hides over to the Group's next best-linked member", async () => {
    const { brain, hook } = await startFolded();
    await setFoldOnLine({ layer: 1 });
    expect(brain.graph.getNodeAttribute("a2", "foldMemberCount")).toBe(5);
    act(() => {
      upsertTransientSystemQuery({
        id: "test-hide-a2",
        slugBase: "test_hide_a2",
        label: "hide a2",
        action: "hide",
        target: "both",
        enabled: true,
        source: byId(["a2"]),
      });
    });
    await nextFrame();
    await nextFrame();
    // a1 and a3 tie on 4 links; the smaller label is the hub. a2 stays hidden, and is not counted.
    expect(brain.graph.getNodeAttribute("a1", "foldMemberCount")).toBe(4);
    expect(brain.graph.getNodeAttribute("a2", "foldMemberCount")).toBeUndefined();
    expect(brain.graph.getNodeAttribute("a2", "active")).toBe(false);
    expect(brain.graph.getNodeAttribute("a3", "foldedInto")).toBe("a1");
    expect(projectionNodes(hook)).toEqual(["a1", "b1", "c2", "x1", "x2"]);
    // The query goes: the hub is a2 again, and nothing is left over.
    act(() => {
      upsertTransientSystemQuery({
        id: "test-hide-a2",
        slugBase: "test_hide_a2",
        label: "hide a2",
        action: "hide",
        target: "both",
        enabled: false,
        source: byId(["a2"]),
      });
    });
    await nextFrame();
    await nextFrame();
    expect(brain.graph.getNodeAttribute("a2", "foldMemberCount")).toBe(5);
    expect(brain.graph.getNodeAttribute("a1", "foldedInto")).toBe("a2");
    expect(projectionNodes(hook)).toEqual(["a2", "b1", "c2", "x1", "x2"]);
  });

  const hideQuery = (id: string, source: ReturnType<typeof byId> | ReturnType<typeof byEdgeId>, target: "nodes" | "edges" | "both", enabled = true) =>
    upsertTransientSystemQuery({ id, slugBase: id.replace(/-/g, "_"), label: id, action: "hide", target, enabled, source });

  it("hands over past more than one hidden member in the same tick", async () => {
    const { brain, hook } = await startFolded();
    await setFoldOnLine({ layer: 1 });
    act(() => hideQuery("test-hide-two", byId(["a1", "a2"]), "both"));
    await nextFrame();
    // a3 is the next best-linked; Group A shows it at once, not after an unrelated recompute.
    expect(brain.graph.getNodeAttribute("a3", "foldMemberCount")).toBe(3);
    expect(brain.graph.getNodeAttribute("a3", "active")).not.toBe(false);
    expect(brain.graph.getNodeAttribute("a1", "foldMemberCount")).toBeUndefined();
    expect(projectionNodes(hook)).toEqual(["a3", "b1", "c2", "x1", "x2"]);
  });

  it("is the same Scene whatever the order of hiding and folding", async () => {
    const hideThenFold = await startFolded();
    act(() => hideQuery("test-hide-a3", byId(["a3"]), "both"));
    await nextFrame();
    await setFoldOnLine({ layer: 1 });
    const marksOf = (brain: GraphologyBrain) => ({
      hub: brain.graph.getNodeAttribute("a2", "foldMemberCount"),
      plan: foldPlanOf(brain).links.map((link) => [link.id, link.count]),
    });
    const first = marksOf(hideThenFold.brain);
    cleanup();
    useNamedQueryStore.getState().clear();

    const foldThenHide = await startFolded();
    await setFoldOnLine({ layer: 1 });
    act(() => hideQuery("test-hide-a3", byId(["a3"]), "both"));
    await nextFrame();
    expect(marksOf(foldThenHide.brain)).toEqual(first);
    expect(first.hub).toBe(4);
    expect(first.plan).toContainEqual(["foldlink:a2|b1", 3]);
  });

  it("does not count a link another Query hides", async () => {
    const { brain, hook } = await startFolded();
    await setFoldOnLine({ layer: 1 });
    expect(drawn(hook, brain).some((link) => link.id === "foldlink:a2|b1")).toBe(true);
    act(() => hideQuery("test-hide-links", byEdgeId(["e12", "e13", "e18", "e19"]), "edges"));
    await nextFrame();
    expect(drawn(hook, brain).some((link) => link.id === "foldlink:a2|b1")).toBe(false);
    expect(foldPlanOf(brain).links.map((link) => link.id)).not.toContain("foldlink:a2|b1");
  });

  it("gives the projection's own nodes the marks the renderer, the pick radius and the tree read", async () => {
    const { hook } = await startFolded();
    const node = (id: string) => hook.result.current.projectionRef.current.nodes.find((candidate) => String(candidate.id) === id)!;
    await setFoldOnLine({ layer: 1 });
    expect(node("a2")).toMatchObject({ foldMemberCount: 5, foldGroupId: GA, foldRung: 1 });
    expect(node("a1")).toMatchObject({ foldedInto: "a2" });
    expect(node("a1").foldMemberCount).toBeUndefined();
    await setFoldOnLine({ layer: 2 });
    expect(node("a2").foldMemberCount).toBeUndefined();
    expect(node("b1")).toMatchObject({ foldMemberCount: 9, foldRung: 2 });
    await setFoldOnLine(null);
    for (const id of ["a1", "a2", "b1"]) expect(node(id).foldMemberCount ?? node(id).foldedInto).toBeUndefined();
  });

  it("keeps its fold links through a property edit that changes nothing the fold reads", async () => {
    const { brain, hook } = await startFolded();
    await setFoldOnLine({ layer: 1 });
    const before = projectionLinks(hook).filter((link) => link.fold);
    const plan = foldPlanOf(brain);
    act(() => brain.mutate.updateNodeAttribute("x2", "properties", { note: "edited" }));
    await nextFrame();
    expect(foldPlanOf(brain)).toBe(plan);
    expect(projectionLinks(hook).filter((link) => link.fold)).toEqual(before);
    projectionLinks(hook)
      .filter((link) => link.fold)
      .forEach((link, at) => expect(link).toBe(before[at]));
  });

  it("clears marks a remounted derivation finds on its brain", async () => {
    const { brain, hook } = await startFolded();
    await setFoldOnLine({ layer: 1 });
    act(() => useNamedQueryStore.getState().clear());
    hook.unmount();
    // Marks left behind (the plan was never cleared) and a derivation that starts again.
    brain.mutate.updateNodeAttribute("a1", "foldedInto", "a2");
    const again = renderHook(() => {
      useDerivationSync();
      return useGraphProjection();
    });
    await nextFrame();
    expect(brain.graph.getNodeAttribute("a1", "foldedInto")).toBeUndefined();
    again.unmount();
  });
});
