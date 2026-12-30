import { beforeEach, describe, expect, it, vi } from "vitest";

import "@/entities/query/lib/connectors"; // Boot-time connector registration (WS-N C-4)
import { PathGestureHandler } from "./PathGestureHandler";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import type { AllIntents } from "@/features/interaction/intents";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { useTerritoryHoverStore } from "@/features/scene/graph/view/Graph/Territories/territoryHoverStore";

vi.mock("@/entities/query/command/runQueryCommand", () => ({
  runQueryCommand: vi.fn(),
}));

describe("PathGestureHandler", () => {
  let handler: PathGestureHandler;

  // Helper to create fully typed mock intents
  const makeIntent = <T extends string>(type: T, extra: Record<string, unknown> = {}): AllIntents => {
    return {
      type,
      pointer: 1,
      target: { type: "canvas" as const, id: null },
      timestamp: Date.now(),
      modifiers: { shift: false, ctrl: false, alt: false, meta: false },
      ...extra,
    } as unknown as AllIntents;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    useGraphStore.setState({ brain: createGraphologyBrain(), sourceIndex: new Map() });
    useInteractivePathStore.getState().deactivate();
    useSceneDataSourceStore.setState({ attachedSources: new Map() });
    useNamedQueryStore.setState({ queries: [] });
    useTerritoryHoverStore.getState().setHover(null);
    
    // Command Palette mock
    useCommandPaletteStore.setState({
      isOpen: false,
      mode: null,
      pathSeed: undefined,
    });
    
    handler = new PathGestureHandler(() => true);
  });

  it("canHandle returns false when interactive path is not active", () => {
    expect(useInteractivePathStore.getState().isActive).toBe(false);
    
    const intent = makeIntent("clear", { source: "pointer" });
    
    expect(handler.canHandle(intent)).toBe(false);
  });

  it("canHandle returns true for clear/contextMenu when active", () => {
    useInteractivePathStore.getState().activate("node-1");
    expect(useInteractivePathStore.getState().isActive).toBe(true);

    expect(handler.canHandle(makeIntent("clear", { source: "pointer" }))).toBe(true);
    expect(handler.canHandle(makeIntent("contextMenu", { screenPosition: { x: 0, y: 0 } }))).toBe(true);
  });

  it("handle clear intent from keyboard (Escape) cancels quietly", () => {
    useInteractivePathStore.getState().activate("node-1");

    const handled = handler.handle(
      makeIntent("clear", { source: "keyboard" })
    );

    expect(handled).toBe(true);
    expect(useInteractivePathStore.getState().isActive).toBe(false);
    expect(useInteractivePathStore.getState().startNodeId).toBeNull();
    
    // Command palette must not open or change
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    expect(useCommandPaletteStore.getState().pathSeed).toBeUndefined();
  });

  it("handle clear intent from pointer (canvas background) changes nothing and keeps waiting", () => {
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("node-1", { id: "node-1", label: "Node 1" });

    useInteractivePathStore.getState().activate("node-1");

    const handled = handler.handle(
      makeIntent("clear", { source: "pointer" })
    );

    expect(handled).toBe(true);
    expect(useInteractivePathStore.getState().isActive).toBe(true);
    expect(useInteractivePathStore.getState().startNodeId).toBe("node-1");

    // Command palette must not open
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    expect(useCommandPaletteStore.getState().pathSeed).toBeUndefined();

    // Escape still leaves path mode
    const escaped = handler.handle(makeIntent("clear", { source: "keyboard" }));
    expect(escaped).toBe(true);
    expect(useInteractivePathStore.getState().isActive).toBe(false);
  });

  it("handle clear intent from pointer while waiting for start node keeps waiting; Escape cancels", () => {
    useInteractivePathStore.getState().activate(null);

    const handled = handler.handle(makeIntent("clear", { source: "pointer" }));
    expect(handled).toBe(true);
    expect(useInteractivePathStore.getState().isActive).toBe(true);
    expect(useInteractivePathStore.getState().startNodeId).toBeNull();

    const escaped = handler.handle(makeIntent("clear", { source: "keyboard" }));
    expect(escaped).toBe(true);
    expect(useInteractivePathStore.getState().isActive).toBe(false);
  });

  it("handle contextMenu intent (right click) cancels quietly", () => {
    useInteractivePathStore.getState().activate("node-1");

    const handled = handler.handle(
      makeIntent("contextMenu", { screenPosition: { x: 100, y: 100 } })
    );

    expect(handled).toBe(true);
    expect(useInteractivePathStore.getState().isActive).toBe(false);
    expect(useInteractivePathStore.getState().startNodeId).toBeNull();
    
    // Command palette must not open or change
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });

  it("handle clicking target node commits local path query", () => {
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

    useInteractivePathStore.getState().activate("node-1");

    const handled = handler.handle(
      makeIntent("selectEnd", {
        target: { type: "node" as const, id: "node-2" },
        wasDrag: false,
      })
    );

    expect(handled).toBe(true);
    expect(useInteractivePathStore.getState().isActive).toBe(false);
    expect(runQueryCommand).not.toHaveBeenCalled();

    const queries = useNamedQueryStore.getState().queries;
    const pathQuery = queries.find(
      (q) => q.producer.kind === "pipeline" && q.producer.source.kind === "path"
    );
    expect(pathQuery).toBeDefined();
    expect(pathQuery?.label).toBe("Path: Node 1 → Node 2");
  });

  it("handle clear intent over territory group commits path to group", () => {
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("node-1", { id: "node-1", label: "Node 1" });
    brain.mutate.addNode("node-2", { id: "node-2", label: "Node 2" });

    useInteractivePathStore.getState().activate("node-1");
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

    const handled = handler.handle(
      makeIntent("clear", { source: "pointer" })
    );

    expect(handled).toBe(true);
    expect(useInteractivePathStore.getState().isActive).toBe(false);

    const queries = useNamedQueryStore.getState().queries;
    const pathQuery = queries.find(
      (q) => q.producer.kind === "pipeline" && q.producer.source.kind === "path"
    );
    expect(pathQuery).toBeDefined();
    expect(pathQuery?.label).toBe("Path: Node 1 → Group 1");
  });

  it("handle starting with null startNodeId sets start node on first pick", () => {
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("node-1", { id: "node-1", label: "Node 1" });

    useInteractivePathStore.getState().activate(null);
    expect(useInteractivePathStore.getState().isActive).toBe(true);
    expect(useInteractivePathStore.getState().startNodeId).toBeNull();

    const handled = handler.handle(
      makeIntent("selectEnd", {
        target: { type: "node" as const, id: "node-1" },
        wasDrag: false,
      })
    );

    expect(handled).toBe(true);
    expect(useInteractivePathStore.getState().isActive).toBe(true);
    expect(useInteractivePathStore.getState().startNodeId).toBe("node-1");
  });
});
