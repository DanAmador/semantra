// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useEffect, useRef } from "react";
import type { InstancedMesh } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AttributeAccumulator } from "./AttributeAccumulator";
import { GraphFrameSync } from "./GraphFrameSync";
import type { EdgeGeometryApi, NodeGeometryApi } from "./types";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { GraphProjectionRuntimeProvider } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import {
  GraphRenderRuntimeProvider,
  useGraphRenderRuntime,
  type GraphRenderRuntime,
} from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { GraphVisualRuntimeProvider } from "@/features/scene/graph/runtime/GraphVisualRuntime";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { useEdgeBufferActions } from "@/features/scene/graph/view/Graph/Edges/hooks/useEdgeBufferActions";
import { useEdgeBuffers, type EdgeBufferApi } from "@/features/scene/graph/view/Graph/Edges/hooks/useEdgeBuffers";
import { useEdgeEventHandlers } from "@/features/scene/graph/view/Graph/Edges/hooks/useEdgeEventHandlers";
import { useEdgeGeometryApi } from "@/features/scene/graph/view/Graph/Edges/hooks/useEdgeGeometryApi";
import { useNodeGeometryApi } from "@/features/scene/graph/view/Graph/Nodes/hooks/useNodeGeometryApi";
import { NodeGpuPool } from "@/features/scene/graph/view/Graph/Nodes/NodeGpuPool";
import {
  REMOVAL_FADE_MS,
  REMOVAL_LINK_FADE_MS,
  RETURN_HOLD_FRAMES,
  __setRemovalFadesForTest,
  type RemovalFades,
} from "@/features/scene/graph/view/Graph/projection/removalFades";
import { useGraphProjection } from "@/features/scene/graph/view/Graph/projection/useGraphProjection";

/**
 * A removal fade (#75) from the brain's events to the GPU buffers, minus R3F and three's
 * renderer: the real projection, frame sync and pipeline, node pool and edge buffers, wired as
 * `Graph` and `BatchedEdges` wire them. `useFrame`'s callback is run by hand, and animation
 * frames (the projection's coalesced joins) only when a test says so, so a test can put a render
 * frame between the brain adding a node and the projection taking it in.
 */

