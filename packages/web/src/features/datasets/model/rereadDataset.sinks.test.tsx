// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The re-run of the Dataset's queries, as the real one unless a test makes it throw.
vi.mock("@/features/scene/query-explorer/structuralQueryControls", async (original) => {
  const actual = await original<typeof import("@/features/scene/query-explorer/structuralQueryControls")>();
  return { ...actual, rerunStructuralQueries: vi.fn(actual.rerunStructuralQueries) };
});

import { asDroppedFile, bikeLiaison, bikeMetadata } from "./__fixtures__/toyBike";
import { importGraphFiles } from "./importGraph";
import { rereadImportedDataset } from "./rereadDataset";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { semanticQueryDescriptor } from "@/entities/query/model/semanticQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useSinkStalenessStore } from "@/features/scene/query-explorer/sinkStalenessStore";
import { rerunStructuralQueries } from "@/features/scene/query-explorer/structuralQueryControls";
import { useSemanticQueryRuntime } from "@/features/scene/query-explorer/useSemanticQueryRuntime";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { queryClient } from "@/shared/api/queryClient";

const SINK = semanticQueryDescriptor("semantic:sink:S", {
  queryText: "user interface",
  threshold01: 0.35,
  limit: 500,
  scope: "attached-scene",
  mode: "sink",
  sinkId: "S",
});
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("a Dataset re-read and the semantic sinks' staleness", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useSceneDataSourceStore.getState().clearAll();
    useGraphStore.getState().resetScene();
    useImportedDatasetStore.getState().clear();
    useSinkStalenessStore.getState().clear();
    queryClient.clear();
    useSceneSessionStore.getState().showScene();
  });
  afterEach(cleanup);

  it("is not counted as nodes the sink has not scored: the re-read's churn leaves no Re-score job", async () => {
    const [imported] = await importGraphFiles([asDroppedFile(bikeLiaison())]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const descriptors = [SINK];
    renderHook(() => useSemanticQueryRuntime({ descriptors, enabled: true, sceneRefreshMode: "manual" }), { wrapper });
    await act(async () => {
      await sleep(700);
    });
    useSinkStalenessStore.getState().clear();

    await act(async () => {
      await rereadImportedDataset(imported!.sourceId, { addFiles: [bikeMetadata()] });
    });
    await act(async () => {
      await sleep(700);
    });

    expect(useSinkStalenessStore.getState().pendingCount).toBe(0);
    expect(useSinkStalenessStore.getState().flush).toBeNull();
  }, 15000);

  const mountSink = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const descriptors = [SINK];
    return renderHook(() => useSemanticQueryRuntime({ descriptors, enabled: true, sceneRefreshMode: "manual" }), { wrapper });
  };

  it("leaves what the person's own nodes had made pending: only the re-read's churn is not counted", async () => {
    const [imported] = await importGraphFiles([asDroppedFile(bikeLiaison())]);
    mountSink();
    await act(async () => {
      await sleep(700);
    });
    const flush = vi.fn();
    // Nodes a query added earlier, waiting for the person's Re-score.
    useSinkStalenessStore.getState().setPending(5, flush);

    await act(async () => {
      await rereadImportedDataset(imported!.sourceId, { addFiles: [bikeMetadata()] });
    });
    await act(async () => {
      await sleep(700);
    });

    expect(useSinkStalenessStore.getState().pendingCount).toBe(5);
    expect(useSinkStalenessStore.getState().flush).toBe(flush);
  }, 15000);

  it("stops absorbing, and tells the sinks to score, when the re-run of the queries throws", async () => {
    const [imported] = await importGraphFiles([asDroppedFile(bikeLiaison())]);
    vi.mocked(rerunStructuralQueries).mockRejectedValueOnce(new Error("the re-run failed"));
    const epoch = useSinkStalenessStore.getState().settledEpoch;

    await expect(rereadImportedDataset(imported!.sourceId, { addFiles: [bikeMetadata()] })).rejects.toThrow("the re-run failed");

    expect(useSinkStalenessStore.getState().absorbing).toBe(0);
    expect(useSinkStalenessStore.getState().settledEpoch).toBe(epoch + 1);
  });
});
