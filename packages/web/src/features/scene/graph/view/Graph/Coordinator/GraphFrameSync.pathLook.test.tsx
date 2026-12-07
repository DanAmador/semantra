// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EdgeState } from "../Edges/edgeConstants";

import { AttributeAccumulator } from "./AttributeAccumulator";
import { GraphFrameSync } from "./GraphFrameSync";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { pathThrough } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { useDerivationSync } from "@/features/scene/derivation/useDerivationSync";
import { GraphProjectionRuntimeProvider } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { GraphRenderRuntimeProvider } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { GraphVisualRuntimeProvider } from "@/features/scene/graph/runtime/GraphVisualRuntime";

/**
 * A path Query's route (#152) from the query set to the link state the buffers draw (#231): the
 * real derivation authority paints `isPath` into the brain and the real frame sync carries it into
 * the accumulator. No frames run; the accumulator's state is what the next frame would write.
 */

vi.mock("@react-three/fiber", () => ({ useFrame: () => {} }));

afterEach(() => {
  cleanup();
  useNamedQueryStore.getState().clear();
  useSelectionStore.getState().clear();
});

const chain = () => {
  const brain = createGraphologyBrain();
  for (const id of ["a", "b", "c", "x"]) brain.mutate.addNode(id, { id, label: id, type: "Part", active: true });
  for (const [s, t] of [["a", "b"], ["b", "c"], ["c", "x"]] as const) {
    brain.mutate.addEdge(`${s}-${t}`, s, t, { id: `${s}-${t}`, source: s, target: t, type: "contact", active: true });
  }
  return brain;
};

const pathQuery = (enabled = true): NamedQuery =>
  ({
    id: "path:1",
    handle: "path_1",
    label: "Path",
    origin: "user",
    action: "highlight",
    target: "both",
    enabled,
    producer: { kind: "pipeline", source: pathThrough([["a"], ["c"]]), effectors: [] },
  }) as NamedQuery;

const Derivation = () => {
  useDerivationSync();
  return null;
};

const mount = () => {
  const brain = chain();
  useGraphStore.setState({ brain });
  const accumulator = new AttributeAccumulator();
  const ref = <T,>(current: T) => ({ current });
  render(
    <GraphProjectionRuntimeProvider
      value={{
        projectionRef: ref(null as never),
        nodeLookupRef: ref(new Map()),
        renderedEdgeTopologyVersionRef: ref(0),
        simulationTopologyVersionRef: ref(0),
      }}
    >
      <GraphRenderRuntimeProvider value={{ nodePositionVersionRef: ref(0) } as never}>
        <GraphVisualRuntimeProvider
          value={{ nodeObjectsRef: ref(new Map()), nodeScalesRef: ref(new Map()), accumulatorRef: ref(accumulator) }}
        >
          <GraphFrameSync nodeApiRef={ref(null)} edgeApiRef={ref(null)} />
          <Derivation />
        </GraphVisualRuntimeProvider>
      </GraphRenderRuntimeProvider>
    </GraphProjectionRuntimeProvider>
  );
  return { brain, accumulator };
};

/** Lets a store change run through derivation and the frame sync's coalesced reconcile. */
const settle = (change: () => void) =>
  act(async () => {
    change();
    await Promise.resolve();
    await Promise.resolve();
  });

describe("a path Query's route reaches the link state machine (#231)", () => {
  it("draws its route links in the path look, keeps it under a selection, and lets it go when the path is off", async () => {
    const { brain, accumulator } = mount();

    await settle(() => useNamedQueryStore.getState().upsert(pathQuery()));
    expect(brain.graph.getEdgeAttribute("a-b", "isPath")).toBe(true);
    expect(accumulator.getEdgeVisualState("a-b")).toBe(EdgeState.PATH);
    expect(accumulator.getEdgeVisualState("b-c")).toBe(EdgeState.PATH);
    // Off the route, the link keeps its rest state.
    expect(accumulator.getEdgeVisualState("c-x")).not.toBe(EdgeState.PATH);

    // Selecting a route link keeps the path look; the route never looks broken at a selection.
    await settle(() => useSelectionStore.getState().applyEdges(new Set(["a-b"])));
    expect(brain.graph.getEdgeAttribute("a-b", "isActive")).toBe(true);
    expect(accumulator.getEdgeVisualState("a-b")).toBe(EdgeState.PATH);

    // The path switched off: the selected link shows its selection, the other its rest state.
    await settle(() => useNamedQueryStore.getState().setEnabled("path:1", false));
    expect(brain.graph.getEdgeAttribute("b-c", "isPath")).toBe(false);
    expect(accumulator.getEdgeVisualState("a-b")).toBe(EdgeState.ACTIVE);
    expect(accumulator.getEdgeVisualState("b-c")).toBe(EdgeState.DEFAULT);
  });
});
