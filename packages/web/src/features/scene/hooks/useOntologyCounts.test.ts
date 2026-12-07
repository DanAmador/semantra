// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { useOntologyCounts } from "./useOntologyCounts";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";

type Brain = ReturnType<typeof createGraphologyBrain>;

function addNode(brain: Brain, id: string, type: string) {
  brain.mutate.addNode(id, { id, label: id, type, active: true });
}

/**
 * GR4 regression: `brain.updateEachNode`/`updateEachEdge` (bulk `active`
 * paints — hide/reveal, collapse, prune-orphans, edge-kind masking) emit
 * ONLY `eachNodeAttributesUpdated`/`eachEdgeAttributesUpdated`, never the
 * per-item `nodeAttributesUpdated`/`edgeAttributesUpdated` events. Before the
 * fix, `useOntologyCounts` only bumped its revision off the per-item events,
 * so the sidebar active-counts went stale on any bulk paint.
 */
describe("useOntologyCounts GR4 bulk-paint regression", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain(), sourceIndex: new Map() });
  });

  it("re-reads counts after a BULK updateEachNode active paint", () => {
    const brain = useGraphStore.getState().brain;
    addNode(brain, "p0", "Person");
    addNode(brain, "p1", "Person");
    addNode(brain, "p2", "Person");

    const { result } = renderHook(() => useOntologyCounts());

    expect(result.current.activeNodeCountsByKind).toEqual({ Person: 3 });

    act(() => {
      brain.mutate.updateEachNode(
        (id, attrs) => {
          if (id === "p0" || id === "p1") {
            return { ...attrs, active: false };
          }
          return attrs;
        },
        { attributes: ["active"] }
      );
    });

    expect(result.current.activeNodeCountsByKind).toEqual({ Person: 1 });
  });

  it("re-reads counts after a BULK updateEachEdge active paint", () => {
    const brain = useGraphStore.getState().brain;
    addNode(brain, "a", "Person");
    addNode(brain, "b", "Person");
    const edgeId = "a->b";
    brain.mutate.addEdge(edgeId, "a", "b", {
      id: edgeId,
      source: "a",
      target: "b",
      type: "knows",
      active: true,
    });

    const { result } = renderHook(() => useOntologyCounts());

    expect(result.current.activeLinkCountsByKind).toEqual({ knows: 1 });

    act(() => {
      brain.mutate.updateEachEdge(
        (_id, attrs) => ({ ...attrs, active: false }),
        { attributes: ["active"] }
      );
    });

    expect(result.current.activeLinkCountsByKind).toEqual({});
  });

  it("does NOT bump revision (no needless re-render churn) on a pure-paint bulk hint like isDimmed", () => {
    const brain = useGraphStore.getState().brain;
    addNode(brain, "p0", "Person");

    const { result } = renderHook(() => useOntologyCounts());
    const before = result.current;

    act(() => {
      brain.mutate.updateEachNode(
        (_id, attrs) => ({ ...attrs, isDimmed: true }),
        { attributes: ["isDimmed"] }
      );
    });

    // Same object reference: revision did not bump, so the memo did not re-run.
    expect(result.current).toBe(before);
  });
});
