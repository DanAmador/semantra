// @vitest-environment jsdom
import { EMBED_MODEL, encodeInt8, noteDigest, readVault, toCorpusEmbedding } from "@semantra/core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CanvasMenu } from "./CanvasMenu";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import "@/entities/query/lib/connectors";
import { liveGroupingLine, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { connectorForNode } from "@/entities/query/lib/connectorRuntime";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { clearMeaningPending, markMeaningPending } from "@/entities/query/lib/importedConnector/meaningPending";
import { noteGroupsQueryId, noteGroupSinks } from "@/entities/query/model/noteGroups";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { cleanUpGraph } from "@/features/interaction/lib/cleanupGraph";
import { clearSelection, selectNode } from "@/features/interaction/state/selectionActions";
import { importVaultBundle } from "@/features/obsidian-connector/obsidianDataset";
import { clearPipelineCache } from "@/features/scene/derivation/pipelineResolvers";

vi.mock("@/entities/query/lib/importedConnector/loadEmbedRunner", () => ({
  loadEmbedRunner: vi.fn(async () => ({ run: async () => true })),
}));

/** What a row shows, without the key hint beside it. */
const textOf = (element: Element): string =>
  element.querySelector("[data-menu-label]")?.textContent ?? element.textContent ?? "";

const SEPARATOR = "---";

/** The Graph group's row while nothing is cleaned up: its counts depend on the graph, so only its words are fixed here. */
const CLEAN_UP = expect.stringMatching(/^Collapse/);

/**
 * The menu top to bottom: each row's words, and `---` where a separator sits. The separator is the
 * only direct child of the menu that is not a row or the Add submenu's wrapper.
 */
const renderMenu = (onClose: () => void = () => {}) => {
  const { container } = render(
    <div role="menu">
      <CanvasMenu worldPosition={{ x: 0, y: 0, z: 0 }} screenPosition={{ x: 10, y: 10 }} onClose={onClose} />
    </div>,
  );
  const menu = container.querySelector('[role="menu"]')!;
  const rows = Array.from(menu.children).map((child) => (child.classList.contains("h-px") ? SEPARATOR : textOf(child)));
  // The last group is always Capture block (quiet-scene/164); its own test below reads it, the rest
  // of these tests are about the three groups above it.
  expect(rows.slice(-2)).toEqual([SEPARATOR, "Capture block"]);
  return rows.slice(0, -2);
};

/** No separator first, last or next to another one. */
const expectNoStraySeparators = (rows: string[]) => {
  expect(rows[0]).not.toBe(SEPARATOR);
  expect(rows[rows.length - 1]).not.toBe(SEPARATOR);
  rows.forEach((row, index) => {
    if (row === SEPARATOR) expect(rows[index - 1]).not.toBe(SEPARATOR);
  });
};

const row = (label: string | RegExp) =>
  screen
    .getAllByRole("menuitem")
    .find((item) => (typeof label === "string" ? textOf(item) === label : label.test(textOf(item))))!;

describe("CanvasMenu: grouped under Add, Selection and Graph (ticket 049)", () => {
  let brain: ReturnType<typeof createGraphologyBrain>;
  const node = (id: string, properties?: Record<string, unknown>) =>
    brain.mutate.addNode(id, { id, label: id, type: "Person", active: true, ...(properties ? { properties } : {}) });
  const link = (source: string, target: string) =>
    brain.mutate.addEdge(`${source}->${target}`, source, target, { id: `${source}->${target}`, source, target, type: "knows", active: true });

  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    clearSelection("all");
    brain = createGraphologyBrain();
    useGraphStore.setState({ brain });
  });
  afterEach(() => {
    cleanup();
    clearSelection("all");
  });

  /** Two Wikidata nodes (their neighbours never fetched) and a separate pair of plain nodes. */
  const twoFetchableNodesAndAnOutsidePair = () => {
    node("wd1", { wikidataId: "Q1" });
    node("wd2", { wikidataId: "Q2" });
    node("p1");
    node("p2");
    link("p1", "p2");
  };

  /** A hub in a triangle with one leaf: Collapse has a branch to fold. */
  const hubWithLeaf = () => {
    for (const id of ["ada", "hub", "leaf", "other"]) node(id);
    link("ada", "hub");
    link("hub", "leaf");
    link("hub", "other");
    link("other", "ada");
  };

  it("with no selection, shows Add, one separator, then Graph, and nothing from Selection", () => {
    const rows = renderMenu();
    expect(rows).toEqual(["Add", SEPARATOR, "Collapse all"]);
    expectNoStraySeparators(rows);
    // Nothing to clean up on an empty graph: the row stays, disabled, as it was.
    expect(row("Collapse all").hasAttribute("disabled")).toBe(true);
  });

  it("with no selection and something to clean up, the Graph group reads Collapse all", () => {
    hubWithLeaf();
    const rows = renderMenu();
    expect(rows).toHaveLength(3);
    expect(rows[0]).toBe("Add");
    expect(rows[1]).toBe(SEPARATOR);
    expect(rows[2]).toBe("Collapse all");
    expect(row(/^Collapse/).hasAttribute("disabled")).toBe(false);
  });

  it("after a clean up, the Graph group reads Expand", () => {
    hubWithLeaf();
    cleanUpGraph(brain);
    const rows = renderMenu();
    expect(rows).toEqual(["Add", SEPARATOR, "Expand all"]);
  });

  it("a selection with only Focus on selection to offer puts it alone in the Selection group, between two separators", () => {
    node("a");
    node("b");
    node("c");
    node("d");
    link("a", "b");
    link("c", "d");
    selectNode("a", "replace");
    const rows = renderMenu();
    expect(rows).toEqual(["Add", SEPARATOR, "Focus on selection", SEPARATOR, CLEAN_UP]);
    expectNoStraySeparators(rows);
    expect(screen.getAllByRole("menuitem").filter((item) => item.getAttribute("aria-keyshortcuts"))).toHaveLength(0);
  });

  it("a selection of several fetchable parts fills the Selection group: Path, Load selected from source, Focus on selection", () => {
    twoFetchableNodesAndAnOutsidePair();
    selectNode("wd1", "replace");
    selectNode("wd2", "add");
    const rows = renderMenu();
    expect(rows).toEqual([
      "Add",
      SEPARATOR,
      "Path: wd1 → wd2",
      "Load selected from source (2)",
      "Focus on selection",
      SEPARATOR,
      CLEAN_UP,
    ]);
    expectNoStraySeparators(rows);
    // The keys stay with the items they belonged to.
    expect(row("Path: wd1 → wd2").getAttribute("aria-keyshortcuts")).toBe("P");
    expect(row("Load selected from source (2)").getAttribute("aria-keyshortcuts")).toBe("E");
    expect(row("Focus on selection").getAttribute("aria-keyshortcuts")).toBeNull();
  });

  it("a selection with two parts and nothing else to offer shows only Path in the Selection group", () => {
    node("a");
    node("b");
    selectNode("a", "replace");
    selectNode("b", "add");
    const rows = renderMenu();
    expect(rows).toEqual(["Add", SEPARATOR, "Path: a → b", SEPARATOR, CLEAN_UP]);
    expectNoStraySeparators(rows);
  });

  it("with a selection and an active clean up, Expand ends the menu and no separator is stray", () => {
    hubWithLeaf();
    cleanUpGraph(brain);
    selectNode("ada", "replace");
    const rows = renderMenu();
    expect(rows[0]).toBe("Add");
    expect(rows[rows.length - 1]).toBe("Expand all");
    expectNoStraySeparators(rows);
  });

  it("never offers the old words", () => {
    twoFetchableNodesAndAnOutsidePair();
    selectNode("wd1", "replace");
    selectNode("wd2", "add");
    renderMenu();
    const words = screen.getAllByRole("menuitem").map(textOf).join("|");
    expect(words).not.toMatch(/Expand selected|Collapse to selection|Expand neighbou?rs/);
  });

  it("keeps the Semantic sink under Add, beside the Gravity sink", () => {
    renderMenu();
    const add = screen.getByRole("menuitem", { name: "Add" });
    fireEvent.mouseEnter(add.parentElement!);
    const submenu = screen.getByRole("menu", { name: "Add" });
    expect(Array.from(submenu.querySelectorAll('[role="menuitem"]')).map(textOf)).toEqual(["Gravity sink", "Semantic sink"]);
  });

  it("Load selected from source fetches each selected node through its connector, then closes", () => {
    twoFetchableNodesAndAnOutsidePair();
    selectNode("wd1", "replace");
    selectNode("wd2", "add");
    // Both nodes belong to the one Wikidata connector, so one spy sees both fetches.
    const expand = vi.spyOn(connectorForNode(brain, "wd1")!.nodeExpand!, "expand").mockImplementation(() => {});
    let closed = false;
    renderMenu(() => (closed = true));
    fireEvent.click(row("Load selected from source (2)"));
    expect(expand).toHaveBeenCalledTimes(2);
    expect(expand).toHaveBeenNthCalledWith(1, { nodeId: "wd1", sourceId: "" });
    expect(expand).toHaveBeenNthCalledWith(2, { nodeId: "wd2", sourceId: "" });
    expect(closed).toBe(true);
    expand.mockRestore();
  });

  it("Focus on selection keeps the selection and its neighbours, as Collapse to selection did, then closes", () => {
    twoFetchableNodesAndAnOutsidePair();
    selectNode("wd1", "replace");
    let closed = false;
    renderMenu(() => (closed = true));
    fireEvent.click(row(/^Focus on selection/));
    const focusQuery = useNamedQueryStore.getState().queries.find((query) => query.label === "Collapsed to selection");
    expect(focusQuery).toBeTruthy();
    expect(closed).toBe(true);
  });
});

