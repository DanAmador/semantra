// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const inspected = vi.hoisted(() => ({ nodes: [] as { id: string }[] }));
vi.mock("@/features/scene/panels/modules/NodeDetails/useInspectedNodeDetails", () => ({
  useInspectedNodeDetails: () => ({ selectedNodes: inspected.nodes, activeNode: inspected.nodes[0] ?? null }),
}));

import { useSelectionChipState } from "./selectionChipState";

import { useDockStore } from "@/features/scene/dock/dockStore";

describe("useSelectionChipState", () => {
  beforeEach(() => {
    inspected.nodes = [];
    useDockStore.setState({ openPanelIds: [], visiblePanelIds: [] });
  });
  afterEach(() => {
    cleanup();
    inspected.nodes = [];
    useDockStore.setState({ openPanelIds: [], visiblePanelIds: [] });
  });

  it("shows while a node is selected and the Inspector is not visible", () => {
    inspected.nodes = [{ id: "ada" }, { id: "bob" }];
    const { result } = renderHook(() => useSelectionChipState());
    expect(result.current).toMatchObject({ show: true, selectedCount: 2 });
    expect(result.current.activeNode?.id).toBe("ada");
  });

  it("hides once the Inspector is visible, and shows again when it is open behind another tab", () => {
    inspected.nodes = [{ id: "ada" }];
    const { result } = renderHook(() => useSelectionChipState());

    act(() => useDockStore.setState({ openPanelIds: ["node-details"], visiblePanelIds: ["node-details"] }));
    expect(result.current.show).toBe(false);

    act(() => useDockStore.setState({ openPanelIds: ["node-details"], visiblePanelIds: [] }));
    expect(result.current.show).toBe(true);
  });

  it("hides with no selection", () => {
    const { result } = renderHook(() => useSelectionChipState());
    expect(result.current).toMatchObject({ show: false, activeNode: null, selectedCount: 0 });
  });
});
