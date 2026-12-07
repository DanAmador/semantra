// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import {
  getActiveSelectedIds,
  getSelectedNodeIds,
  isGraphNodeActive,
  useActiveSelectedIds,
} from "./selectedIds";
import { useSelectionStore } from "./selectionStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";

describe("isGraphNodeActive (pure predicate)", () => {
  it("rejects a node the graph doesn't have", () => {
    expect(isGraphNodeActive("gone", () => undefined)).toBe(false);
  });

  it("rejects a node painted inactive (Hide, out of the current Block, awaiting a fetch)", () => {
    expect(isGraphNodeActive("hidden", () => ({ active: false }))).toBe(false);
  });

  it("accepts a merely-dimmed (still active) node", () => {
    expect(isGraphNodeActive("dimmed", () => ({ active: true, isDimmed: true }))).toBe(true);
  });

  it("defaults active to true when the attribute is absent", () => {
    expect(isGraphNodeActive("plain", () => ({}))).toBe(true);
  });
});

describe("getActiveSelectedIds / useActiveSelectedIds", () => {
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

  it("excludes a hidden node but keeps it in the raw selection (K1 fix round 2, test 1)", () => {
    useSelectionStore.getState().applyNodes(new Set(["visible", "hidden"]), "replace");
    brainInstance.mutate.updateNode("hidden", { active: false });

    expect([...getSelectedNodeIds()].sort()).toEqual(["hidden", "visible"]); // raw: unchanged
    expect([...getActiveSelectedIds()]).toEqual(["visible"]); // active-only: filtered
  });

  it("brings it back once unhidden, with no re-selection needed (test 2)", () => {
    useSelectionStore.getState().applyNodes(new Set(["visible", "hidden"]), "replace");
    brainInstance.mutate.updateNode("hidden", { active: false });
    brainInstance.mutate.updateNode("hidden", { active: true });

    expect([...getActiveSelectedIds()].sort()).toEqual(["hidden", "visible"]);
  });

  it("keeps a merely-dimmed (still active) node in the active selection (test 5)", () => {
    useSelectionStore.getState().applyNodes(new Set(["visible"]), "replace");
    brainInstance.mutate.updateNode("visible", { isDimmed: true } as never);

    expect([...getActiveSelectedIds()]).toEqual(["visible"]);
  });

  it("excludes a node the graph no longer has at all", () => {
    useSelectionStore.getState().applyNodes(new Set(["visible"]), "replace");
    brainInstance.mutate.dropNode("visible");

    expect([...getActiveSelectedIds()]).toEqual([]);
  });

  it("useActiveSelectedIds re-renders on a selection change and reflects current graph state", () => {
    brainInstance.mutate.updateNode("hidden", { active: false });
    useSelectionStore.getState().applyNodes(new Set(["visible", "hidden"]), "replace");

    const { result, rerender } = renderHook(() => useActiveSelectedIds());
    expect([...result.current]).toEqual(["visible"]);

    useSelectionStore.getState().applyNodes(new Set(["visible", "hidden"]), "remove");
    rerender();
    expect(result.current.size).toBe(0);
  });
});
