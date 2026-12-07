import { beforeEach, describe, expect, it } from "vitest";

import { useInteractivePathStore } from "./interactivePathStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";


/**
 * Regression guard: the interactive path gesture is pure UI state and must
 * NEVER inject nodes/edges into the graphology graph (the old
 * `__dummy_path_target__` / `__dummy_path_edge__` approach polluted physics,
 * raycasting, the instanced mesh, and graph counts).
 */
const nodeCount = (): number => {
  let n = 0;
  useGraphStore.getState().brain.graph.forEachNode(() => {
    n += 1;
  });
  return n;
};
const edgeCount = (): number => {
  let n = 0;
  useGraphStore.getState().brain.graph.forEachEdge(() => {
    n += 1;
  });
  return n;
};

describe("interactivePathStore", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain(), sourceIndex: new Map() });
    useInteractivePathStore.getState().deactivate();
  });

  it("activate sets gesture state without touching the graph", () => {
    expect(nodeCount()).toBe(0);
    expect(edgeCount()).toBe(0);

    useInteractivePathStore.getState().activate("node-1");

    const state = useInteractivePathStore.getState();
    expect(state.isActive).toBe(true);
    expect(state.startNodeId).toBe("node-1");

    // The graph must remain empty, no dummy node/edge injected.
    expect(nodeCount()).toBe(0);
    expect(edgeCount()).toBe(0);
    const graph = useGraphStore.getState().brain.graph;
    expect(graph.hasNode("__dummy_path_target__")).toBe(false);
    expect(graph.hasEdge("__dummy_path_edge__")).toBe(false);
  });

  it("deactivate resets gesture state and leaves the graph untouched", () => {
    useInteractivePathStore.getState().activate("node-1");
    useInteractivePathStore.getState().deactivate();

    const state = useInteractivePathStore.getState();
    expect(state.isActive).toBe(false);
    expect(state.startNodeId).toBeNull();

    expect(nodeCount()).toBe(0);
    expect(edgeCount()).toBe(0);
  });
});
