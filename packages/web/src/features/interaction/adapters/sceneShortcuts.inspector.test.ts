// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SCENE_SHORTCUTS, dispatchSceneShortcuts } from "./sceneShortcuts";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { useDockStore } from "@/features/scene/dock/dockStore";
import { INSPECTOR_PANEL_ID } from "@/features/shell/inspector/openInspector";

/** Before the dock is ready an open waits in `pending`, which is what these read. */
const resetDock = () => useDockStore.setState({ api: null, panels: [], openPanelIds: [], visiblePanelIds: [], pending: [] });

const key = (k: string) => new KeyboardEvent("keydown", { key: k, cancelable: true });

describe("I and P (#86: the inspector's keys)", () => {
  beforeEach(() => {
    resetDock();
    useSelectionStore.getState().clear("all");
    useNamedQueryStore.getState().clear();
    // K1 fix round 2: both gates read `getActiveSelectedIds`, so a selected
    // id must be a real, active node in the graph store to count.
    const brain = createGraphologyBrain();
    brain.mutate.addNode("ada", { id: "ada", label: "ada", type: "Node", active: true });
    brain.mutate.addNode("babbage", { id: "babbage", label: "babbage", type: "Node", active: true });
    useGraphStore.setState({ brain });
  });
  afterEach(() => {
    useSelectionStore.getState().clear("all");
    useInteractivePathStore.getState().deactivate();
    resetDock();
  });

  it("lists both in the keyboard map, under Select and explore", () => {
    const rows = SCENE_SHORTCUTS.filter((row) => row.keys === "I" || row.keys === "P");
    expect(rows.map((row) => [row.keys, row.group])).toEqual([
      ["I", "Select and explore"],
      ["P", "Select and explore"],
    ]);
  });

  it("I opens the inspector for a selection, and does nothing without one", () => {
    dispatchSceneShortcuts(key("i"), "dom-action");
    expect(useDockStore.getState().pending).toEqual([]);

    useSelectionStore.getState().applyNodes(new Set(["ada"]), "replace");
    dispatchSceneShortcuts(key("i"), "dom-action");
    expect(useDockStore.getState().pending).toEqual([INSPECTOR_PANEL_ID]);
  });

  it("P starts a path from the one selected node", () => {
    useSelectionStore.getState().applyNodes(new Set(["ada"]), "replace");
    dispatchSceneShortcuts(key("p"), "engine-intent");
    expect(useInteractivePathStore.getState().isActive).toBe(true);
    expect(useInteractivePathStore.getState().startNodeId).toBe("ada");
  });

  it("P with several selected makes a path Query through them instead of starting the gesture", () => {
    useGraphStore.getState().brain.mutate.addEdge("ada-babbage", "ada", "babbage", {
      id: "ada-babbage",
      source: "ada",
      target: "babbage",
      type: "knew",
      active: true,
    });
    useSelectionStore.getState().applyNodes(new Set(["ada", "babbage"]), "replace");
    dispatchSceneShortcuts(key("p"), "engine-intent");
    expect(useInteractivePathStore.getState().isActive).toBe(false);
    const paths = useNamedQueryStore.getState().queries.filter((query) => query.id.startsWith("path:"));
    expect(paths.map((query) => query.label)).toEqual(["Path: ada → babbage"]);
  });
});

describe("E (066, 067: a file of a folder's Dataset says Expand)", () => {
  it("names both words the node menu shows for it: Load from source, and Expand on a file", () => {
    const row = SCENE_SHORTCUTS.find((shortcut) => shortcut.id === "expand-selected")!;
    expect(row.keys).toBe("E");
    expect(row.label).toBe("Load the selected nodes from source, or Expand the selected files");
  });
});
