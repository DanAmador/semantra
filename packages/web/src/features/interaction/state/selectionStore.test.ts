import { beforeEach, describe, expect, it } from "vitest";

import {
  collectActiveEdges,
  collectActiveNodes,
  getActiveNodeIds,
  useSelectionStore,
} from "./selectionStore";

const reset = () =>
  useSelectionStore.setState({
    nodes: new Set<string>(),
    edges: new Set<string>(),
    inspectedNodeId: null,
    dragNodes: new Set<string>(),
  });

describe("selectionStore (ephemeral active set)", () => {
  beforeEach(reset);

  it("applyNodes replace/add/remove mutates the node set", () => {
    const s = useSelectionStore.getState();
    s.applyNodes(new Set(["a"]), "replace");
    s.applyNodes(new Set(["b"]), "add");
    expect([...getActiveNodeIds()].sort()).toEqual(["a", "b"]);
    s.applyNodes(new Set(["a"]), "remove");
    expect([...getActiveNodeIds()]).toEqual(["b"]);
  });

  it("the active node union folds in the inspected node and drag-affected nodes", () => {
    const s = useSelectionStore.getState();
    s.applyNodes(new Set(["clicked"]), "replace");
    s.setInspectedNodeId("inspected");
    s.setDragNodes(new Set(["dragged"]));
    expect([...collectActiveNodes(useSelectionStore.getState())].sort()).toEqual([
      "clicked",
      "dragged",
      "inspected",
    ]);
  });

  it("clearDragNodes drops drag-affected nodes from the union but keeps clicks", () => {
    const s = useSelectionStore.getState();
    s.applyNodes(new Set(["clicked"]), "replace");
    s.setDragNodes(new Set(["dragged"]));
    s.clearDragNodes();
    expect([...getActiveNodeIds()]).toEqual(["clicked"]);
  });

  it("edges are click-only — no inspected/drag contribution", () => {
    const s = useSelectionStore.getState();
    s.applyEdges(new Set(["e1"]), "replace");
    s.setInspectedNodeId("inspected");
    s.setDragNodes(new Set(["dragged"]));
    expect([...collectActiveEdges(useSelectionStore.getState())]).toEqual(["e1"]);
  });

  it("clear('all') empties nodes and edges", () => {
    const s = useSelectionStore.getState();
    s.applyNodes(new Set(["a"]), "replace");
    s.applyEdges(new Set(["e1"]), "replace");
    s.clear();
    expect(getActiveNodeIds().size).toBe(0);
    expect(collectActiveEdges(useSelectionStore.getState()).size).toBe(0);
  });

  // K1: a node that leaves the scene (Hide, an undo, a dropped dataset) must
  // stop counting as selected, wherever the store learns that — not only the
  // `H` shortcut's own call site.
  describe("pruneMissingNodes (K1: nodes that leave the scene stop being selected)", () => {
    it("drops a selected node the predicate rejects, keeps the rest — select 2, hide 1 (K1.1)", () => {
      const s = useSelectionStore.getState();
      s.applyNodes(new Set(["visible", "hidden"]), "replace");

      s.pruneMissingNodes((id) => id !== "hidden");

      expect([...getActiveNodeIds()]).toEqual(["visible"]);
    });

    it("empties the selection when its sole node is removed from the graph — undo (K1.2)", () => {
      const s = useSelectionStore.getState();
      s.applyNodes(new Set(["gone"]), "replace");

      s.pruneMissingNodes(() => false);

      expect(getActiveNodeIds().size).toBe(0);
    });

    it("clears a stale inspectedNodeId whose node the predicate rejects", () => {
      const s = useSelectionStore.getState();
      s.applyNodes(new Set(["gone"]), "replace");
      s.setInspectedNodeId("gone");

      s.pruneMissingNodes(() => false);

      expect(useSelectionStore.getState().inspectedNodeId).toBeNull();
    });

    it("keeps a merely-dimmed (still active) node selected (K1.4)", () => {
      const s = useSelectionStore.getState();
      s.applyNodes(new Set(["dimmed"]), "replace");
      s.setInspectedNodeId("dimmed");

      // The predicate only rejects ids that are actually gone/inactive; a
      // dimmed-but-active node passes it, same as `isEntityActive` would.
      s.pruneMissingNodes(() => true);

      expect([...getActiveNodeIds()]).toContain("dimmed");
      expect(useSelectionStore.getState().inspectedNodeId).toBe("dimmed");
    });

    it("is a no-op (same references) when nothing needs pruning", () => {
      const s = useSelectionStore.getState();
      s.applyNodes(new Set(["a", "b"]), "replace");
      const nodesBefore = useSelectionStore.getState().nodes;

      s.pruneMissingNodes(() => true);

      expect(useSelectionStore.getState().nodes).toBe(nodesBefore);
    });
  });

  // K1.3: `clear()` also resets `inspectedNodeId`, so a stale inspected node
  // can't survive a full clear (the source-level fix S4's re-review proposed,
  // instead of the floating shell's right dock resetting it after the fact).
  describe("clear() and inspectedNodeId (K1.3)", () => {
    it("clear() (default 'all') resets inspectedNodeId", () => {
      const s = useSelectionStore.getState();
      s.applyNodes(new Set(["a"]), "replace");
      s.setInspectedNodeId("a");

      s.clear();

      expect(useSelectionStore.getState().inspectedNodeId).toBeNull();
    });

    it("clear('nodes') resets inspectedNodeId", () => {
      const s = useSelectionStore.getState();
      s.applyNodes(new Set(["a"]), "replace");
      s.setInspectedNodeId("a");

      s.clear("nodes");

      expect(useSelectionStore.getState().inspectedNodeId).toBeNull();
    });

    it("clear('edges') leaves inspectedNodeId alone — it names a node, not an edge", () => {
      const s = useSelectionStore.getState();
      s.applyNodes(new Set(["a"]), "replace");
      s.setInspectedNodeId("a");

      s.clear("edges");

      expect(useSelectionStore.getState().inspectedNodeId).toBe("a");
    });
  });
});
