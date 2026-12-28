// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useMemo, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import {
  GraphProjectionRuntimeProvider,
  type GraphProjectionRuntime,
} from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { NODE_STRIDE } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { useSimulationRunner } from "@/features/scene/graph/simulation/hooks/useSimulationRunner";
import { useSimulationStore, type SimulationNode } from "@/features/scene/graph/simulation/state";
import { __resetScenePositionMemoryForTest } from "@/features/scene/graph/simulation/state/scenePositionMemory";
import { useNodeEdgeCount } from "@/features/scene/graph/view/Graph/hooks/useNodeEdgeCount";
import { useGraphProjection } from "@/features/scene/graph/view/Graph/projection/useGraphProjection";

/**
 * The real chain from a brain mutation to the simulation, minus R3F: the real
 * brain and event dispatcher, the real `useGraphProjection`, the real
 * `useNodeEdgeCount` (whose synchronous `nodeAdded` handler writes `edgeCount`
 * inside graphology's emit), and the real `useSimulationRunner` +
 * `simulationCreate`. The ref sync below mirrors `view/Graph/index.tsx`
 * (structure and topology stamps copied from the committed projection state
 * during render); `Scene` is a fresh element per render, like `GraphScene`.
 */
const Scene = () => {
  useNodeEdgeCount();
  useSimulationRunner();
  return null;
};

const Harness = () => {
  const { graphProjection, projectionRef } = useGraphProjection();
  const nodeLookupRef = useRef(new Map<string, SimulationNode>());
  const renderedEdgeTopologyVersionRef = useRef(0);
  const simulationTopologyVersionRef = useRef(0);
  renderedEdgeTopologyVersionRef.current = graphProjection.structureVersion;
  simulationTopologyVersionRef.current = graphProjection.topologyVersion;

  const runtime = useMemo<GraphProjectionRuntime>(
    () => ({
      projectionRef,
      nodeLookupRef,
      renderedEdgeTopologyVersionRef,
      simulationTopologyVersionRef,
    }),
    [projectionRef]
  );

  return (
    <GraphProjectionRuntimeProvider value={runtime}>
      <Scene />
    </GraphProjectionRuntimeProvider>
  );
};

const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

/** Lets the coalesced projection sync (next frame) commit and React run the
 * runner's effect (act flushes effects when its scope ends), then lets the
 * runner's 50ms rebuild debounce fire. */
const settle = async () => {
  await wait(20);
  await wait(120);
};

/**
 * Adds a node the way a query result lands: through the brain's core upsert,
 * carrying `active: true` as materialized scene nodes do. That attribute is
 * what makes the chain in the bug fire: graphology emits `nodeAdded` inside
 * the core's `upsertNode` BEFORE the core bumps `topologyVersion`;
 * `useNodeEdgeCount` writes `edgeCount` synchronously from that event; the
 * resulting `nodeAttributesUpdated` payload carries the node's full attribute
 * map (so it contains `active`), which the projection treats as structural
 * and commits on the spot, stamping the not-yet-bumped topologyVersion.
 */
const addSceneNode = (id: string) =>
  useGraphStore.getState().brain.mutate.upsertNode(id, { label: id, active: true } as never);

const simulatedIds = () => [...useSimulationStore.getState().nodeLookup.keys()].sort();

describe("useSimulationRunner keeps the simulation's node set equal to the scene's", () => {
  beforeEach(() => {
    // A brand-new brain, exactly like the demo's empty scene: nothing has
    // ever been added, so its topologyVersion is still 0.
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useSimulationStore.setState({
      
      nodeLookup: new Map(),
      simulationVersion: 0,
      simulationLayout: null,
    });
    __resetScenePositionMemoryForTest();
  });

  afterEach(() => {
    cleanup();
    useSimulationStore.setState({ simulationLayout: null, nodeLookup: new Map() });
  });

  it("the first node into an empty scene enters the simulation, even as a lone node", async () => {
    render(<Harness />);
    await settle();
    expect(useSimulationStore.getState().simulationLayout).toBeNull();

    act(() => {
      // Materialized nodes arrive carrying `active: true` (see the note on
      // `addSceneNode`), which is what routes the synchronous edgeCount write
      // into the projection as a structural change.
      addSceneNode("solo");
    });
    await settle();

    expect(useSimulationStore.getState().simulationLayout).not.toBeNull();
    expect(simulatedIds()).toEqual(["solo"]);
    const solo = useSimulationStore.getState().nodeLookup.get("solo");
    expect(Number.isFinite(solo?.x)).toBe(true);
  });

  it("a node shown again after being hidden re-enters the simulation", async () => {
    render(<Harness />);
    act(() => {
      addSceneNode("a");
      addSceneNode("b");
    });
    await settle();
    expect(simulatedIds()).toEqual(["a", "b"]);

    // Hide then show: `active` is a paint key, so neither step bumps the
    // brain's topologyVersion, but both change which nodes are in the scene.
    act(() => {
      useGraphStore.getState().brain.mutate.updateNode("a", { active: false } as never);
    });
    await settle();
    expect(simulatedIds()).toEqual(["b"]);

    act(() => {
      useGraphStore.getState().brain.mutate.updateNode("a", { active: true } as never);
    });
    await settle();
    expect(simulatedIds()).toEqual(["a", "b"]);
  });

  // Where it comes back, not only whether (#75): the real chain feeds the position memory.
  describe("position memory", () => {
    it("a node shown again after being hidden comes back where it was", async () => {
      render(<Harness />);
      act(() => {
        addSceneNode("a");
        addSceneNode("b");
      });
      await settle();

      // Stand in for the worker, which keeps the live layout's positions current.
      const layout = useSimulationStore.getState().simulationLayout!;
      layout.positions.set([321, -123, 45], layout.nodeIndexById.get("a")! * NODE_STRIDE);

      act(() => {
        useGraphStore.getState().brain.mutate.updateNode("a", { active: false } as never);
      });
      await settle();
      act(() => {
        useGraphStore.getState().brain.mutate.updateNode("a", { active: true } as never);
      });
      await settle();

      const a = useSimulationStore.getState().nodeLookup.get("a");
      expect(a?.x).toBeCloseTo(321, 3);
      expect(a?.y).toBeCloseTo(-123, 3);
      expect(a?.z).toBeCloseTo(45, 3);
    });
  });
});