type FrameCallback = (state: { clock: { getElapsedTime: () => number } }, delta: number) => void;
const frameLoop = vi.hoisted(() => ({ callback: null as FrameCallback | null }));
vi.mock("@react-three/fiber", () => ({
  useFrame: (callback: FrameCallback) => {
    frameLoop.callback = callback;
  },
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  __setRemovalFadesForTest(null);
  useSimulationStore.setState({ simulationLayout: null });
  frameLoop.callback = null;
});

type Brain = ReturnType<typeof createGraphologyBrain>;

const addSpoke = (brain: Brain, index: number) => {
  brain.mutate.addNode(`p${index}`, { id: `p${index}`, label: `p${index}`, type: "Part", active: true });
  brain.mutate.addEdge(`e${index}`, "hub", `p${index}`, {
    id: `e${index}`,
    source: "hub",
    target: `p${index}`,
    type: "contains",
    active: true,
  });
};

/** A star of `spokes` parts around one housing. */
const star = (spokes: number) => {
  const brain = createGraphologyBrain();
  brain.mutate.addNode("hub", { id: "hub", label: "hub", type: "Part group", active: true });
  for (let index = 0; index < spokes; index += 1) addSpoke(brain, index);
  return brain;
};

interface Probe {
  pool: NodeGpuPool;
  accumulator: AttributeAccumulator;
  fades: RemovalFades;
  bufferApi: EdgeBufferApi;
}

/** The node mesh and the edge buffers with the frame sync over them, as `GraphScene` mounts them. */
const Layers = ({ probe }: { probe: Partial<Probe> }) => {
  const { meshRef } = useGraphRenderRuntime();
  const nodeApiRef = useNodeGeometryApi({ meshRef });
  const bufferApi = useEdgeBuffers(64);
  const actions = useEdgeBufferActions({ bufferApi });
  const edgeApiRef = useEdgeGeometryApi({ bufferApi, ...actions });
  const { rebuildEdges } = actions;
  useEffect(() => {
    rebuildEdges();
  }, [rebuildEdges]);
  useEdgeEventHandlers({ bufferApi, upsertEdge: actions.upsertEdge, removeEdgeFromBuffers: actions.removeEdgeFromBuffers });
  probe.bufferApi = bufferApi;
  return <GraphFrameSync nodeApiRef={nodeApiRef} edgeApiRef={edgeApiRef} />;
};

/** The projection and the runtimes around the layers, as `Graph` provides them. */
const Harness = ({ probe }: { probe: Partial<Probe> }) => {
  const { graphProjection, projectionRef, removalFades } = useGraphProjection();
  const refs = useRef<{
    projection: Parameters<typeof GraphProjectionRuntimeProvider>[0]["value"];
    render: GraphRenderRuntime;
    visual: Parameters<typeof GraphVisualRuntimeProvider>[0]["value"];
  } | null>(null);
  if (refs.current === null) {
    const mesh = {
      count: 0,
      setMatrixAt: vi.fn(),
      setColorAt: vi.fn(),
      instanceMatrix: { needsUpdate: false },
      instanceColor: null,
      material: undefined,
    } as unknown as InstancedMesh;
    refs.current = {
      projection: {
        projectionRef,
        nodeLookupRef: { current: new Map() },
        renderedEdgeTopologyVersionRef: { current: 0 },
        simulationTopologyVersionRef: { current: 0 },
        removalFades,
      },
      render: {
        meshRef: { current: mesh },
        nodeGpuPoolRef: { current: new NodeGpuPool(64) },
        nodeApiRef: { current: null as NodeGeometryApi | null },
        edgeApiRef: { current: null as EdgeGeometryApi | null },
        nodePositionVersionRef: { current: 0 },
        latestRenderPositionsRef: { current: null },
        latestRenderSequenceRef: { current: 0 },
      } as unknown as GraphRenderRuntime,
      visual: {
        nodeObjectsRef: { current: new Map() },
        nodeScalesRef: { current: new Map() },
        accumulatorRef: { current: new AttributeAccumulator({ lerpDurationMs: 200 }) },
      },
    };
  }
  const { projection, render: renderRuntime, visual } = refs.current;
  // As `Graph` does: the rendered versions follow the committed projection.
  projection.renderedEdgeTopologyVersionRef.current = graphProjection.structureVersion;
  probe.pool = renderRuntime.nodeGpuPoolRef.current;
  probe.accumulator = visual.accumulatorRef.current;
  probe.fades = removalFades;
  return (
    <GraphProjectionRuntimeProvider value={projection}>
      <GraphRenderRuntimeProvider value={renderRuntime}>
        <GraphVisualRuntimeProvider value={visual}>
          <Layers probe={probe} />
        </GraphVisualRuntimeProvider>
      </GraphRenderRuntimeProvider>
    </GraphProjectionRuntimeProvider>
  );
};

const mount = async (brain: Brain) => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  let timeMs = 1_000;
  __setRemovalFadesForTest({ enabled: true, now: () => timeMs });
  useGraphStore.setState({ brain });
  useSimulationStore.setState({ simulationLayout: null });
  const probe: Partial<Probe> = {};
  render(<Harness probe={probe} />);
  const scene = probe as Probe;

  /** One animation frame: the projection's coalesced joins (and React's commit of them). */
  const animationFrame = async () => {
    await act(async () => {
      vi.advanceTimersToNextFrame();
    });
  };
  /** One render frame, `ms` later: the frame pipeline's `useFrame` callback. */
  const renderFrame = (ms = 0) => {
    timeMs += ms;
    act(() => frameLoop.callback!({ clock: { getElapsedTime: () => timeMs / 1000 } }, 0.016));
  };

  await animationFrame();
  renderFrame();
  renderFrame(16);

  const slotOf = (nodeId: string) => scene.pool.getDrawnSlot(nodeId);
  return {
    ...scene,
    animationFrame,
    renderFrame,
    /** Puts a node where the simulation would have it, so a test can tell its spot from the origin. */
    place: (nodeId: string, spot: [number, number, number]) => scene.pool.positionData.set(spot, slotOf(nodeId)! * 4),
    /** What a node's slot draws: x, y, z and opacity; `null` when it draws nowhere. */
    drawn: (nodeId: string) => {
      const slot = slotOf(nodeId);
      return slot === undefined ? null : Array.from(scene.pool.positionData.slice(slot * 4, slot * 4 + 4));
    },
    edgeIndex: (edgeId: string) => scene.bufferApi.manager.getIndex(edgeId),
  };
};

