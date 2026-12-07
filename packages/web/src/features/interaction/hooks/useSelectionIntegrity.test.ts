// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSelectionIntegrity } from "./useSelectionIntegrity";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";

/**
 * K1 fix round 2 (controller ruling, superseding the round-1 grace-window
 * timer): pruning only happens on a genuine `nodeDropped`/`cleared` — never
 * on `activeChanged`. A merely-inactive node (Hide, out of the current
 * timeline Block, awaiting a fetch) stays in `selectionStore.nodes`
 * indefinitely; there is no window to outlast because there is no window.
 * `getActiveSelectedIds`/`useActiveSelectedIds` (`selectedIds.test.ts`) is
 * what filters it out for consumers that act on the selection.
 */
describe("useSelectionIntegrity (K1: the selection follows the graph's EXISTENCE only)", () => {
  let brainInstance: ReturnType<typeof createGraphologyBrain>;

  beforeEach(() => {
    brainInstance = createGraphologyBrain();
    useGraphStore.setState({ brain: brainInstance });
    useSelectionStore.setState({
      nodes: new Set<string>(),
      edges: new Set<string>(),
      inspectedNodeId: null,
      dragNodes: new Set<string>(),
    });
    brainInstance.mutate.addNode("visible", { id: "visible", label: "Visible", type: "Node", active: true });
    brainInstance.mutate.addNode("hidden", { id: "hidden", label: "Hidden", type: "Node", active: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does NOT prune a node that is merely deactivated (Hide, an out-of-Block query)", () => {
    renderHook(() => useSelectionIntegrity());
    useSelectionStore.getState().applyNodes(new Set(["visible", "hidden"]), "replace");

    act(() => {
      brainInstance.mutate.updateNode("hidden", { active: false });
    });

    expect([...useSelectionStore.getState().nodes].sort()).toEqual(["hidden", "visible"]);
  });

  // Test 3: a Block-switch-shaped sequence where the reactivating step needs
  // a real connector fetch (seconds to ~30s live) rather than a cheap cached
  // respawn — exactly the case the round-1 300ms grace window could not
  // survive. Fake time stands in for the fetch; nothing here times a prune,
  // so however long the gap, the node is never touched.
  it("keeps the selection through a long deactivate-then-reactivate gap standing in for a live fetch", async () => {
    vi.useFakeTimers();
    try {
      renderHook(() => useSelectionIntegrity());
      useSelectionStore.getState().applyNodes(new Set(["hidden"]), "replace");

      await act(async () => {
        brainInstance.mutate.updateNode("hidden", { active: false }); // goToBlock shrink
        await vi.advanceTimersByTimeAsync(5000); // stands in for a live retryNamedQuery fetch
        brainInstance.mutate.updateNode("hidden", { active: true }); // goToBlock grow, once it lands
      });

      expect([...useSelectionStore.getState().nodes]).toEqual(["hidden"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a merely-dimmed (still active) node selected", () => {
    renderHook(() => useSelectionIntegrity());
    useSelectionStore.getState().applyNodes(new Set(["visible"]), "replace");

    act(() => {
      brainInstance.mutate.updateNode("visible", { isDimmed: true } as never);
    });

    expect([...useSelectionStore.getState().nodes]).toEqual(["visible"]);
  });

  it("prunes a node once it is genuinely dropped from the graph (an undo, a removed query)", () => {
    renderHook(() => useSelectionIntegrity());
    useSelectionStore.getState().applyNodes(new Set(["hidden"]), "replace");
    useSelectionStore.getState().setInspectedNodeId("hidden");

    act(() => {
      brainInstance.mutate.dropNode("hidden");
    });

    expect(useSelectionStore.getState().nodes.size).toBe(0);
    expect(useSelectionStore.getState().inspectedNodeId).toBeNull();
  });

  it("prunes the whole selection on a graph clear", () => {
    renderHook(() => useSelectionIntegrity());
    useSelectionStore.getState().applyNodes(new Set(["visible", "hidden"]), "replace");

    act(() => {
      brainInstance.mutate.clear();
    });

    expect(useSelectionStore.getState().nodes.size).toBe(0);
  });
});
