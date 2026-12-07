// @vitest-environment jsdom
import { readVault } from "@semantra/core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InspectorActions, InspectorCapture, InspectorGroup, InspectorGroupHub, InspectorOrigin } from "./InspectorParts";
import type { DetailNode } from "./useInspectedNodeDetails";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import "@/entities/query/lib/connectors";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedSceneId, type ImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { EMPTY_FOLD_PLAN } from "@/features/scene/derivation/fold/foldPlan";
import { publishFoldPlan } from "@/features/scene/derivation/fold/foldPlanStore";
import { getSceneGroups } from "@/features/scene/graph/view/Graph/Territories/sceneGroups";

const calls = vi.hoisted(() => ({ expand: 0, frame: 0, hide: 0 }));
vi.mock("@/features/interaction/lib/expandNodes", () => ({
  findExpandableNodeIds: (_brain: unknown, ids: string[]) => ids,
  expandNodesBatched: () => {
    calls.expand += 1;
    return [];
  },
}));
vi.mock("@/features/interaction/lib/frameSelectionOrFitAll", () => ({
  frameSelectionOrFitAll: () => {
    calls.frame += 1;
  },
}));
vi.mock("@/features/interaction/lib/hideSelection", () => ({
  hideSelectedNodes: () => {
    calls.hide += 1;
  },
}));

const opened = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock("@/features/interaction/lib/groupFold", () => ({
  expandHub: (_brain: unknown, id: string) => {
    opened.ids.push(id);
    return true;
  },
}));

/** The grouping Worker, held: each call answers only when the test says. */
const heldGroupings = vi.hoisted(() => ({ calls: [] as Array<{ algorithm: string; answer: () => void }> }));
vi.mock("@/features/scene/derivation/groupings/groupingAlgorithmRunner", async () => {
  const { groupingAlgorithmTasks } = await import("@/features/scene/derivation/groupings/groupingAlgorithmTasks");
  return {
    groupingAlgorithmRunner: {
      offloads: () => true,
      run: (task: "runGroupingAlgorithm", input: Parameters<typeof groupingAlgorithmTasks.runGroupingAlgorithm>[0]) =>
        new Promise((resolve) => {
          heldGroupings.calls.push({
            algorithm: input.algorithm,
            answer: () => resolve(groupingAlgorithmTasks[task](input)),
          });
        }),
    },
  };
});

const edge = (key: string, label: string, other: string) => ({
  key,
  attributes: { label },
  otherNodeId: other,
  otherNodeLabel: other,
  direction: "outgoing" as const,
});

const ada: DetailNode = {
  id: "http://www.wikidata.org/entity/Q7259",
  attributes: { label: "Ada Lovelace", type: "Person", properties: {} },
  edges: [edge("e1", "notable work", "a"), edge("e2", "notable work", "b"), edge("e3", "influenced by", "c")],
};

