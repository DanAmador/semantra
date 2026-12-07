// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EdgeState } from "../Edges/edgeConstants";

import { AttributeAccumulator } from "./AttributeAccumulator";
import { GraphFrameSync } from "./GraphFrameSync";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { EMPTY_FOLD_PLAN, foldLinkId } from "@/features/scene/derivation/fold/foldPlan";
import { publishFoldPlan } from "@/features/scene/derivation/fold/foldPlanStore";
import { GraphProjectionRuntimeProvider } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { GraphRenderRuntimeProvider } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { GraphVisualRuntimeProvider } from "@/features/scene/graph/runtime/GraphVisualRuntime";

/**
 * The pointer on a fold link (ticket semantra/supernodes/045): it is no brain edge, so nothing in
 * the brain changes when it is hovered. The frame sync listens to the hover store itself.
 */

vi.mock("@react-three/fiber", () => ({ useFrame: () => {} }));

const FOLDED = foldLinkId("a", "b");

afterEach(() => {
  cleanup();
  publishFoldPlan(useGraphStore.getState().brain, EMPTY_FOLD_PLAN);
  useHoverStore.setState({ hoveredEdgeKeys: new Set() });
});

const PLAN = {
  ...EMPTY_FOLD_PLAN,
  links: [
    {
      id: FOLDED,
      source: "a",
      target: "b",
      type: "folded" as const,
      fold: true as const,
      count: 3,
      forward: 3,
      reverse: 0,
      bidirectional: false,
      weight: 3,
      types: { calls: 3 },
      edgeKeys: ["e1", "e2", "e3"],
    },
  ],
};

const mount = () => {
  const brain = createGraphologyBrain();
  for (const id of ["a", "b"]) brain.mutate.addNode(id, { id, label: id, type: "Part", active: true });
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
        </GraphVisualRuntimeProvider>
      </GraphRenderRuntimeProvider>
    </GraphProjectionRuntimeProvider>
  );
  return { brain, accumulator };
};

const settle = (change: () => void) =>
  act(async () => {
    change();
    await Promise.resolve();
    await Promise.resolve();
  });

describe("a hovered fold link lights up", () => {
  it("reads default at rest, hovered while the pointer is on it, and default again after", async () => {
    const { brain, accumulator } = mount();
    await settle(() => publishFoldPlan(brain, PLAN));
    expect(accumulator.getEdgeVisualState(FOLDED)).toBe(EdgeState.DEFAULT);

    await settle(() => useHoverStore.setState({ hoveredEdgeKeys: new Set([FOLDED]) }));
    expect(accumulator.getEdgeVisualState(FOLDED)).toBe(EdgeState.HOVERED);

    await settle(() => useHoverStore.setState({ hoveredEdgeKeys: new Set() }));
    expect(accumulator.getEdgeVisualState(FOLDED)).toBe(EdgeState.DEFAULT);
  });

  it("does not walk every edge for a hover, a fold link's included", async () => {
    const { brain } = mount();
    await settle(() => publishFoldPlan(brain, PLAN));
    const walk = vi.spyOn(brain.graph, "forEachEdge");
    await settle(() => useHoverStore.setState({ hoveredEdgeKeys: new Set(["some-brain-edge"]) }));
    await settle(() => useHoverStore.setState({ hoveredEdgeKeys: new Set() }));
    expect(walk).not.toHaveBeenCalled();
    // Nor for one that does: only the fold link that gained or lost the hover is restated.
    await settle(() => useHoverStore.setState({ hoveredEdgeKeys: new Set([FOLDED]) }));
    expect(walk).not.toHaveBeenCalled();
  });

  it("does not light a fold link the pointer is not on", async () => {
    const { brain, accumulator } = mount();
    await settle(() => publishFoldPlan(brain, PLAN));
    await settle(() => useHoverStore.setState({ hoveredEdgeKeys: new Set([foldLinkId("a", "z")]) }));
    expect(accumulator.getEdgeVisualState(FOLDED)).toBe(EdgeState.DEFAULT);
  });
});
