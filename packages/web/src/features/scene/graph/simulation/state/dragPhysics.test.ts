import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { heatDraggedNodes, holdsReleasedNodes, releaseDraggedNodes } from "./dragPhysics";
import { useSimulationStore } from "./simulationStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import type { SimulationBufferLayout } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { globalWorkerHandleRef } from "@/features/scene/graph/simulation/worker/workerHandle";

const layout = {
  generation: 7,
  nodeIds: ["a", "b", "c"],
  nodeIndexById: new Map([
    ["a", 0],
    ["b", 1],
    ["c", 2],
  ]),
} as unknown as SimulationBufferLayout;

describe("drag physics messages to the worker (#67)", () => {
  const post = vi.fn();

  beforeEach(() => {
    post.mockClear();
    globalWorkerHandleRef.current = { post, terminate: vi.fn() };
    useSimulationStore.setState({ simulationLayout: layout });
  });

  afterEach(() => {
    globalWorkerHandleRef.current = null;
    useSimulationStore.setState({ simulationLayout: null });
  });

  it("heats the dragged nodes by their layout index", () => {
    heatDraggedNodes(new Set(["c", "a", "missing"]));
    expect(post).toHaveBeenCalledWith({ type: "localHeat", generation: 7, sourceIndices: [2, 0] });
  });

  it("on release, lets the heat cool and hands each node its velocity", () => {
    releaseDraggedNodes(new Map([["b", { x: 3, y: -1, z: 0.5 }]]));
    expect(post.mock.calls.map(([message]) => message)).toEqual([
      { type: "localHeat", generation: 7, sourceIndices: [] },
      { type: "impulse", generation: 7, indices: [1], velocities: [3, -1, 0.5] },
    ]);
  });

  it("a release with no velocity only cools the heat", () => {
    releaseDraggedNodes(new Map());
    expect(post.mock.calls.map(([message]) => message)).toEqual([
      { type: "localHeat", generation: 7, sourceIndices: [] },
    ]);
  });

  it("does nothing before the simulation exists", () => {
    useSimulationStore.setState({ simulationLayout: null });
    heatDraggedNodes(["a"]);
    releaseDraggedNodes(new Map([["a", { x: 1, y: 0, z: 0 }]]));
    expect(post).not.toHaveBeenCalled();
  });

  const brainWith = (properties: Record<string, unknown>) => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("a", { id: "a", label: "a", active: true, properties });
    return brain;
  };

  it("holds a released node in every layout but Real places, where it springs back (#109)", () => {
    const layoutMode = useSimulationStore.getState().layoutMode;
    const brain = useGraphStore.getState().brain;
    useGraphStore.setState({ brain: brainWith({ position: [1, 2, 3] }) });
    for (const mode of ["force", "cluster", "tree", "radial"] as const) {
      useSimulationStore.setState({ layoutMode: mode });
      expect(holdsReleasedNodes()).toBe(true);
    }
    useSimulationStore.setState({ layoutMode: "placed" });
    expect(holdsReleasedNodes()).toBe(false);
    useSimulationStore.setState({ layoutMode });
    useGraphStore.setState({ brain });
  });

  it("holds it in Real places with nothing to place, which lays out like Force (#185)", () => {
    const layoutMode = useSimulationStore.getState().layoutMode;
    const brain = useGraphStore.getState().brain;
    useGraphStore.setState({ brain: brainWith({}) });
    useSimulationStore.setState({ layoutMode: "placed" });
    expect(holdsReleasedNodes()).toBe(true);
    useSimulationStore.setState({ layoutMode });
    useGraphStore.setState({ brain });
  });
});