describe("CanvasMenu: Capture block (ticket quiet-scene/164)", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useSequenceStore.getState().clear();
  });
  afterEach(() => {
    cleanup();
    useNamedQueryStore.getState().clear();
    useSequenceStore.getState().clear();
  });

  it("is disabled with its title while the Scene has no query of its own", () => {
    renderMenu();
    const item = row("Capture block") as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    expect(item.title).toMatch(/add a query/i);
  });

  it("captures the Scene's queries as a block and closes the menu", () => {
    useNamedQueryStore.setState({
      queries: [
        { id: "q1", label: "q1", handle: "q1", origin: "user", producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] } },
      ] as never,
    });
    const onClose = vi.fn();
    renderMenu(onClose);
    fireEvent.click(row("Capture block"));
    expect(useSequenceStore.getState().sequences[0]?.blocks).toHaveLength(1);
    expect(onClose).toHaveBeenCalled();
  });
});

describe("CanvasMenu: Collapse and Expand fold the Scene by Communities (ticket semantra/supernodes/050)", () => {
  /** A ring of 24 triangles, each linked to the next: Louvain finds two levels, 24 and 12 Groups. */
  const ring = () => {
    clearPipelineCache();
    const brain = createGraphologyBrain();
    const triangles = Array.from({ length: 24 }, (_unused, c) => [0, 1, 2].map((n) => `n${c}_${n}`));
    for (const id of triangles.flat()) brain.mutate.addNode(id, { id, label: id, type: "Func", active: true, sourceId: "t", properties: {} });
    let at = 0;
    const link = (a: string, b: string) => {
      brain.mutate.addEdge(`e${at}`, a, b, { id: `e${at}`, source: a, target: b, type: "calls", active: true, sourceId: "t" });
      at += 1;
    };
    for (const members of triangles) {
      for (let i = 0; i < members.length; i += 1) for (let j = i + 1; j < members.length; j += 1) link(members[i]!, members[j]!);
    }
    triangles.forEach((members, c) => link(members[0]!, triangles[(c + 1) % triangles.length]![2]!));
    return brain;
  };
  const liveFold = () => liveGroupingLine(useNamedQueryStore.getState().queries)?.producer.fold;
  const press = async (label: string | RegExp, onClose = () => {}) => {
    const closed = vi.fn(onClose);
    cleanup();
    renderMenu(closed);
    await act(async () => {
      fireEvent.click(row(label));
    });
    return closed;
  };

  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    clearSelection("all");
    useGraphStore.setState({ brain: ring() });
  });
  afterEach(() => {
    cleanup();
    clearSelection("all");
  });

  it("grouped by Communities, the Graph group offers Collapse one level up and no Expand yet", () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    const rows = renderMenu();
    expect(rows).toEqual(["Add", SEPARATOR, "Collapse (level 1 of 2)", "Expand"]);
    expectNoStraySeparators(rows);
    expect(row(/^Collapse/).hasAttribute("disabled")).toBe(false);
    expect(row("Expand").hasAttribute("disabled")).toBe(true);
  });

  it("Collapse folds one level up the live line, closes the menu, and the next open reads the next level", async () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    const closed = await press("Collapse (level 1 of 2)");
    expect(closed).toHaveBeenCalledTimes(1);
    expect(liveFold()).toEqual({ layer: 1 });
    cleanup();
    expect(renderMenu()).toEqual(["Add", SEPARATOR, "Collapse (level 2 of 2)", "Expand (all nodes)"]);
  });

  it("at the top level Collapse is disabled, and Expand opens one level down, then to every node", async () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    await press("Collapse (level 1 of 2)");
    await press("Collapse (level 2 of 2)");
    expect(liveFold()).toEqual({ layer: 2 });
    cleanup();
    expect(renderMenu()).toEqual(["Add", SEPARATOR, "Collapse", "Expand (level 1 of 2)"]);
    expect(row("Collapse").hasAttribute("disabled")).toBe(true);

    await press("Expand (level 1 of 2)");
    expect(liveFold()).toEqual({ layer: 1 });
    await press("Expand (all nodes)");
    expect(liveFold()).toBeUndefined();
  });

  it("does not touch the branch clean up: nothing is hidden by a press", async () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    await press("Collapse (level 1 of 2)");
    const queries = useNamedQueryStore.getState().queries;
    expect(queries.some((query) => query.id.startsWith("collapse-hide"))).toBe(false);
  });

  it("grouped by anything else, the Graph group keeps today's branch clean up", () => {
    setLiveGrouping({ keys: [{ kind: "field", field: "kind" }] });
    expect(renderMenu()).toEqual(["Add", SEPARATOR, "Collapse all"]);
    cleanup();
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }, { kind: "folder" }] });
    expect(renderMenu()).toEqual(["Add", SEPARATOR, "Collapse all"]);
  });

  it("with no Grouping at all, the Graph group is today's too", () => {
    expect(renderMenu()).toEqual(["Add", SEPARATOR, "Collapse all"]);
  });

  it("with Communities on but no level to fold yet (an empty Scene), the clean up stays", () => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    expect(renderMenu()).toEqual(["Add", SEPARATOR, "Collapse all"]);
  });

  it("a clean up already made is expanded first, even grouped by Communities", () => {
    const brain = ring();
    // A hub with a leaf, so the clean up has a branch to fold.
    brain.mutate.addNode("leaf", { id: "leaf", label: "leaf", type: "Func", active: true, sourceId: "t", properties: {} });
    brain.mutate.addEdge("leafEdge", "n0_0", "leaf", { id: "leafEdge", source: "n0_0", target: "leaf", type: "calls", active: true, sourceId: "t" });
    useGraphStore.setState({ brain });
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    cleanUpGraph(brain);
    expect(renderMenu()).toEqual(["Add", SEPARATOR, "Expand all"]);
  });
});

