// @vitest-environment jsdom
import { readVault } from "@semantra/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A row's words, without the key hint beside them. */
const labelOf = (item: HTMLElement): string | null =>
  item.querySelector("[data-menu-label]")?.textContent ?? item.textContent;

import { CanvasContextMenu } from "./CanvasContextMenu";
import { NodeMenu } from "./NodeMenu";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import "@/entities/query/lib/connectors";
import { connectorForNode } from "@/entities/query/lib/connectorRuntime";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { IMPORTED_DATASET_PROPERTY } from "@/entities/query/lib/importedConnector/datasetGraph";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { registerFileOpener } from "@/entities/query/lib/importedConnector/fileNodes";
import { importedDatasetId, importedSceneId, type ImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { registerImportedNodeAction } from "@/entities/query/lib/importedConnector/nodeActions";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { collapseBranch } from "@/features/interaction/lib/cleanupGraph";
import { isNodeCollapsed } from "@/features/interaction/lib/collapseNode";
import { useRadialMenuStore } from "@/features/interaction/state/radialMenuStore";
import { getSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { clearSelection, selectNode } from "@/features/interaction/state/selectionActions";
import { InspectorActions } from "@/features/scene/panels/modules/NodeDetails/InspectorParts";

afterEach(() => {
  cleanup();
  useRadialMenuStore.setState({
    isOpen: false,
    worldPosition: { x: 0, y: 0, z: 0 },
    screenPosition: { x: 0, y: 0 },
    mode: null,
    currentPriority: 0,
    currentOpenedAt: null,
    targetId: null,
    targetData: null,
    pendingMenus: [],
  });
});

describe("NodeMenu (M5, lane K item 2)", () => {
  let brainInstance: ReturnType<typeof createGraphologyBrain>;

  beforeEach(() => {
    brainInstance = createGraphologyBrain();
    useGraphStore.setState({ brain: brainInstance });
    brainInstance.mutate.addNode("ada", {
      id: "ada",
      label: "Ada Lovelace",
      type: "Person",
      active: true,
    });
  });

  it("shows a non-interactive header with the node's label", () => {
    render(<NodeMenu targetId="ada" onClose={() => {}} />);

    expect(screen.getByText("Ada Lovelace")).toBeTruthy();
    // The header is not itself a menu item — only the actions below it are.
    expect(screen.queryByRole("menuitem", { name: "Ada Lovelace" })).toBeNull();
  });

  it("falls back to a humanized id when there is no label", () => {
    brainInstance.mutate.addNode("bare-id", { id: "bare-id", label: "", type: "Node", active: true });
    render(<NodeMenu targetId="bare-id" onClose={() => {}} />);

    // Same fallback rule the inspector uses (`getDisplayLabel`): humanized,
    // not the raw id.
    expect(screen.getByText("Bare Id")).toBeTruthy();
  });

  it("orders items as Explore, Pin node, Find path from here, then Hide, with no fold item on a node with nothing to fold", () => {
    render(<NodeMenu targetId="ada" onClose={() => {}} />);

    const items = screen.getAllByRole("menuitem").map(labelOf);
    expect(items).toEqual(["Explore", "Pin node", "Find path from here...", "Hide"]);
  });

  it("shows each row's key, read from the shortcut table (#148)", () => {
    render(<NodeMenu targetId="ada" onClose={() => {}} />);
    const keyOf = (label: string) =>
      screen.getAllByRole("menuitem").find((item) => labelOf(item) === label)?.getAttribute("aria-keyshortcuts");
    expect(keyOf("Explore")).toBe("I");
    expect(keyOf("Find path from here...")).toBe("P");
    expect(keyOf("Hide")).toBe("H");
    expect(keyOf("Pin node")).toBeNull();
  });

  it("offers no Collapse or Expand item, and no disabled item, on a node with no leaf neighbours (#148 M2, ticket 049)", () => {
    render(<NodeMenu targetId="ada" onClose={() => {}} />);
    const items = screen.getAllByRole("menuitem");
    expect(items.map(labelOf).some((label) => /collapse|expand|load from source/i.test(label ?? ""))).toBe(false);
    expect(items.map(labelOf)).not.toContain("Nothing to collapse");
    expect(items.filter((item) => item.hasAttribute("disabled"))).toEqual([]);
  });

  it("offers Collapse branch with the count on a node that has leaf neighbours, right before Hide", () => {
    brainInstance.mutate.addNode("hub", { id: "hub", label: "Hub", type: "Person", active: true });
    brainInstance.mutate.addNode("leaf", { id: "leaf", label: "Leaf", type: "Person", active: true });
    brainInstance.mutate.addEdge("ada->hub", "ada", "hub", { id: "ada->hub", source: "ada", target: "hub", type: "knows", active: true });
    brainInstance.mutate.addEdge("hub->leaf", "hub", "leaf", { id: "hub->leaf", source: "hub", target: "leaf", type: "knows", active: true });
    brainInstance.mutate.addNode("other", { id: "other", label: "Other", type: "Person", active: true });
    brainInstance.mutate.addEdge("hub->other", "hub", "other", { id: "hub->other", source: "hub", target: "other", type: "knows", active: true });
    brainInstance.mutate.addEdge("other->ada", "other", "ada", { id: "other->ada", source: "other", target: "ada", type: "knows", active: true });
    render(<NodeMenu targetId="hub" onClose={() => {}} />);
    const items = screen.getAllByRole("menuitem");
    const fold = items[3]!;
    expect(labelOf(fold)).toMatch(/^Collapse branch \(\d+\)$/);
    expect(fold.hasAttribute("disabled")).toBe(false);
    // No key of its own: E belongs to Load from source.
    expect(fold.getAttribute("aria-keyshortcuts")).toBeNull();
    expect(labelOf(items[4]!)).toBe("Hide");
  });

  it("hides the node through a hide Query", () => {
    useNamedQueryStore.getState().clear();
    let closed = false;
    render(<NodeMenu targetId="ada" onClose={() => (closed = true)} />);
    fireEvent.click(screen.getAllByRole("menuitem").find((item) => labelOf(item) === "Hide")!);
    const hide = useNamedQueryStore.getState().queries.find((query) => query.id.startsWith("hide:"));
    expect(hide).toMatchObject({ action: "hide", target: "nodes", producer: { source: { ids: ["ada"] } } });
    expect(closed).toBe(true);
  });

  it("focuses Explore first when the menu opens (through the real portal + focus wiring)", () => {
    render(<CanvasContextMenu />);
    act(() => {
      useRadialMenuStore.getState().openMenu({ x: 0, y: 0, z: 0 }, { x: 200, y: 200 }, "node", "ada");
    });

    const menu = screen.getByRole("menu");
    const firstItem = menu.querySelector<HTMLButtonElement>("button:not(:disabled)");
    expect(labelOf(firstItem as HTMLElement)).toBe("Explore");
    expect(document.activeElement).toBe(firstItem);
  });

  it("Escape still closes the menu", () => {
    render(<CanvasContextMenu />);
    act(() => {
      useRadialMenuStore.getState().openMenu({ x: 0, y: 0, z: 0 }, { x: 200, y: 200 }, "node", "ada");
    });
    expect(screen.getByRole("menu")).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("NodeMenu: the fold item (Collapse and Expand) and Load from source are separate items (ticket 049)", () => {
  let brain: ReturnType<typeof createGraphologyBrain>;
  const node = (id: string, properties?: Record<string, unknown>) =>
    brain.mutate.addNode(id, { id, label: id, type: "Person", active: true, ...(properties ? { properties } : {}) });
  const link = (source: string, target: string) =>
    brain.mutate.addEdge(`${source}->${target}`, source, target, { id: `${source}->${target}`, source, target, type: "knows", active: true });
  const labels = () => screen.getAllByRole("menuitem").map(labelOf);
  const item = (label: string) => screen.getAllByRole("menuitem").find((row) => labelOf(row) === label)!;

  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    brain = createGraphologyBrain();
    useGraphStore.setState({ brain });
  });

  /** A hub in a triangle with one leaf: one cleanable branch anchored at the hub. */
  const hubWithLeaf = () => {
    for (const id of ["ada", "hub", "leaf", "other"]) node(id);
    link("ada", "hub");
    link("hub", "leaf");
    link("hub", "other");
    link("other", "ada");
  };

  it("never renders the old single slot's words: no Nothing to collapse, no Expand neighbours", () => {
    node("ada");
    render(<NodeMenu targetId="ada" onClose={() => {}} />);
    expect(labels().join("|")).not.toMatch(/Nothing to collapse|Expand neighbou?rs/);
  });

  it("Collapse branch (n) folds the cleanable branch, and Expand branch (n) unfolds it once folded", () => {
    hubWithLeaf();
    const { unmount } = render(<NodeMenu targetId="hub" onClose={() => {}} />);
    expect(labels()).toContain("Collapse branch (1)");
    expect(labels().filter((label) => /branch/.test(label ?? ""))).toHaveLength(1);
    fireEvent.click(item("Collapse branch (1)"));
    expect(useNamedQueryStore.getState().queries.some((query) => query.id.startsWith("cleanup-graph:anchor:"))).toBe(true);
    unmount();

    render(<NodeMenu targetId="hub" onClose={() => {}} />);
    expect(labels()).toContain("Expand branch (1)");
    expect(labels().filter((label) => /branch/.test(label ?? ""))).toHaveLength(1);
    fireEvent.click(item("Expand branch (1)"));
    const folded = useNamedQueryStore.getState().queries.find((query) => query.id.startsWith("cleanup-graph:anchor:"));
    expect(folded?.enabled).toBe(false);
  });

  it("Expand branch (n) comes before the other fold states when a branch is already folded here", () => {
    hubWithLeaf();
    collapseBranch(brain, "hub");
    render(<NodeMenu targetId="hub" onClose={() => {}} />);
    expect(labels()).toContain("Expand branch (1)");
    expect(labels()).not.toContain("Collapse branch (1)");
  });

  it("Expand branch unfolds a node folded by hand when no cleanable branch is left to fold", () => {
    node("solo");
    brain.updateNodeAttributes("solo", { isCollapsed: true });
    expect(isNodeCollapsed(brain, "solo")).toBe(true);
    render(<NodeMenu targetId="solo" onClose={() => {}} />);
    expect(labels()).toContain("Expand branch");
    fireEvent.click(item("Expand branch"));
    expect(isNodeCollapsed(brain, "solo")).toBe(false);
  });

  it("follows the fold and the graph while it stays mounted, as the Inspector's header does", () => {
    node("solo");
    brain.updateNodeAttributes("solo", { isCollapsed: true });
    render(<NodeMenu targetId="solo" onClose={() => {}} />);
    fireEvent.click(item("Expand branch"));
    expect(labels()).not.toContain("Expand branch");

    act(() => {
      node("leaf");
      link("solo", "leaf");
    });
    expect(labels().some((label) => /^Collapse branch \(\d+\)$/.test(label ?? ""))).toBe(true);
  });

  it("closes the menu when the fold item is chosen", () => {
    hubWithLeaf();
    let closed = false;
    render(<NodeMenu targetId="hub" onClose={() => (closed = true)} />);
    fireEvent.click(item("Collapse branch (1)"));
    expect(closed).toBe(true);
  });

  describe("on a node its connector can fetch the neighbours of", () => {
    // A Wikidata node (it carries a QID) whose neighbours were never fetched.
    beforeEach(() => {
      node("q42", { wikidataId: "Q42" });
    });

    it("offers Load from source on its own, with the key that fetches, and no fold item when there is nothing to fold", () => {
      render(<NodeMenu targetId="q42" onClose={() => {}} />);
      expect(labels()).toContain("Load from source");
      expect(item("Load from source").getAttribute("aria-keyshortcuts")).toBe("E");
      expect(labels().some((label) => /branch/.test(label ?? ""))).toBe(false);
    });

    it("shows Load from source and the fold item together, Load from source first, both before Hide", () => {
      node("l1");
      node("l2");
      link("q42", "l1");
      link("q42", "l2");
      render(<NodeMenu targetId="q42" onClose={() => {}} />);
      const all = labels();
      expect(all).toContain("Load from source");
      expect(all).toContain("Collapse branch (2)");
      const load = all.indexOf("Load from source");
      expect(all.indexOf("Collapse branch (2)")).toBe(load + 1);
      expect(all.indexOf("Hide")).toBeGreaterThan(load + 1);
      // Only the fetch carries E.
      expect(item("Collapse branch (2)").getAttribute("aria-keyshortcuts")).toBeNull();
    });

    it("Load from source runs the connector's fetch for this node and closes; the fold item does not", () => {
      node("l1");
      link("q42", "l1");
      const expand = vi.spyOn(connectorForNode(brain, "q42")!.nodeExpand!, "expand").mockImplementation(() => {});
      let closed = 0;
      render(<NodeMenu targetId="q42" onClose={() => (closed += 1)} />);

      fireEvent.click(item("Load from source"));
      expect(expand).toHaveBeenCalledTimes(1);
      expect(expand).toHaveBeenCalledWith({ nodeId: "q42", sourceId: "" });
      expect(closed).toBe(1);

      fireEvent.click(item("Collapse branch (1)"));
      expect(expand).toHaveBeenCalledTimes(1);
      expect(closed).toBe(2);
      // The plain fold of the leaf neighbours, as it always was.
      expect(isNodeCollapsed(brain, "q42")).toBe(true);
      expand.mockRestore();
    });

    it("keeps offering Expand branch beside Load from source when the node is folded", () => {
      brain.updateNodeAttributes("q42", { isCollapsed: true });
      render(<NodeMenu targetId="q42" onClose={() => {}} />);
      expect(labels()).toEqual(expect.arrayContaining(["Load from source", "Expand branch"]));
    });
  });
});

describe("NodeMenu: collecting the selection and making its path", () => {
  let brain: ReturnType<typeof createGraphologyBrain>;

  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    clearSelection("all");
    brain = createGraphologyBrain();
    useGraphStore.setState({ brain });
    for (const [id, label] of [["ada", "Ada"], ["charles", "Charles"], ["mary", "Mary"]] as const) {
      brain.mutate.addNode(id, { id, label, type: "Person", active: true });
    }
    brain.mutate.addEdge("ada-charles", "ada", "charles", { id: "ada-charles", source: "ada", target: "charles", type: "knew", active: true });
  });
  afterEach(() => clearSelection("all"));

  const row = (label: string) => screen.getAllByRole("menuitem").find((item) => labelOf(item)?.startsWith(label));

  it("offers to add a node outside the selection, as Shift-click does", () => {
    selectNode("ada", "replace");
    render(<NodeMenu targetId="charles" onClose={() => {}} />);
    const add = row("Add to the selection")!;
    expect(add.querySelector("kbd")?.textContent).toBe("⇧ Click");
    // A pointer gesture, not a key: no aria-keyshortcuts.
    expect(add.getAttribute("aria-keyshortcuts")).toBeNull();
    fireEvent.click(add);
    expect([...getSelectedNodeIds()].sort()).toEqual(["ada", "charles"]);
  });

  it("on a node in a selection of several parts, makes the path through them (P)", () => {
    selectNode("ada", "replace");
    selectNode("charles", "add");
    render(<NodeMenu targetId="charles" onClose={() => {}} />);
    expect(row("Take out of the selection")).toBeTruthy();
    const path = row("Path: Ada → Charles")!;
    expect(path.getAttribute("aria-keyshortcuts")).toBe("P");
    fireEvent.click(path);
    const paths = useNamedQueryStore.getState().queries.filter((query) => query.id.startsWith("path:"));
    expect(paths.map((query) => query.label)).toEqual(["Path: Ada → Charles"]);
  });
});

describe("NodeMenu: a connector's node actions", () => {
  let unregister: (() => void) | undefined;

  beforeEach(() => {
    const brainInstance = createGraphologyBrain();
    useGraphStore.setState({ brain: brainInstance });
    const dataset = importedDatasetId("acme-rocket.github.json", "{}");
    brainInstance.mutate.addNode("pull:2", {
      id: "pull:2",
      label: "Fix fuel leak",
      type: "Pull request",
      active: true,
      properties: { [IMPORTED_DATASET_PROPERTY]: dataset },
    });
    brainInstance.mutate.addNode("person:ada", {
      id: "person:ada",
      label: "ada",
      type: "Person",
      active: true,
      properties: { [IMPORTED_DATASET_PROPERTY]: dataset },
    });
    unregister = registerImportedNodeAction({
      id: "test-load-commits",
      label: "Load commits",
      appliesTo: (node) => node.type === "Pull request",
      run: () => {},
    });
  });

  afterEach(() => unregister?.());

  it("offers an action only on the nodes it applies to", () => {
    render(<NodeMenu targetId="pull:2" onClose={() => {}} />);
    expect(screen.getAllByRole("menuitem").map(labelOf)).toContain("Load commits");
    cleanup();
    render(<NodeMenu targetId="person:ada" onClose={() => {}} />);
    expect(screen.getAllByRole("menuitem").map(labelOf)).not.toContain("Load commits");
  });
});

describe("NodeMenu: Expand on a file of a folder's Dataset (066)", () => {
  /** A dropped folder with a graph file and a picture in it, read as a vault, its file nodes in the brain. */
  const folderWithFiles = () => {
    useImportedDatasetStore.getState().clear();
    const brain = createGraphologyBrain();
    useGraphStore.setState({ brain });
    const bundle = readVault("project", [], [
      { path: "out/graph.json", size: 10, modified: 1 },
      { path: "out/graph.png", size: 10, modified: 1 },
    ]);
    const folder = importedConnector.fileImport.importFile(
      { name: "project.vault.json", text: JSON.stringify(bundle) },
      { readWith: "obsidian" },
    );
    const dataset = useImportedDatasetStore.getState().datasets.get(folder.sourceId)!;
    const add = (path: string) => {
      const id = importedSceneId(folder.sourceId as ImportedDatasetId, path);
      const node = dataset.index.nodes.get(id)!;
      brain.mutate.addNode(id, { ...node, id, active: true } as never);
      return id;
    };
    return { json: add("out/graph.json"), png: add("out/graph.png") };
  };

  it("names the first open of a file an importer reads Expand, and fetching elsewhere Load from source", () => {
    const { json, png } = folderWithFiles();
    render(<NodeMenu targetId={json} onClose={() => {}} />);
    const labels = screen.getAllByRole("menuitem").map(labelOf);
    expect(labels).toContain("Expand");
    expect(labels).not.toContain("Load from source");
    cleanup();

    // A picture is no graph to open: its connector's fetch keeps its own word.
    render(<NodeMenu targetId={png} onClose={() => {}} />);
    expect(screen.getAllByRole("menuitem").map(labelOf)).not.toContain("Expand");
    expect(screen.getAllByRole("menuitem").map(labelOf)).toContain("Load from source");
  });
});

describe("NodeMenu: Collapse and Expand on an opened file (067)", () => {
  const labels = () => screen.getAllByRole("menuitem").map(labelOf);
  const item = (label: string) => screen.getAllByRole("menuitem").find((row) => labelOf(row) === label)!;
  const branchItems = () => labels().filter((label) => /branch/.test(label ?? ""));

  /** A folder with a graph file, its file node in the brain; `open` opens the graph under it. */
  const folderWithGraph = () => {
    useImportedDatasetStore.getState().clear();
    useSceneDataSourceStore.getState().clearAll();
    useNamedQueryStore.getState().clear();
    const brain = createGraphologyBrain();
    useGraphStore.setState({ brain });
    const folder = importedConnector.fileImport.importFile(
      { name: "project.vault.json", text: JSON.stringify(readVault("project", [], [{ path: "out/graph.json", size: 10, modified: 1 }])) },
      { readWith: "obsidian" },
    );
    const fileNodeId = importedSceneId(folder.sourceId as ImportedDatasetId, "out/graph.json");
    const node = useImportedDatasetStore.getState().datasets.get(folder.sourceId)!.index.nodes.get(fileNodeId)!;
    brain.mutate.addNode(fileNodeId, { ...node, id: fileNodeId, active: true } as never);
    const open = () => {
      const graph = { nodes: [{ id: "a" }, { id: "b" }, { id: "c" }], links: [{ source: "a", target: "b" }] };
      const opened = importedConnector.fileImport.importFile(
        { name: "graph.json", text: JSON.stringify(graph) },
        { openedFrom: { datasetId: folder.sourceId as ImportedDatasetId, path: "out/graph.json" } },
      );
      useSceneDataSourceStore.getState().attachSource(opened.sourceId, opened.sourceName, importedConnector.id);
      return opened.sourceId;
    };
    return { brain, fileNodeId, open };
  };

  let opener: ReturnType<typeof vi.fn>;
  let undoOpener: () => void;
  beforeEach(() => {
    opener = vi.fn(async () => undefined);
    undoOpener = registerFileOpener(opener);
  });
  afterEach(() => {
    undoOpener();
    useImportedDatasetStore.getState().clear();
    useSceneDataSourceStore.getState().clearAll();
  });

  it("never opened: Expand reads it, and there is no branch to fold", () => {
    const { fileNodeId } = folderWithGraph();
    render(<NodeMenu targetId={fileNodeId} onClose={() => {}} />);
    expect(labels()).toContain("Expand");
    expect(branchItems()).toEqual([]);
    fireEvent.click(item("Expand"));
    expect(opener).toHaveBeenCalledTimes(1);
  });

  it("opened and shown: Collapse branch (n) counts its whole graph, then Expand branch shows it again without a read", () => {
    const { brain, fileNodeId, open } = folderWithGraph();
    open();
    const first = render(<NodeMenu targetId={fileNodeId} onClose={() => {}} />);
    expect(labels()).not.toContain("Expand");
    expect(branchItems()).toEqual(["Collapse branch (3)"]);
    fireEvent.click(item("Collapse branch (3)"));
    expect(isNodeCollapsed(brain, fileNodeId)).toBe(true);
    first.unmount();

    render(<NodeMenu targetId={fileNodeId} onClose={() => {}} />);
    expect(labels()).not.toContain("Expand");
    expect(branchItems()).toEqual(["Expand branch"]);
    fireEvent.click(item("Expand branch"));
    expect(isNodeCollapsed(brain, fileNodeId)).toBe(false);
    expect(opener).not.toHaveBeenCalled();
  });

  it("left the Scene: Expand alone, which lifts a fold left on it and brings the file back", () => {
    const { brain, fileNodeId, open } = folderWithGraph();
    const openedId = open();
    const first = render(<NodeMenu targetId={fileNodeId} onClose={() => {}} />);
    fireEvent.click(item("Collapse branch (3)"));
    first.unmount();
    useSceneDataSourceStore.getState().detachSource(openedId);

    const expand = vi.spyOn(importedConnector.nodeExpand, "expand").mockImplementation(() => {});
    render(<NodeMenu targetId={fileNodeId} onClose={() => {}} />);
    expect(labels()).toContain("Expand");
    expect(branchItems()).toEqual([]);
    fireEvent.click(item("Expand"));
    expect(expand).toHaveBeenCalledTimes(1);
    expect(isNodeCollapsed(brain, fileNodeId)).toBe(false);
    expect(opener).not.toHaveBeenCalled();
    expand.mockRestore();
  });
});

describe("NodeMenu and the Inspector's header offer one list of actions (quiet-scene 134)", () => {
  let brain: ReturnType<typeof createGraphologyBrain>;
  let unregister: (() => void) | undefined;
  const dataset = importedDatasetId("acme.github.json", "{}");

  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    clearSelection("all");
    brain = createGraphologyBrain();
    useGraphStore.setState({ brain });
    for (const [id, label] of [["ada", "Ada"], ["mary", "Mary"]] as const) {
      brain.mutate.addNode(id, { id, label, type: "Person", active: true });
    }
    brain.mutate.addNode("charles", { id: "charles", label: "Charles", type: "Person", active: true, properties: { [IMPORTED_DATASET_PROPERTY]: dataset } });
    brain.mutate.addEdge("ada-charles", "ada", "charles", { id: "ada-charles", source: "ada", target: "charles", type: "knew", active: true });
    brain.mutate.addEdge("charles-mary", "charles", "mary", { id: "charles-mary", source: "charles", target: "mary", type: "knew", active: true });
    unregister = registerImportedNodeAction({ id: "test-open-note", label: "Open note", role: "open", run: () => {} });
  });
  afterEach(() => {
    unregister?.();
    clearSelection("all");
  });

  /** What each surface offers, in order: the menu's rows, the Inspector's icon buttons and links. */
  const both = (id: string, attributes: Record<string, unknown>) => {
    const { container, unmount } = render(<NodeMenu targetId={id} onClose={() => {}} />);
    const menu = [...container.ownerDocument.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((item) => labelOf(item)!);
    unmount();
    render(<InspectorActions node={{ id, attributes: { id, ...attributes }, edges: [] }} />);
    const inspector = [...screen.getByRole("group", { name: "Node actions" }).querySelectorAll("button, a")].map(
      (element) => element.getAttribute("aria-label")!.replace(/ \(new tab\)$/, ""),
    );
    return { menu, inspector };
  };

  it("lists the same actions in the same order, the Inspector leaving out Explore", () => {
    const attributes = { label: "Charles", type: "Person", properties: { [IMPORTED_DATASET_PROPERTY]: dataset } };
    selectNode("ada", "replace");
    const { menu, inspector } = both("charles", attributes);
    expect(menu[0]).toBe("Explore");
    expect(menu).toContain("Open note");
    expect(menu).toContain("Add to the selection");
    expect(menu).toContain("Find path to Ada");
    expect(inspector).toEqual(menu.slice(1));
  });

  it("leaves out what cannot run on a node, never greying it, on both", () => {
    const { menu, inspector } = both("mary", { label: "Mary", type: "Person" });
    expect(menu).not.toContain("Load from source");
    expect(inspector).not.toContain("Load from source");
    expect(inspector).toEqual(menu.slice(1));
    expect(document.querySelectorAll("[disabled]").length).toBe(0);
  });
});
