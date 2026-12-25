import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const vault = vi.hoisted(() => ({ ready: new Set<() => void>() }));
vi.mock("./hostVaultSync", () => ({
  presentHostVaultDatasetId: () => "imported-vault-abc",
  onHostVaultReady: (listener: () => void) => {
    vault.ready.add(listener);
    return () => vault.ready.delete(listener);
  },
}));
vi.mock("@/entities/query/lib/runNamedQuery", () => ({ runNamedQuery: vi.fn(async () => ({ resultId: "r", count: 0 })) }));
vi.mock("@/features/scene/query-explorer/structuralQueryControls", () => ({
  setStructuralEnabled: vi.fn(async (id: string, enabled: boolean) => useNamedQueryStore.getState().setEnabled(id, enabled)),
  removeStructuralQuery: vi.fn((id: string) =>
    useNamedQueryStore.setState((state) => ({ queries: state.queries.filter((query) => query.id !== id) })),
  ),
}));
vi.mock("@/entities/query/lib/importedConnector/datasetStore", () => ({
  getImportedDataset: () => ({ name: "Vault", index: { nodes: new Map([["imported-vault-abc:tag:travel", {}]]) } }),
}));
vi.mock("@/entities/source/sceneDataSourceStore", () => ({
  useSceneDataSourceStore: { getState: () => ({ attachedSources: new Map([["imported-vault-abc", { connectorId: "imported", sourceName: "Vault" }]]) }) },
}));

import { showOnlyVaultItems } from "./vaultDrop";
import { cancelShownRestore, isVaultFolder, shownLine, startShownMemory, toRemembered, vaultShown } from "./vaultShown";

import { runNamedQuery } from "@/entities/query/lib/runNamedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { browserHost } from "@/shared/host/browserHost";
import { createHostValue, type HostPort } from "@/shared/host/hostPort";
import { useHostShownStore } from "@/shared/store/hostShownStore";

const ID = "imported-vault-abc";
const note = (path: string) => ({ path, text: "", modified: 1, size: 0, refs: [], tags: [] });
const isFolder = (path: string) => path === "Travel";
const queries = () => useNamedQueryStore.getState().queries;
const line = () => shownLine(vaultShown(queries(), ID), isFolder);

describe("what the pane shows, and keeps across a reload (ticket 318)", () => {
  let kept: unknown;
  let host: HostPort;
  beforeEach(() => {
    kept = null;
    useNamedQueryStore.setState({ queries: [] });
    host = {
      ...browserHost,
      kind: "obsidian",
      vault: createHostValue({ name: "V", notes: [note("Travel/Lisbon.md"), note("Travel/Kyoto.md")] }),
      viewMemory: { read: () => kept, write: (value) => (kept = value) },
    };
  });
  afterEach(() => {
    vault.ready.clear();
    vi.clearAllMocks();
  });

  const start = () => {
    const stop = startShownMemory(host);
    for (const listener of [...vault.ready]) listener();
    return stop;
  };

  it("says a note, a folder and a mix, by what the real drop wrote", async () => {
    await showOnlyVaultItems(ID, { notes: ["Travel/Lisbon.md"], folders: [] });
    expect(line()).toBe("Lisbon and its links");
    await showOnlyVaultItems(ID, { notes: [], folders: ["Travel"] });
    expect(line()).toBe("The Travel folder");
    await showOnlyVaultItems(ID, { notes: ["Travel/Lisbon.md", "Travel/Kyoto.md"], folders: ["Travel"] });
    expect(line()).toBe("2 notes and 1 folder");
  });

  it("says nothing for the whole vault, and nothing when nothing of the vault is asked for", () => {
    expect(line()).toBeNull();
    expect(shownLine({ kind: "whole" }, isFolder)).toBeNull();
    expect(toRemembered(vaultShown(queries(), ID), isFolder)).toBeNull();
  });

  it("keeps what was shown, names it, and asks for it again after a reload", async () => {
    const stop = start();
    await showOnlyVaultItems(ID, { notes: ["Travel/Lisbon.md"], folders: [] }, { hops: 2 });
    expect(kept).toEqual({ kind: "items", notes: ["Travel/Lisbon.md"], folders: [], hops: 2, picks: [] });
    expect(useHostShownStore.getState().nodeIds).toEqual([expect.stringContaining("Travel/Lisbon.md")]);
    stop();
    // A reload: the queries are gone, the host's store is not.
    useNamedQueryStore.setState({ queries: [] });
    vi.mocked(runNamedQuery).mockClear();
    const again = start();
    await vi.waitFor(() => expect(runNamedQuery).toHaveBeenCalledOnce());
    expect(line()).toBe("Lisbon and its links");
    again();
  });

  it("says and keeps a pick, and asks the same lookup again after a reload", async () => {
    kept = { kind: "items", notes: [], folders: [], hops: 1, picks: [{ path: "tag:travel", label: "travel", depth: 1 }] };
    const stop = start();
    await vi.waitFor(() => expect(useHostShownStore.getState().restoring).toBe(false));
    expect(line()).toBe("#travel and its links");
    expect(queries()[0]?.producer).toMatchObject({ plan: { operation: { kind: "lookup", depth: 1, direction: "both" } } });
    expect(kept).toMatchObject({ picks: [{ path: "tag:travel", depth: 1 }] });
    stop();
  });

  it("names a note brought alone without links, and a folder that holds only canvases as a folder", () => {
    const only = { path: "Travel/Lisbon.md", label: "Lisbon", depth: 0 as const };
    expect(shownLine({ kind: "items", roots: [], hops: 1, picks: [only] }, isFolder)).toBe("Lisbon");
    host = { ...host, vault: createHostValue({ name: "V", notes: [], canvases: [{ path: "Boards/Trip.canvas", text: "", modified: 1, size: 0 }] }) };
    const boards = { kind: "items" as const, roots: [{ path: "Boards", label: "Boards" }], hops: 1 as const, picks: [] };
    expect(shownLine(boards, isVaultFolder(host))).toBe("The Boards folder");
    expect(toRemembered(boards, isVaultFolder(host))).toMatchObject({ folders: ["Boards"] });
  });

  it("asks for nothing on a reopen in the same session: the queries are still there", async () => {
    await showOnlyVaultItems(ID, { notes: ["Travel/Lisbon.md"], folders: [] });
    kept = { kind: "whole" };
    vi.mocked(runNamedQuery).mockClear();
    start()();
    expect(runNamedQuery).not.toHaveBeenCalled();
  });

  it("leaves the start card to a note deleted since, and to a command that says what to see", async () => {
    kept = { kind: "items", notes: ["Gone.md"], folders: [], hops: 1 };
    start()();
    await vi.waitFor(() => expect(useHostShownStore.getState().restoring).toBe(false));
    expect(queries()).toEqual([]);
    kept = { kind: "items", notes: ["Travel/Lisbon.md"], folders: [], hops: 1 };
    const stop = startShownMemory(host);
    cancelShownRestore();
    for (const listener of [...vault.ready]) listener();
    expect(queries()).toEqual([]);
    stop();
  });
});