describe("CanvasMenu: Group by meaning (ticket auto-sinks/305)", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    clearSelection("all");
    useGraphStore.setState({ brain: createGraphologyBrain() });
  });
  afterEach(() => {
    cleanup();
    useSceneDataSourceStore.setState({ attachedSources: new Map() });
    useImportedDatasetStore.setState({ datasets: new Map() });
  });

  /** A vault of 12 notes spread around the circle, as `semantra index` would leave their vectors. */
  const importVault = (embedded = true) => {
    const files = Array.from({ length: 12 }, (_, index) => ({ path: `notes/n${index}.md`, text: `# n${index}`, modified: 0, size: 4 }));
    const bundle = readVault("V", files);
    if (embedded) {
      const notes = files.map(({ path, text }) => ({ path, digest: noteDigest(path, text) }));
      const entries = Object.fromEntries(
        notes.map(({ digest }, index) => {
          const angle = (index * Math.PI) / 6;
          return [digest, { vector: encodeInt8(Float32Array.from([Math.cos(angle), Math.sin(angle)])) }];
        }),
      );
      bundle.embedding = toCorpusEmbedding({ recipe: { ...EMBED_MODEL, dims: 2 }, entries }, notes)!;
    }
    return importVaultBundle(bundle, undefined, { reveal: false });
  };
  const sinksOf = (datasetId: string) => noteGroupSinks(useNamedQueryStore.getState().queries, noteGroupsQueryId(datasetId));

  it("asks for a number, 2 to 12, and groups the notes into that many sinks", async () => {
    const datasetId = await importVault();
    const onClose = vi.fn();
    expect(renderMenu(onClose)).toContain("Group by meaning");

    fireEvent.click(row("Group by meaning"));
    const counts = within(screen.getByRole("menu", { name: "Group by meaning" })).getAllByRole("menuitem").map(textOf);
    expect(counts).toEqual(Array.from({ length: 11 }, (_, index) => `${index + 2} groups`));
    expect(row("6 groups").textContent).toContain("default");
    fireEvent.click(row("3 groups"));

    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(sinksOf(datasetId)).toHaveLength(3));
    cleanup();
    renderMenu();
    fireEvent.click(row("Group by meaning"));
    expect(row("3 groups").textContent).toContain("current");
  });

  it("says it waits for Similar while the notes are being read, and makes no sinks", async () => {
    const datasetId = await importVault();
    markMeaningPending(datasetId);
    renderMenu();

    const waiting = row("Group by meaning (waits for Similar)");
    expect(waiting.hasAttribute("aria-haspopup")).toBe(false);
    await act(async () => void fireEvent.click(waiting));

    expect(useNamedQueryStore.getState().queries.map(({ producer }) => producer.kind)).not.toContain("noteGroups");
    expect(sinksOf(datasetId)).toEqual([]);
    // Similar finishes while the menu is open: the row now asks for a number.
    act(() => clearMeaningPending(datasetId));
    expect(row("Group by meaning").getAttribute("aria-haspopup")).toBe("menu");
  });

  it("leaves the row out for notes with no meaning and none on the way", async () => {
    await importVault(false);
    expect(renderMenu().join()).not.toContain("Group by meaning");
  });
});
