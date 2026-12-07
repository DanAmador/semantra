import { beforeEach, describe, expect, it, vi } from "vitest";

import { assembleSuggestions } from "./assembleSuggestions";
import { paletteRowGroups } from "./paletteRowGroups";
import { RECENT_HEADING, RECENT_LIMIT, recentRows, useRecentNodesStore } from "./recentNodes";
import { sceneNodeIdOf, selectAndFocusNode } from "./sceneNodeRows";

import { resetTransientSceneState } from "@/entities/workspace/resetSceneState";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";

vi.mock("@/features/interaction/state/selectionActions", async () => {
  const store = await import("@/features/interaction/state/selectionStore");
  return { selectNode: (id: string, mode: "replace") => store.useSelectionStore.getState().applyNodes(new Set([id]), mode) };
});

const pick = (id: string) => useSelectionStore.getState().applyNodes(new Set([id]), "replace");
const ids = () => useRecentNodesStore.getState().ids;

beforeEach(() => {
  useRecentNodesStore.getState().clear();
  useSelectionStore.getState().clear("all");
});

describe("Recent nodes (#151)", () => {
  it("lists selected nodes newest first, without duplicates", () => {
    pick("a");
    pick("b");
    pick("c");
    pick("a");
    expect(ids()).toEqual(["a", "c", "b"]);
  });

  it("keeps the last 30", () => {
    for (let i = 0; i < 35; i++) pick(`n${i}`);
    expect(ids()).toHaveLength(RECENT_LIMIT);
    expect(ids()[0]).toBe("n34");
    expect(ids()).not.toContain("n4");
  });

  it("resets with the Workspace", () => {
    pick("a");
    resetTransientSceneState();
    expect(ids()).toEqual([]);
  });

  it("rows skip a node that is gone, and lead the empty query under Recent", () => {
    const entities = [{ id: "a", label: "A" }, { id: "b", label: "B" }];
    expect(recentRows(["b", "gone", "a"], entities, () => true).map(sceneNodeIdOf)).toEqual(["b", "a"]);
    expect(recentRows(["b", "a"], entities, (id) => id !== "b").map(sceneNodeIdOf)).toEqual(["a"]);
    const rows = recentRows(["b", "a"], entities, () => true);
    expect(paletteRowGroups(rows, undefined, RECENT_HEADING)[0]).toMatchObject({ heading: "Recent" });
  });

  it("assembles Recent rows ahead of the templates on an empty query", () => {
    const out = assembleSuggestions({
      query: "",
      queryContext: { entities: [{ id: "a", label: "A" }] },
      recentIds: ["a"],
    } as unknown as Parameters<typeof assembleSuggestions>[0]);
    expect(sceneNodeIdOf(out[0]!)).toBe("a");
  });

  it("picking a Recent row selects and frames the node", () => {
    const dispatch = vi.spyOn(useInteractionHubStore.getState(), "dispatchIntent");
    const [row] = recentRows(["a"], [{ id: "a", label: "A" }], () => true);
    selectAndFocusNode(sceneNodeIdOf(row!));
    expect([...useSelectionStore.getState().nodes]).toEqual(["a"]);
    expect(dispatch).toHaveBeenCalledWith({ type: "cameraFocus", mode: "manual", target: { type: "node", id: "a" } });
  });
});
