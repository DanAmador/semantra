import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const held = vi.hoisted(() => ({ gate: null as Promise<void> | null }));
vi.mock("./hostVaultSync", () => ({
  hostVaultDatasetId: () => "imported-vault-abc",
  presentHostVaultDatasetId: () => "imported-vault-abc",
  onHostVaultReady: () => () => undefined,
}));
vi.mock("@/entities/query/lib/runNamedQuery", () => ({ runNamedQuery: vi.fn(async () => ({ resultId: "r", count: 0 })) }));
vi.mock("@/features/scene/query-explorer/structuralQueryControls", () => ({
  // The real one re-runs the query on a switch-on: held here, as that run is.
  setStructuralEnabled: vi.fn(async (id: string, enabled: boolean) => {
    useNamedQueryStore.getState().setEnabled(id, enabled);
    if (enabled && held.gate) await held.gate;
  }),
  removeStructuralQuery: vi.fn(),
}));
vi.mock("@/entities/query/lib/importedConnector/datasetStore", () => ({ getImportedDataset: () => ({ name: "Vault" }) }));
vi.mock("@/entities/source/sceneDataSourceStore", () => ({
  useSceneDataSourceStore: { getState: () => ({ attachedSources: new Map([["imported-vault-abc", { connectorId: "imported" }]]) }) },
}));

import { showWholeVault } from "./hostCommands";
import { showOnlyVaultItems } from "./vaultDrop";

import { runNamedQuery } from "@/entities/query/lib/runNamedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { setStructuralEnabled } from "@/features/scene/query-explorer/structuralQueryControls";

describe("Show the whole vault, then a drop while it re-runs the vault's load", () => {
  beforeEach(() => {
    useNamedQueryStore.setState({
      queries: [
        {
          id: "load-1", handle: "load_1", label: "Load", enabled: false,
          producer: { kind: "remote", plan: { kind: "remote", connectorId: "imported", sourceId: "imported-vault-abc", sourceName: "Vault", operation: { kind: "load" } } },
        },
      ],
    } as never);
  });
  afterEach(() => {
    held.gate = null;
    vi.clearAllMocks();
  });

  it("the drop waits for the load's run to end, then switches it off again and runs", async () => {
    let release: () => void = () => undefined;
    held.gate = new Promise<void>((resolve) => (release = resolve));
    const whole = showWholeVault();
    await vi.waitFor(() => expect(setStructuralEnabled).toHaveBeenCalledWith("load-1", true));
    const drop = showOnlyVaultItems("imported-vault-abc", { notes: ["a.md"], folders: [] });
    await Promise.resolve();
    await Promise.resolve();
    expect(runNamedQuery).not.toHaveBeenCalled();
    expect(vi.mocked(setStructuralEnabled).mock.calls).toEqual([["load-1", true]]);
    release();
    await Promise.all([whole, drop]);
    expect(vi.mocked(setStructuralEnabled).mock.calls).toEqual([["load-1", true], ["load-1", false]]);
    expect(runNamedQuery).toHaveBeenCalledOnce();
    expect(vi.mocked(setStructuralEnabled).mock.invocationCallOrder[1]!).toBeLessThan(vi.mocked(runNamedQuery).mock.invocationCallOrder[0]!);
    expect(useNamedQueryStore.getState().queries.find((query) => query.id === "load-1")!.enabled).toBe(false);
  });
});
