// @vitest-environment jsdom
import { OBSIDIAN_READY_MAPPING } from "@semantra/core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NodeDetailsPanel } from "./NodeDetailsPanel";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedDatasetId, importedSceneId } from "@/entities/query/lib/importedConnector/identity";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { datasetAnchorSinkDescriptorId, semanticQueryDescriptor } from "@/entities/query/model/semanticQuery";
import { semanticSinkQueryResultId } from "@/entities/query/model/sinkResultId";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { removeStructuralQuery } from "@/features/scene/query-explorer/structuralQueryControls";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

const DATASET_ID = importedDatasetId("vault-test.vault.json", "{}");
const noteId = (index: number) => importedSceneId(DATASET_ID, `notes/Note ${index}.md`);

const addMagnet = (anchorNodeId: string, enabled = true) => {
  const id = datasetAnchorSinkDescriptorId(anchorNodeId);
  const query: NamedQuery = {
    id,
    handle: `similar_${anchorNodeId}`,
    label: "Similar to Note 0",
    resultId: semanticSinkQueryResultId(id),
    origin: "user",
    enabled,
    labelsEnabled: true,
    action: "attract",
    producer: { kind: "sink", text: "Note 0", threshold01: 0, limit: 9, scope: "attached-scene" },
  };
  useNamedQueryStore.getState().upsert(query);
  return id;
};

const seedGraph = (count = 10) => {
  const brain = createGraphologyBrain();
  for (let i = 0; i < count; i += 1) {
    const id = noteId(i);
    brain.mutate.addNode(id, { id, label: `Note ${i}`, type: "Note", active: true, properties: {} } as never);
  }
  useGraphStore.setState({ brain });
  useImportedDatasetStore.setState({
    datasets: new Map([[DATASET_ID, { id: DATASET_ID, files: [], readWith: OBSIDIAN_READY_MAPPING } as never]]),
  });
  useSelectionStore.setState({ nodes: new Set([noteId(0)]), edges: new Set(), inspectedNodeId: noteId(0) });
};

let restoreHost: (() => void) | null = null;

beforeEach(() => {
  seedGraph();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
});

afterEach(() => {
  cleanup();
  restoreHost?.();
  restoreHost = null;
  useNamedQueryStore.getState().clear();
  useSemanticQueryResultStore.getState().clear();
  useImportedDatasetStore.setState({ datasets: new Map() });
  useSelectionStore.setState({ nodes: new Set(), edges: new Set(), inspectedNodeId: null });
  useGraphStore.getState().resetScene();
  vi.unstubAllGlobals();
});