describe("inspector parts (#86)", () => {
  beforeEach(() => {
    calls.expand = 0;
    calls.frame = 0;
    calls.hide = 0;
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useNamedQueryStore.setState({ queries: [], status: {} });
  });
  afterEach(() => {
    cleanup();
    useInteractivePathStore.getState().deactivate();
  });

  it("names the dataset and the queries that brought the node in", () => {
    const query = {
      id: "q1",
      label: "Leonardo's works",
      handle: "q1",
      origin: "user",
      producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
    } as unknown as NamedQuery;
    queryResultRegistry.register({ kind: "pipeline", resultId: resultIdForNamedQuery(query), nodeIds: new Set([ada.id]) });
    useNamedQueryStore.setState({ queries: [query], status: {} });

    render(<InspectorOrigin node={ada} sourceName="Wikidata Explorer" />);
    expect(screen.getByText("Wikidata Explorer")).toBeTruthy();
    expect(screen.getByText("From Leonardo's works")).toBeTruthy();
  });

  it("offers the menu's actions as icon buttons, with their keys in the tooltips", () => {
    // A Wikidata node: its connector can fetch the neighbours, so Load from source is on the list.
    const properties = { wikidataId: "Q7259" };
    useGraphStore.getState().brain.mutate.addNode(ada.id, { id: ada.id, label: "Ada Lovelace", type: "Person", active: true, properties });
    render(<InspectorActions node={{ ...ada, attributes: { ...ada.attributes, properties } }} />);
    const actions = screen.getByRole("group", { name: "Node actions" });
    const buttons = within(actions).getAllByRole("button");
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Pin node",
      "Find path from here...",
      "Load from source",
      "Hide",
    ]);
    expect(buttons.map((button) => button.getAttribute("title"))).toEqual([
      "Pin node",
      "Find path from here... (P)",
      "Load from source (E)",
      "Hide (H)",
    ]);
    // Icons only: the words are the tooltip's and the label's, no text beside the icon.
    expect(buttons.map((button) => button.textContent)).toEqual(["", "", "", ""]);

    fireEvent.click(within(actions).getByRole("button", { name: "Load from source" }));
    fireEvent.click(within(actions).getByRole("button", { name: "Hide" }));
    fireEvent.click(within(actions).getByRole("button", { name: "Find path from here..." }));
    expect(calls.expand).toBe(1);
    expect(calls.hide).toBe(1);
    expect(useInteractivePathStore.getState().startNodeId).toBe(ada.id);
  });

  it("names the fetch Expand on a file of a folder's Dataset, as the node menu does (066, 067)", () => {
    useImportedDatasetStore.getState().clear();
    const folder = importedConnector.fileImport.importFile(
      { name: "project.vault.json", text: JSON.stringify(readVault("project", [], [{ path: "out/graph.json", size: 10, modified: 1 }])) },
      { readWith: "obsidian" },
    );
    const id = importedSceneId(folder.sourceId as ImportedDatasetId, "out/graph.json");
    const attributes = useImportedDatasetStore.getState().datasets.get(folder.sourceId)!.index.nodes.get(id)!;
    useGraphStore.getState().brain.mutate.addNode(id, { ...attributes, id, active: true } as never);

    render(<InspectorActions node={{ id, attributes: attributes as never, edges: [] }} />);
    const actions = screen.getByRole("group", { name: "Node actions" });
    const expand = within(actions).getByRole("button", { name: "Expand" });
    expect(expand.getAttribute("aria-keyshortcuts")).toBe("E");
    expect(within(actions).queryByRole("button", { name: "Load from source" })).toBeNull();
    fireEvent.click(expand);
    expect(calls.expand).toBe(1);
    useImportedDatasetStore.getState().clear();
  });

  it("without an Outline Grouping, names the node's group in the scene's community numbering", () => {
    const brain = createGraphologyBrain();
    for (const id of ["x0", "x1", "x2"]) {
      brain.mutate.addNode(id, { id, label: id, type: "Thing", active: true, properties: { community: 5 } });
    }
    for (const id of ["y0", "y1"]) {
      brain.mutate.addNode(id, { id, label: id, type: "Thing", active: true, properties: { community: 71 } });
    }
    useGraphStore.setState({ brain });

    const groups = getSceneGroups(brain);
    const card = groups.groups[groups.groupIndexByNode.get("y0")!];
    expect(card?.name).toBe("Group 2");

    const y0: DetailNode = { id: "y0", attributes: { label: "y0", type: "Thing", properties: { community: 71 } }, edges: [] };
    render(<InspectorGroup node={y0} />);
    const stats = screen.getAllByRole("definition")[0]!.closest("dl")!;
    // The raw data value (71) is never shown as the group number.
    expect(within(stats).getByText(`${card!.name} of 2`)).toBeTruthy();
    expect(within(stats).queryByText(/Group 71/)).toBeNull();
  });

  // #185: with no `community` in the data the numbering is Louvain's, from the grouping Worker.
  it("without a community in the data, says it is finding the Group until Louvain lands (#185)", async () => {
    const brain = createGraphologyBrain();
    for (const id of ["a0", "a1", "a2", "b0", "b1", "b2"]) {
      brain.mutate.addNode(id, { id, label: id, type: "Thing", active: true, properties: {} });
    }
    for (const [source, target] of [["a0", "a1"], ["a1", "a2"], ["a2", "a0"], ["b0", "b1"], ["b1", "b2"], ["b2", "b0"], ["a0", "b0"]]) {
      brain.mutate.addEdge(`${source}-${target}`, source!, target!, { id: `${source}-${target}`, source, target, type: "links", active: true });
    }
    useGraphStore.setState({ brain });
    heldGroupings.calls.splice(0);

    const a1: DetailNode = { id: "a1", attributes: { label: "a1", type: "Thing", properties: {} }, edges: [] };
    render(<InspectorGroup node={a1} />);
    const stats = screen.getAllByRole("definition")[0]!.closest("dl")!;
    expect(within(stats).getByText("Finding…")).toBeTruthy();
    expect(heldGroupings.calls.map((call) => call.algorithm)).toEqual(["louvain"]);

    await act(async () => {
      for (const call of heldGroupings.calls.splice(0)) call.answer();
      for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
    });
    expect(within(stats).getByText(/^Group [12] of 2$/)).toBeTruthy();
    expect(within(stats).queryByText("Finding…")).toBeNull();
  });

  it("names the node's Group in the Outline Grouping, as its territory and its name on the map do (#124)", async () => {
    const brain = createGraphologyBrain();
    const place = (id: string, folder: string, community: number, name: string) =>
      brain.mutate.addNode(id, {
        id,
        label: id,
        type: "Thing",
        active: true,
        properties: { source_file: `src/${folder}/${id}.ts`, community, community_name: name },
      });
    for (const id of ["a0", "a1", "a2"]) place(id, "app", 1, "Alpha");
    for (const id of ["b0", "b1", "b2"]) place(id, "app", 2, "Beta");
    for (const id of ["c0", "c1", "c2"]) place(id, "lib", 1, "Alpha");
    useGraphStore.setState({ brain });
    setLiveGrouping({ keys: [{ kind: "folder" }] });

    const b0: DetailNode = { id: "b0", attributes: { label: "b0", type: "Thing" }, edges: [] };
    render(<InspectorGroup node={b0} />);
    // The Groupings are read off the render path, a tick later; the community name ("Beta")
    // is what the old numbering would show.
    const group = await screen.findByText("app");
    expect(group.getAttribute("title")).toBe("src / app");
    expect(screen.queryByText("Beta")).toBeNull();
  });
});


