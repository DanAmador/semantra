// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

import "@/entities/query/lib/connectors"; // Boot-time connector registration (WS-N C-4)
import {
  armCanvasSelectionTool,
  beginNodePathGesture,
  holdLongPressedNode,
  PATH_DRAG_OFF_PX,
  resolvePathGestureRelease,
} from "./longPressGrammar";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { PathGestureHandler } from "@/features/interaction/handlers/PathGestureHandler";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { useSelectionToolStore } from "@/features/interaction/state/selectionToolStore";
import { useTerritoryHoverStore } from "@/features/scene/graph/view/Graph/Territories/territoryHoverStore";

vi.mock("@/entities/query/command/runQueryCommand", () => ({
  runQueryCommand: vi.fn(),
}));

const setHovered = (ids: string[]) => {
  useHoverStore.setState({ hoveredNodeIds: new Set(ids) });
};

const fireWindowPointerUp = (pointerId = 1) => {
  window.dispatchEvent(new PointerEvent("pointerup", { pointerId }));
};

describe("longPressGrammar (M-R6 branches b + c)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGraphStore.setState({ brain: createGraphologyBrain(), sourceIndex: new Map() });
    useInteractivePathStore.getState().deactivate();
    useSelectionToolStore.getState().exitTool();
    useSceneDataSourceStore.setState({ attachedSources: new Map() });
    useNamedQueryStore.setState({ queries: [] });
    useTerritoryHoverStore.getState().setHover(null);
    setHovered([]);
    useCommandPaletteStore.setState({ isOpen: false, mode: null, pathSeed: undefined });

    // The path branch feeds intents into the existing PathGestureHandler.
    useInteractionHubStore.getState().registerHandler(
      "pathGesture",
      new PathGestureHandler(() => true)
    );
  });

  // --- Branch (c) -----------------------------------------------------------

  it("armCanvasSelectionTool arms the marquee selection tool", () => {
    armCanvasSelectionTool();
    const tool = useSelectionToolStore.getState();
    expect(tool.tool).toBe("select");
    expect(tool.marquee).toBe(true);
  });

  // --- Branch (b): activation ----------------------------------------------

  it("beginNodePathGesture activates the interactive path store", () => {
    beginNodePathGesture("node-1", 1);
    expect(useInteractivePathStore.getState().isActive).toBe(true);
    expect(useInteractivePathStore.getState().startNodeId).toBe("node-1");
  });

  // --- Branch (b): commit (release on another node) -------------------------

  it("release over another node commits the path query", () => {
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("node-1", {
      id: "node-1",
      label: "Node 1",
      properties: { wikidataId: "Q1", sourceId: "src-1" },
    });
    brain.mutate.addNode("node-2", {
      id: "node-2",
      label: "Node 2",
      properties: { wikidataId: "Q2", sourceId: "src-1" },
    });

    beginNodePathGesture("node-1", 1);
    setHovered(["node-2"]);
    fireWindowPointerUp();

    expect(useInteractivePathStore.getState().isActive).toBe(false);
    const queries = useNamedQueryStore.getState().queries;
    const pathQuery = queries.find(
      (q) => q.producer.kind === "pipeline" && q.producer.source.kind === "path"
    );
    expect(pathQuery).toBeDefined();
    expect(pathQuery?.label).toBe("Path: Node 1 → Node 2");
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  // --- Branch (b): missed release (release on background) -------------------

  it("release over background keeps the path tool waiting without opening the palette", () => {
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("node-1", { id: "node-1", label: "Node 1" });

    beginNodePathGesture("node-1", 1);
    setHovered([]); // background
    fireWindowPointerUp();

    expect(useInteractivePathStore.getState().isActive).toBe(true);
    expect(useInteractivePathStore.getState().startNodeId).toBe("node-1");
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  // --- Branch (b): cancel-on-start -----------------------------------------

  it("release back on the start node cancels quietly", () => {
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("node-1", { id: "node-1", label: "Node 1" });

    beginNodePathGesture("node-1", 1);
    setHovered(["node-1"]); // released on the start node itself
    fireWindowPointerUp();

    expect(useInteractivePathStore.getState().isActive).toBe(false);
    // No commit, no palette, a pure cancel.
    expect(runQueryCommand).not.toHaveBeenCalled();
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });

  it("a foreign-pointerId pointerup is ignored; only the initiating pointer resolves", () => {
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("node-1", {
      id: "node-1",
      label: "Node 1",
      properties: { wikidataId: "Q1", sourceId: "src-1" },
    });
    brain.mutate.addNode("node-2", {
      id: "node-2",
      label: "Node 2",
      properties: { wikidataId: "Q2", sourceId: "src-1" },
    });

    beginNodePathGesture("node-1", 1);
    setHovered(["node-2"]);

    // A SECOND finger lifts first; must NOT resolve/commit the gesture.
    fireWindowPointerUp(2);
    expect(useInteractivePathStore.getState().isActive).toBe(true);
    expect(runQueryCommand).not.toHaveBeenCalled();

    // The drawing finger lifts, now it resolves and commits.
    fireWindowPointerUp(1);
    expect(useInteractivePathStore.getState().isActive).toBe(false);
    const queries = useNamedQueryStore.getState().queries;
    const pathQuery = queries.find(
      (q) => q.producer.kind === "pipeline" && q.producer.source.kind === "path"
    );
    expect(pathQuery).toBeDefined();
    expect(pathQuery?.label).toBe("Path: Node 1 → Node 2");
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  it("release over a territory commits the path query to the group", () => {
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("node-1", { id: "node-1", label: "Node 1" });
    brain.mutate.addNode("node-2", { id: "node-2", label: "Node 2" });

    beginNodePathGesture("node-1", 1);
    setHovered([]);
    useTerritoryHoverStore.getState().setHover({
      groupKey: "grp-1",
      color: "#ff0000",
      card: { title: "Group 1", subtitle: "" } as any,
      group: {
        groupingQueryId: "q-group",
        groupId: "grp-1",
        name: "Group 1",
        memberIds: ["node-2"],
        structural: false,
      },
      clientX: 50,
      clientY: 50,
    });
    fireWindowPointerUp();

    expect(useInteractivePathStore.getState().isActive).toBe(false);
    const queries = useNamedQueryStore.getState().queries;
    const pathQuery = queries.find(
      (q) => q.producer.kind === "pipeline" && q.producer.source.kind === "path"
    );
    expect(pathQuery).toBeDefined();
    expect(pathQuery?.label).toBe("Path: Node 1 → Group 1");
  });

  it("a foreign-pointerId pointercancel is ignored; the matching one cancels", () => {
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("node-1", { id: "node-1", label: "Node 1" });

    beginNodePathGesture("node-1", 1);

    // A second finger's cancel must NOT tear down the gesture.
    window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 2 }));
    expect(useInteractivePathStore.getState().isActive).toBe(true);

    // The initiating pointer's cancel deactivates without committing.
    window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1 }));
    expect(useInteractivePathStore.getState().isActive).toBe(false);
    expect(runQueryCommand).not.toHaveBeenCalled();
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });

  // --- Idempotency ----------------------------------------------------------

  it("resolvePathGestureRelease no-ops once the gesture is already resolved", () => {
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("node-1", { id: "node-1", label: "Node 1" });
    brain.mutate.addNode("node-2", { id: "node-2", label: "Node 2" });

    beginNodePathGesture("node-1", 1);
    setHovered(["node-2"]);
    fireWindowPointerUp(); // resolves + deactivates

    expect(useInteractivePathStore.getState().isActive).toBe(false);
    const pathQueries = () =>
      useNamedQueryStore.getState().queries.filter(
        (q) => q.producer.kind === "pipeline" && q.producer.source.kind === "path",
      );
    expect(pathQueries()).toHaveLength(1);

    // A stray second release must not commit another path.
    resolvePathGestureRelease();
    expect(pathQueries()).toHaveLength(1);
    expect(useInteractivePathStore.getState().isActive).toBe(false);
  });
});

