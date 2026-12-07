import { describe, expect, it, vi } from "vitest";

const forgetVault = vi.hoisted(() => vi.fn(async (_datasetId: string) => undefined));
vi.mock("./vaultDirectory", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./vaultDirectory")>()),
  forgetVault,
}));

import { OBSIDIAN_CONNECTOR_ENTRY_ID, registerObsidianConnector } from "./registerObsidianConnector";
import { ObsidianConnectPane } from "./ui/ObsidianConnectPane";
import { fileSourceOf, keepFileSources } from "./vaultFileSources";

import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { connectorEntries } from "@/entities/query/model/connectorEntries";
import { connectPaneFor } from "@/features/connectors/connectPanes";

describe("registerObsidianConnector", () => {
  it("registers the Obsidian entry's pane, once however often it is called", () => {
    registerObsidianConnector();
    registerObsidianConnector();
    expect(connectPaneFor(OBSIDIAN_CONNECTOR_ENTRY_ID)).toBe(ObsidianConnectPane);
  });

  it("names the Obsidian entry that takes a connection", () => {
    expect(OBSIDIAN_CONNECTOR_ENTRY_ID).toBe("obsidian");
    const entry = connectorEntries().find((candidate) => candidate.id === OBSIDIAN_CONNECTOR_ENTRY_ID);
    expect(entry?.takes.kind).toBe("connect");
  });

  it("forgets a vault Dataset's folder when the Dataset is removed, and no other Dataset's, once", () => {
    registerObsidianConnector();
    registerObsidianConnector();
    const store = useImportedDatasetStore.getState();
    store.add({ id: "vault-1", name: "Vault · A", readWith: { id: "obsidian" } } as never);
    store.add({ id: "csv-2", name: "people.csv" } as never);
    // A re-read replaces under the same id: not a removal, so the handle stays.
    store.add({ id: "vault-1", name: "Vault · A", readWith: { id: "obsidian" } } as never);
    expect(forgetVault).not.toHaveBeenCalled();
    useImportedDatasetStore.getState().remove("csv-2");
    useImportedDatasetStore.getState().remove("vault-1");
    expect(forgetVault.mock.calls).toEqual([["vault-1"]]);
  });

  it("forgets the sources of a vault Dataset's files with the Dataset, and no other Dataset's", () => {
    registerObsidianConnector();
    const image = { kind: "file", name: "a.png" } as unknown as FileSystemFileHandle;
    keepFileSources("vault-3", new Map([["a.png", image]]));
    keepFileSources("vault-4", new Map([["a.png", image]]));
    const store = useImportedDatasetStore.getState();
    store.add({ id: "vault-3", name: "Vault · C", readWith: { id: "obsidian" } } as never);
    store.add({ id: "vault-4", name: "Vault · D", readWith: { id: "obsidian" } } as never);
    // A re-read replaces under the same id: not a removal, so the sources stay.
    store.add({ id: "vault-3", name: "Vault · C", readWith: { id: "obsidian" } } as never);
    expect(fileSourceOf("vault-3", "a.png")).toBe(image);
    useImportedDatasetStore.getState().remove("vault-3");
    expect(fileSourceOf("vault-3", "a.png")).toBeUndefined();
    expect(fileSourceOf("vault-4", "a.png")).toBe(image);
  });
});

describe("the vault's Panels are deleted (R30)", () => {
  it("registers the Connect pane and no Panel, however often it is called", async () => {
    vi.resetModules();
    const panels = await import("@/features/scene/dock/panelRegistry");
    const connector = await import("./registerObsidianConnector");
    const before = panels.listPanels().map((panel) => panel.id);
    connector.registerObsidianConnector();
    connector.registerObsidianConnector();
    expect(panels.listPanels().map((panel) => panel.id)).toEqual(before);
    expect(panels.panelById("vault-properties")).toBeUndefined();
    expect(panels.panelById("vault-canvases")).toBeUndefined();
    const fresh = await import("@/features/connectors/connectPanes");
    expect(fresh.connectPaneFor(connector.OBSIDIAN_CONNECTOR_ENTRY_ID)).toBeDefined();
    // A fresh copy of the registry and the Panels it imports: slow when the machine is busy.
  }, 30_000);
});