describe("the Inspector of a folded Group's hub (scene-ux 089)", () => {
  const hubNode = (id: string): DetailNode => ({ id, attributes: { label: "Contributing a new language", type: "concept", properties: {} }, edges: [] });

  beforeEach(() => {
    opened.ids = [];
    const brain = createGraphologyBrain();
    brain.mutate.addNode("hub", { id: "hub", label: "Contributing a new language", active: true, foldMemberCount: 63, foldGroupId: "g:top", foldRung: 3 });
    brain.mutate.addNode("plain", { id: "plain", label: "Plain", active: true });
    useGraphStore.setState({ brain });
    publishFoldPlan(brain, {
      ...EMPTY_FOLD_PLAN,
      hubs: new Map([["hub", { hub: "hub", groupId: "g:top", label: "top level", rung: 3, members: Array.from({ length: 63 }, (_, i) => `m${i}`) }]]),
    });
  });
  afterEach(cleanup);

  it("says it is the Group's hub, with the Group's name and an Open button", () => {
    render(<InspectorGroupHub node={hubNode("hub")} />);
    expect(screen.getByText("Group hub, 63 nodes")).toBeTruthy();
    expect(screen.getByText("top level")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(opened.ids).toEqual(["hub"]);
  });

  it("says nothing on a node that is no hub", () => {
    const { container } = render(<InspectorGroupHub node={hubNode("plain")} />);
    expect(container.textContent).toBe("");
  });
});

describe("Capture block in the Inspector (quiet-scene/164)", () => {
  it("is a button of its own beside the node actions, disabled with its title while nothing is queried", () => {
    cleanup();
    render(<InspectorCapture />);
    const button = screen.getByRole("button", { name: "Capture block" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.title).toMatch(/add a query/i);
  });
});