/** A despawn: the brain drops nodes one event at a time (each taking its edges), then settles. */
const despawn = async (brain: Brain, ids: string[]) => {
  await act(async () => {
    for (const id of ids) brain.mutate.dropNode(id);
    await Promise.resolve();
  });
};

describe("what a removal fade costs the edge buffers (#75)", () => {
  it("rebuilds them once, when the fade starts, and only lets the ghost links go when it ends", async () => {
    const brain = star(3);
    const scene = await mount(brain);
    // A rebuild clears the buffers and redraws every link of the Scene.
    const rebuild = vi.spyOn(scene.bufferApi.manager, "clear");

    await despawn(brain, ["p1"]);
    scene.renderFrame(16);
    expect(scene.fades.isFadingNode("p1")).toBe(true);
    expect(scene.pool.getGhostSlot("p1")).toBeDefined();
    expect(scene.edgeIndex("e1")).toBeDefined();
    const started = rebuild.mock.calls.length;
    expect(started).toBeGreaterThan(0);
    const kept = { e0: scene.edgeIndex("e0"), e2: scene.edgeIndex("e2") };
    expect(kept.e0).toBeDefined();

    // Mid-fade, then the node's time is up: its slot goes, and its link with it.
    scene.renderFrame(100);
    scene.renderFrame(REMOVAL_FADE_MS - 116);
    expect(scene.pool.getGhostCount()).toBe(0);
    expect(scene.edgeIndex("e1")).toBeUndefined();
    // Then the link fade's own time.
    scene.renderFrame(REMOVAL_LINK_FADE_MS - REMOVAL_FADE_MS);
    scene.renderFrame(16);
    expect(scene.fades.hasFades()).toBe(false);

    expect(rebuild.mock.calls.length).toBe(started);
    // The Scene's own links were never touched.
    expect({ e0: scene.edgeIndex("e0"), e2: scene.edgeIndex("e2") }).toEqual(kept);
  });

  it("costs a pass of links alone one rebuild too, and none at the node fade's time", async () => {
    const brain = star(3);
    const scene = await mount(brain);
    const rebuild = vi.spyOn(scene.bufferApi.manager, "clear");

    await act(async () => {
      brain.mutate.dropEdge("e1");
      await Promise.resolve();
    });
    scene.renderFrame(16);
    expect(scene.fades.isFadingLink("e1")).toBe(true);
    expect(scene.fades.isFadingNode("p1")).toBe(false);
    expect(scene.edgeIndex("e1")).toBeDefined();
    const started = rebuild.mock.calls.length;
    expect(started).toBeGreaterThan(0);

    scene.renderFrame(REMOVAL_FADE_MS - 16);
    expect(scene.edgeIndex("e1")).toBeDefined();
    expect(rebuild.mock.calls.length).toBe(started);

    scene.renderFrame(REMOVAL_LINK_FADE_MS - REMOVAL_FADE_MS);
    expect(scene.edgeIndex("e1")).toBeUndefined();
    expect(scene.fades.hasFades()).toBe(false);
    expect(rebuild.mock.calls.length).toBe(started);
  });
});