describe("Inspector Similar notes section (ui-audit 361)", () => {
  it("shows only while Similar notes is on for the inspected note, and disappears when the magnet goes", () => {
    render(<NodeDetailsPanel panelId="node-details" />);
    expect(screen.queryByRole("region", { name: "Similar notes" })).toBeNull();

    // Turning Similar notes on for a different note does not show it on Note 0.
    let otherId = "";
    act(() => {
      otherId = addMagnet(noteId(1));
    });
    expect(screen.queryByRole("region", { name: "Similar notes" })).toBeNull();
    act(() => {
      removeStructuralQuery(otherId);
    });

    // Turning Similar notes on for Note 0 shows the section in its reading state first.
    let id = "";
    act(() => {
      id = addMagnet(noteId(0));
    });
    const section = screen.getByRole("region", { name: "Similar notes" });
    expect(within(section).getByText("Reading notes…")).toBeTruthy();

    // Disabling or removing the magnet removes the section.
    act(() => useNamedQueryStore.getState().setEnabled(id, false));
    expect(screen.queryByRole("region", { name: "Similar notes" })).toBeNull();

    act(() => useNamedQueryStore.getState().setEnabled(id, true));
    expect(screen.getByRole("region", { name: "Similar notes" })).toBeTruthy();

    act(() => removeStructuralQuery(id));
    expect(screen.queryByRole("region", { name: "Similar notes" })).toBeNull();
  });

  it("says notes are still being read while the sink status is waiting", () => {
    const id = addMagnet(noteId(0));
    const descriptor = semanticQueryDescriptor(id, {
      queryText: "Note 0",
      threshold01: 0,
      limit: 9,
      scope: "attached-scene",
      mode: "sink",
      sinkId: id,
      anchorNodeId: noteId(0),
    });
    useSemanticQueryResultStore.getState().upsertDescriptor(descriptor, true);
    useSemanticQueryResultStore.getState().setRows(id, [], [{ sourceId: DATASET_ID, status: "waiting" }]);

    render(<NodeDetailsPanel panelId="node-details" />);
    const section = screen.getByRole("region", { name: "Similar notes" });
    expect(within(section).getByText("Reading notes…")).toBeTruthy();
  });

  it("lists up to eight names nearest first without the note itself, selects on click, and opens in Obsidian", () => {
    const openNote = vi.fn();
    restoreHost = setHost({ ...browserHost, kind: "obsidian", openNote });

    const id = addMagnet(noteId(0));
    const descriptor = semanticQueryDescriptor(id, {
      queryText: "Note 0",
      threshold01: 0,
      limit: 9,
      scope: "attached-scene",
      mode: "sink",
      sinkId: id,
      anchorNodeId: noteId(0),
    });
    useSemanticQueryResultStore.getState().upsertDescriptor(descriptor, true);
    // Feed rows out of score order and include the anchor note itself (score 1.0) plus 9 others.
    const rows = [
      { queryId: id, sourceId: DATASET_ID, nodeId: noteId(0), label: "Note 0", score: 1.0, rank: 1, inScene: true, passesThreshold: true },
      { queryId: id, sourceId: DATASET_ID, nodeId: noteId(5), label: "Note 5", score: 0.5, rank: 6, inScene: true, passesThreshold: true },
      { queryId: id, sourceId: DATASET_ID, nodeId: noteId(1), label: "Note 1", score: 0.9, rank: 2, inScene: true, passesThreshold: true },
      { queryId: id, sourceId: DATASET_ID, nodeId: noteId(3), label: "Note 3", score: 0.7, rank: 4, inScene: true, passesThreshold: true },
      { queryId: id, sourceId: DATASET_ID, nodeId: noteId(2), label: "Note 2", score: 0.8, rank: 3, inScene: true, passesThreshold: true },
      { queryId: id, sourceId: DATASET_ID, nodeId: noteId(8), label: "Note 8", score: 0.2, rank: 9, inScene: true, passesThreshold: true },
      { queryId: id, sourceId: DATASET_ID, nodeId: noteId(4), label: "Note 4", score: 0.6, rank: 5, inScene: true, passesThreshold: true },
      { queryId: id, sourceId: DATASET_ID, nodeId: noteId(7), label: "Note 7", score: 0.3, rank: 8, inScene: true, passesThreshold: true },
      { queryId: id, sourceId: DATASET_ID, nodeId: noteId(6), label: "Note 6", score: 0.4, rank: 7, inScene: true, passesThreshold: true },
      { queryId: id, sourceId: DATASET_ID, nodeId: noteId(9), label: "Note 9", score: 0.1, rank: 10, inScene: true, passesThreshold: true },
    ];
    useSemanticQueryResultStore.getState().setRows(id, rows, [{ sourceId: DATASET_ID, status: "ready" }]);

    render(<NodeDetailsPanel panelId="node-details" />);
    const section = screen.getByRole("region", { name: "Similar notes" });
    const items = within(section).getAllByRole("listitem");
    expect(items).toHaveLength(8);
    expect(items.map((item) => within(item).getAllByRole("button")[0]!.getAttribute("title"))).toEqual([
      "Note 1",
      "Note 2",
      "Note 3",
      "Note 4",
      "Note 5",
      "Note 6",
      "Note 7",
      "Note 8",
    ]);

    // Open opens the note in Obsidian with the click event (without selecting).
    fireEvent.click(within(items[1]!).getByRole("button", { name: "Open Note 2" }), { metaKey: true });
    expect(openNote).toHaveBeenCalledTimes(1);
    expect(openNote).toHaveBeenCalledWith("notes/Note 2.md", expect.objectContaining({ metaKey: true }));
    expect([...useSelectionStore.getState().nodes]).toEqual([noteId(0)]);

    // Clicking the note selects it.
    fireEvent.click(within(items[0]!).getByRole("button", { name: "Note 1" }));
    expect([...useSelectionStore.getState().nodes]).toEqual([noteId(1)]);
  });
});
