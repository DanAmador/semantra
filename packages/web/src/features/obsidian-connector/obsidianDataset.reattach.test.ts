import { readVault } from "@semantra/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), message: vi.fn(), success: vi.fn() }),
}));

// The remembered folder is the folder picked: the platform's `isSameEntry` says so.
const sameFolder = vi.hoisted(() => ({ isSameEntry: async () => true }) as unknown as FileSystemDirectoryHandle);
vi.mock("./vaultDirectory", () => ({
  recallVault: vi.fn(async () => sameFolder),
  forgetVault: vi.fn(async () => undefined),
}));

import { importVaultBundle } from "./obsidianDataset";

import { useGraphStore } from "@/entities/brain/store";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { queryClient } from "@/shared/api/queryClient";

const bundle = () =>
  readVault("project", [
    { path: "a.md", text: "# A\nSee [[b]].", modified: 1, size: 14 },
    { path: "b.md", text: "# B", modified: 1, size: 3 },
  ]);

const loadQueriesOf = (sourceId: string) =>
  useNamedQueryStore
    .getState()
    .queries.filter(
      (query) =>
        query.producer.kind === "remote" &&
        query.producer.plan.sourceId === sourceId &&
        query.producer.plan.operation.kind === "load",
    );

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
});
afterEach(() => vi.clearAllMocks());

describe("picking a folder again after it was removed from the Scene (093)", () => {
  it("attaches and loads the Dataset it still is, once", async () => {
    const id = await importVaultBundle(bundle(), sameFolder, { reveal: false });
    const nodes = useGraphStore.getState().brain.graph.order;
    expect(nodes).toBeGreaterThan(0);

    await runQueryCommand({ family: "structural", kind: "detach", sourceId: id });
    expect(useGraphStore.getState().brain.graph.order).toBe(0);
    expect(useSceneDataSourceStore.getState().attachedSources.has(id)).toBe(false);

    // The Dataset stayed in the session (a detach never removes it), and the same folder is the same Dataset.
    expect(await importVaultBundle(bundle(), sameFolder, { reveal: false })).toBe(id);
    expect(useSceneDataSourceStore.getState().attachedSources.has(id)).toBe(true);
    await vi.waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(nodes));
    expect(loadQueriesOf(id)).toHaveLength(1);

    // Picked while it is in the Scene, it is read again and nothing more: still one load.
    expect(await importVaultBundle(bundle(), sameFolder, { reveal: false })).toBe(id);
    expect(loadQueriesOf(id)).toHaveLength(1);
  });
});
