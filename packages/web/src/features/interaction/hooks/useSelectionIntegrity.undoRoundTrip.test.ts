// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn() }),
}));

import { useSelectionIntegrity } from "./useSelectionIntegrity";

import { useGraphStore } from "@/entities/brain/store";
import { attachSourceCommand } from "@/entities/query/command/attachSourceCommand";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { parseRemoteQuery } from "@/entities/query/command/text/parseRemoteQuery";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import {
  __resetQueryHistoryForTest,
  redo,
  undo,
  useQueryHistoryStore,
} from "@/features/interaction/state/queryHistoryStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { queryClient } from "@/shared/api/queryClient";

/**
 * Fix round 1, Important #2 (task review): the K1.2 acceptance test ("undo the
 * query that added the node") was only exercised via a raw `brain.mutate.dropNode`
 * surrogate. This drives the REAL round trip instead: a real `NamedQuery` added
 * through `runQueryCommand`, tracked by the real `queryHistoryStore` (module-level
 * subscription over `useNamedQueryStore`, no instrumentation needed), undone
 * through the real `undo()` -> `applyQuerySnapshot` -> `structuralQueryControls`
 * -> `sceneDataSourceStore.despawnSubgraph` -> `graphStore.removeSource` path,
 * which ref-counted-drops the node from the real brain graph (a genuine
 * `nodeDropped` structural event, not a synthesized one). Same offline sample
 * `relabelOnReenable.test.tsx` uses, so no connector/network mocking is needed.
 *
 * Fix round 2: pruning is synchronous now (no grace-window timer to wait
 * out) — the selection empties in the same tick `undo()` resolves.
 */
const SAMPLE_TEXT = readFileSync(
  resolve(__dirname, "../../../../public/samples/obsidian-library-linker.graph.json"),
  "utf8",
);

const runLookup = async (term = "BibleEpubImportService") => {
  const source = importedConnector.fileImport.importFile({
    name: "obsidian-library-linker.graph.json",
    text: SAMPLE_TEXT,
  });
  const binding = { sourceId: source.sourceId, sourceName: source.sourceName, connectorId: importedConnector.id };
  if (!useSceneDataSourceStore.getState().attachedSources.has(source.sourceId)) {
    await runQueryCommand(attachSourceCommand(binding));
  }
  const proposal = await parseRemoteQuery(`find ${term} depth 1`, {
    knownKinds: [],
    entities: [],
    selectedNodeIds: [],
    selectedEdgeKeys: [],
    dataSources: [{ ...binding, attached: true }],
    activeSourceId: source.sourceId,
  });
  await runQueryCommand({ family: "remote", proposal: proposal! });
  const query = useNamedQueryStore
    .getState()
    .queries.filter((q) => q.producer.kind === "remote")
    .at(-1)!;
  return query;
};

const resultNodeIds = (handle: string): string[] =>
  [...(useNamedQueryStore.getState().status[handle]?.materializations ?? [])].flatMap((m) =>
    m.payload.nodes.map((n) => String(n.id))
  );

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useSelectionStore.setState({
    nodes: new Set<string>(),
    edges: new Set<string>(),
    inspectedNodeId: null,
    dragNodes: new Set<string>(),
  });
  queryClient.clear();
  __resetQueryHistoryForTest();
});

afterEach(async () => {
  cleanup();
  useNamedQueryStore.getState().clear();
  useSelectionStore.getState().clear("all");
  __resetQueryHistoryForTest();
  vi.clearAllMocks();
});

describe("a real undo/redo round trip prunes (and never re-selects) the selection", () => {
  it(
    "undoing the query that added a selected node empties the selection; redo brings the node back without re-selecting it",
    async () => {
      const query = await act(() => runLookup());
      const nodeIds = resultNodeIds(query.handle);
      expect(nodeIds.length).toBeGreaterThan(0);
      const [nodeId] = nodeIds;
      expect(useGraphStore.getState().brain.graph.hasNode(nodeId)).toBe(true);
      expect(useQueryHistoryStore.getState().past).toHaveLength(1);

      renderHook(() => useSelectionIntegrity());
      useSelectionStore.getState().applyNodes(new Set([nodeId]), "replace");
      useSelectionStore.getState().setInspectedNodeId(nodeId);

      expect(await act(() => undo())).toBe(true);
      // The real removal path (`removeSource`'s ref-counted `dropNode`) already
      // ran synchronously inside `applyQuerySnapshot`'s fenced phase, and
      // `useSelectionIntegrity`'s prune is synchronous on that same event —
      // no window to wait out.
      expect(useGraphStore.getState().brain.graph.hasNode(nodeId)).toBe(false);
      expect(useSelectionStore.getState().nodes.size).toBe(0);
      expect(useSelectionStore.getState().inspectedNodeId).toBeNull();

      expect(await act(() => redo())).toBe(true);
      expect(useGraphStore.getState().brain.graph.hasNode(nodeId)).toBe(true);

      // Redo restores the node, not the selection: nothing re-selects it.
      expect(useSelectionStore.getState().nodes.size).toBe(0);
    },
    15000
  );
});
