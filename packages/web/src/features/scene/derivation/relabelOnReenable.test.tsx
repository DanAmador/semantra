// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn() }),
}));

import { useDerivationSync } from "./useDerivationSync";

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
import { useLabelVisualSync } from "@/features/scene/graph/view/Graph/Coordinator/useLabelVisualSync";
import { setStructuralEnabled } from "@/features/scene/query-explorer/structuralQueryControls";
import { goToBlock } from "@/features/scene/sequence/sequencePlayer";
import { queryClient } from "@/shared/api/queryClient";
import { useLabelStore } from "@/shared/store/labelStore";

/**
 * Bug (found by the undo work, reproduces with the timeline alone): a cached remote
 * query switched back on (timeline `[`/`]`, a toggle, undo) came back WITHOUT labels
 * until T was pressed twice. These pin the store half: the respawn keeps `labelsEnabled`
 * and the derivation authority labels the re-enabled query, so the label store is right.
 * The loss was in the renderer (see LabelInjector.test.tsx). Mounts the real derivation
 * authority and the real label reconciler over the real stores; the imported sample keeps
 * it offline.
 */
const SAMPLE_TEXT = readFileSync(
  resolve(__dirname, "../../../../public/samples/obsidian-library-linker.graph.json"),
  "utf8",
);

const mountLabelPipeline = () =>
  renderHook(() => {
    useDerivationSync();
    useLabelVisualSync({ accumulatorRef: { current: {} as never }, brain: useGraphStore.getState().brain });
  });

const labelCount = () => useLabelStore.getState().labels.size;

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

const labeled = (ids: Iterable<string>) => {
  const labels = useLabelStore.getState().labels;
  return [...ids].filter((id) => labels.has(id)).length;
};

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useLabelStore.getState().clear();
  queryClient.clear();
});

afterEach(cleanup);

describe("labels survive switching a cached query off and on", () => {
  it("a one-Enter lookup's labels come back when the query is switched back on", async () => {
    mountLabelPipeline();
    const query = await act(runLookup);
    expect(query.labelsEnabled).toBe(true);
    await vi.waitFor(() => expect(labelCount()).toBe(22));

    await act(() => setStructuralEnabled(query.id, false));
    await vi.waitFor(() => expect(labelCount()).toBe(0));

    await act(() => setStructuralEnabled(query.id, true));
    expect(useGraphStore.getState().brain.graph.order).toBe(22);
    await vi.waitFor(() => expect(labelCount()).toBe(22));
  });
});

describe("labels survive timeline block navigation", () => {
  it("a query switched back on by visiting its block again keeps its labels", async () => {
    mountLabelPipeline();
    const first = await act(() => runLookup("BibleEpubImportService"));
    const second = await act(() => runLookup("TranslationService"));
    const secondIds = [...(useNamedQueryStore.getState().status[second.handle]?.materializations ?? [])]
      .flatMap((m) => m.payload.nodes.map((n) => String(n.id)));
    expect(secondIds.length).toBeGreaterThan(0);
    await vi.waitFor(() => expect(labeled(secondIds)).toBe(secondIds.length));

    const sequence = {
      id: "seq",
      title: "Two steps",
      blocks: [
        { id: "b1", enables: [first.handle] },
        { id: "b2", enables: [first.handle, second.handle] },
      ],
    };
    await act(async () => {
      await goToBlock(sequence, 0);
    });
    await vi.waitFor(() => expect(labeled(secondIds)).toBe(0));

    await act(async () => {
      await goToBlock(sequence, 1);
    });
    expect(secondIds.every((id) => useGraphStore.getState().brain.graph.hasNode(id))).toBe(true);
    await vi.waitFor(() => expect(labeled(secondIds)).toBe(secondIds.length));
  });
});