describe("holdLongPressedNode (a finger on a node it long-pressed)", () => {
  beforeEach(() => {
    useInteractivePathStore.getState().deactivate();
  });

  const move = (x: number, pointerId = 4) =>
    window.dispatchEvent(new PointerEvent("pointermove", { pointerId, clientX: x, clientY: 100 }));

  it("draws a path from the node once the finger moves off it, and tells the press", () => {
    const onDragOff = vi.fn();
    holdLongPressedNode("n1", 4, { x: 100, y: 100 }, onDragOff);

    move(100 + PATH_DRAG_OFF_PX - 2);
    expect(useInteractivePathStore.getState().isActive).toBe(false);
    move(100 + PATH_DRAG_OFF_PX + 2);
    expect(useInteractivePathStore.getState().startNodeId).toBe("n1");
    expect(onDragOff).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 4 }));
  });

  it("draws nothing for a finger lifted in place, or for another finger's move", () => {
    const onDragOff = vi.fn();
    holdLongPressedNode("n1", 4, { x: 100, y: 100 }, onDragOff);

    move(300, 9);
    fireWindowPointerUp(4);
    move(300, 4);
    expect(useInteractivePathStore.getState().isActive).toBe(false);
    expect(onDragOff).not.toHaveBeenCalled();
  });
});
