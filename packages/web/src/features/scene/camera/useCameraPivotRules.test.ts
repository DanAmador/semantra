import { afterEach, describe, expect, it } from "vitest";

import type { SimulationBufferLayout } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { useSimulationStore } from "@/features/scene/graph/simulation/state/simulationStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";

import { selectionCentroid } from "./useCameraPivotRules";

const layout = {
  generation: 1,
  nodeIds: ["A", "B"],
  nodeIndexById: new Map([
    ["A", 0],
    ["B", 1],
  ]),
  // stride 4 (x, y, z, w); A sits at (10, 0, 0), B far away at (500, 500, 500).
  positions: new Float32Array([10, 0, 0, 0, 500, 500, 500, 0]),
} as unknown as SimulationBufferLayout;

describe("I1. selectionCentroid pivots on the click/marquee selection only", () => {
  afterEach(() => {
    useSimulationStore.setState({ simulationLayout: null });
    useSelectionStore.setState({
      nodes: new Set(),
      edges: new Set(),
      inspectedNodeId: null,
      dragNodes: new Set(),
    });
  });

  it("node B inspected, node A clicked -> pivot is A's position, not the two averaged", () => {
    useSimulationStore.setState({ simulationLayout: layout });
    useSelectionStore.setState({
      nodes: new Set(["A"]),
      inspectedNodeId: "B",
    });

    expect(selectionCentroid()).toEqual({ x: 10, y: 0, z: 0 });
  });

  it("no click/marquee selection -> null, even with a node inspected", () => {
    useSimulationStore.setState({ simulationLayout: layout });
    useSelectionStore.setState({
      nodes: new Set(),
      inspectedNodeId: "B",
    });

    expect(selectionCentroid()).toBeNull();
  });

  it("a plain multi-node click selection still averages", () => {
    useSimulationStore.setState({ simulationLayout: layout });
    useSelectionStore.setState({
      nodes: new Set(["A", "B"]),
      inspectedNodeId: null,
    });

    expect(selectionCentroid()).toEqual({ x: 255, y: 250, z: 250 });
  });
});
