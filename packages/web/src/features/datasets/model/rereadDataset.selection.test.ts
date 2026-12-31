// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { asDroppedFile, bikeLiaison, PART_IDS } from "./__fixtures__/toyBike";
import { importGraphFiles } from "./importGraph";
import { rereadImportedDataset } from "./rereadDataset";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedSceneId, type ImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useSelectionIntegrity } from "@/features/interaction/hooks/useSelectionIntegrity";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { queryClient } from "@/shared/api/queryClient";

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useSelectionStore.getState().clear();
  queryClient.clear();
  useSceneSessionStore.getState().showScene();
});

/**
 * A re-read takes every node out and puts it back. Seen in real Obsidian (371): Similar became ready
 * just after a note was picked, and the Inspector went back to "Click a note to see its links."
 */
describe("a Dataset re-read and the picked nodes", () => {
  it("keeps the picked nodes the new read still has, and lets go of the one it does not", async () => {
    const [imported] = await importGraphFiles([asDroppedFile(bikeLiaison())]);
    const datasetId = imported!.sourceId as ImportedDatasetId;
    const { unmount } = renderHook(() => useSelectionIntegrity());
    const kept = importedSceneId(datasetId, PART_IDS[0]!);
    const goneRaw = PART_IDS[PART_IDS.length - 1]!;
    useSelectionStore.getState().applyNodes(new Set([kept, importedSceneId(datasetId, goneRaw)]), "replace");
    useSelectionStore.getState().setInspectedNodeId(kept);

    const liaison = bikeLiaison();
    const json = liaison.json as { nodes: { gltf_index: number }[]; edges: { source: number; target: number }[] };
    const fewer = {
      ...json,
      nodes: json.nodes.filter((node) => String(node.gltf_index) !== goneRaw),
      edges: json.edges.filter((edge) => String(edge.source) !== goneRaw && String(edge.target) !== goneRaw),
    };
    await act(async () => {
      await rereadImportedDataset(datasetId, { replaceFiles: [{ name: liaison.name, json: fewer }] });
    });

    expect([...useSelectionStore.getState().nodes]).toEqual([kept]);
    expect(useSelectionStore.getState().inspectedNodeId).toBe(kept);

    // Out of the Scene for good, it is still let go at once.
    act(() => useGraphStore.getState().resetScene());
    expect([...useSelectionStore.getState().nodes]).toEqual([]);
    unmount();
  });
});