describe("a node back while its removal ghost fades (#75)", () => {
  it("shows at once where it was when the projection takes it in before the fade ends", async () => {
    const brain = star(3);
    const scene = await mount(brain);
    scene.place("p1", [20, 5, 0]);
    const slot = scene.pool.getSlot("p1");
    await despawn(brain, ["p1"]);
    scene.renderFrame(16);
    scene.renderFrame(REMOVAL_FADE_MS / 2);
    expect(scene.drawn("p1")?.[3]).toBeLessThan(1);

    act(() => addSpoke(brain, 1));
    // A render frame comes before the projection's join.
    scene.renderFrame(16);
    await scene.animationFrame();
    scene.renderFrame(16);

    expect(scene.pool.getSlot("p1")).toBe(slot);
    expect(scene.drawn("p1")).toEqual([20, 5, 0, 1]);
    expect(scene.accumulator.hasActiveLerps()).toBe(false);
  });

  it("keeps its slot and its spot when the fade's last frame comes before the projection takes it in", async () => {
    const brain = star(3);
    const scene = await mount(brain);
    scene.place("p1", [20, 5, 0]);
    const slot = scene.pool.getSlot("p1");
    await despawn(brain, ["p1"]);
    scene.renderFrame(16);
    scene.renderFrame(REMOVAL_FADE_MS - 17);
    expect(scene.fades.isFadingNode("p1")).toBe(true);

    // The brain adds it again on the fade's last millisecond. Its join waits for an animation
    // frame, and the render frame that ends the fade comes first: the ghost's slot must outlive it.
    act(() => addSpoke(brain, 1));
    scene.renderFrame(1);
    expect(scene.fades.batches[0] && scene.fades.ownsNode(scene.fades.batches[0], "p1")).toBe(false);
    expect(scene.pool.getDrawnSlot("p1")).toBe(slot);

    await scene.animationFrame();
    scene.renderFrame(16);

    // Whole again in its own slot, where it was: not in a fresh one at the origin.
    expect(scene.fades.isFadingNode("p1")).toBe(false);
    expect(scene.pool.getSlot("p1")).toBe(slot);
    expect(scene.pool.getGhostCount()).toBe(0);
    expect(scene.drawn("p1")).toEqual([20, 5, 0, 1]);
  });

  it("keeps its slot the same way when its own active flag comes back on the fade's last frame", async () => {
    const brain = star(3);
    const scene = await mount(brain);
    scene.place("p1", [20, 5, 0]);
    const slot = scene.pool.getSlot("p1");

    // A per-node hide takes it out of the projection on the frame's attribute flush.
    act(() => brain.mutate.updateNodeAttribute("p1", "active", false));
    await scene.animationFrame();
    scene.renderFrame(16);
    expect(scene.pool.getGhostSlot("p1")).toBe(slot);
    scene.renderFrame(REMOVAL_FADE_MS - 17);

    act(() => brain.mutate.updateNodeAttribute("p1", "active", true));
    scene.renderFrame(1);
    expect(scene.pool.getDrawnSlot("p1")).toBe(slot);
    await scene.animationFrame();
    scene.renderFrame(16);

    expect(scene.pool.getSlot("p1")).toBe(slot);
    expect(scene.drawn("p1")?.slice(0, 3)).toEqual([20, 5, 0]);
  });

  it("lets the ghost of a node that came back hidden finish and go, a couple of frames late at most", async () => {
    const brain = star(3);
    const scene = await mount(brain);
    await despawn(brain, ["p1"]);
    scene.renderFrame(16);
    scene.renderFrame(REMOVAL_FADE_MS - 17);

    // Back in the brain, but hidden: the projection never takes it in.
    act(() => brain.mutate.addNode("p1", { id: "p1", label: "p1", type: "Part", active: false }));
    scene.renderFrame(1);
    await scene.animationFrame();
    expect(scene.pool.getGhostCount()).toBe(1);

    for (let frames = 0; frames < RETURN_HOLD_FRAMES; frames += 1) scene.renderFrame(16);
    expect(scene.fades.isFadingNode("p1")).toBe(false);
    expect(scene.pool.getGhostCount()).toBe(0);
    expect(scene.drawn("p1")).toBeNull();
    // Nothing is held over once its link's fade is done too.
    scene.renderFrame(REMOVAL_LINK_FADE_MS);
    expect(scene.fades.hasFades()).toBe(false);
  });
});
