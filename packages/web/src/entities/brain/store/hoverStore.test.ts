import { beforeEach, describe, expect, it } from "vitest";

import { useHoverStore } from "@/entities/brain/store";

describe("hoverStore", () => {
  beforeEach(() => {
    useHoverStore.setState({
      hoveredNodeIds: new Set(),
      hoveredEdgeKeys: new Set(),
    });
  });

  it("stores hovered edges without mutating graph-owned state", () => {
    useHoverStore.getState().setHoveredEdge("edge-1");

    expect(useHoverStore.getState().hoveredEdgeKeys).toEqual(new Set(["edge-1"]));
  });

  it("stores hovered nodes and replaces on default mode", () => {
    useHoverStore.getState().setHoveredNode("node-a");
    useHoverStore.getState().setHoveredNode("node-b");

    expect(useHoverStore.getState().hoveredNodeIds).toEqual(new Set(["node-b"]));
  });

  it("clearHovered clears both node and edge hover state", () => {
    useHoverStore.getState().setHoveredNode("node-a");
    useHoverStore.getState().setHoveredEdge("edge-1");

    useHoverStore.getState().clearHovered();

    expect(useHoverStore.getState().hoveredNodeIds).toEqual(new Set());
    expect(useHoverStore.getState().hoveredEdgeKeys).toEqual(new Set());
  });

  // The edge picker writes "no hovered edge" every frame the pointer is over the Scene, and the
  // derivation re-derives the whole graph on every hover notification: 30 ms a frame at 35k nodes.
  it("does not notify when a write leaves the hover as it was", () => {
    let notifications = 0;
    const unsubscribe = useHoverStore.subscribe(() => (notifications += 1));
    useHoverStore.getState().setHoveredEdge(null);
    useHoverStore.getState().setHoveredNode(null);
    useHoverStore.getState().setHighlightedEdges(null);
    useHoverStore.getState().setHoveredEdge("edge-1");
    useHoverStore.getState().setHoveredEdge("edge-1");
    useHoverStore.getState().setHoveredNode(new Set(["node-a", "node-b"]));
    useHoverStore.getState().setHoveredNode(new Set(["node-b", "node-a"]));
    useHoverStore.getState().setHoveredNode("node-a", "add");
    unsubscribe();
    expect(notifications).toBe(2);
  });
});
