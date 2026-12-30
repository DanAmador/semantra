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
vi.mock("@/features/datasets/model/importGraph", () => ({ openImportedSource: vi.fn(async () => undefined) }));
vi.mock("@/entities/query/lib/importedConnector/datasetStore", () => ({
  getImportedDataset: () => ({ name: "Vault", index: { nodes: new Map([["imported-vault-abc:tag:travel", {}]]) } }),
}));
vi.mock("@/entities/source/sceneDataSourceStore", () => ({
  useSceneDataSourceStore: { getState: () => ({ attachedSources: new Map([["imported-vault-abc", { connectorId: "imported", sourceName: "Vault" }]]) }) },
}));

import { showOnlyVaultItems } from "./vaultDrop";
import { cancelShownRestore, followedNote, isVaultFolder, shownLine, startShownMemory, toRemembered, vaultShown } from "./vaultShown";

import { runNamedQuery } from "@/entities/query/lib/runNamedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { openImportedSource } from "@/features/datasets/model/importGraph";
import { __resetQueryHistoryForTest, useQueryHistoryStore } from "@/features/interaction/state/queryHistoryStore";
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
    useHostShownStore.setState({ pinned: false, answered: null });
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

  it("keeps the pin and the open note with the view, and lets the pin go with the note", async () => {
    const stop = start();
    await showOnlyVaultItems(ID, { notes: ["Travel/Lisbon.md"], folders: [] });
    useHostShownStore.setState({ pinned: true, answered: "Travel/Lisbon.md" });
    expect(kept).toMatchObject({ notes: ["Travel/Lisbon.md"], pinned: true, open: "Travel/Lisbon.md" });
    stop();
    useNamedQueryStore.setState({ queries: [] });
    useHostShownStore.setState({ pinned: false, answered: null });
    const again = start();
    await vi.waitFor(() => expect(useHostShownStore.getState()).toMatchObject({ restoring: false, pinned: true, answered: "Travel/Lisbon.md" }));
    await showOnlyVaultItems(ID, { notes: ["Travel/Kyoto.md"], folders: [] });
    expect(useHostShownStore.getState().pinned).toBe(false);
    again();
  });

  it("shows a renamed note under its new name, pin and all", async () => {
    let rename: (from: string, to: string) => void = () => undefined;
    host = { ...host, onRename: (listener) => ((rename = listener), () => undefined) };
    const stop = start();
    await showOnlyVaultItems(ID, { notes: ["Travel/Lisbon.md"], folders: [] });
    useHostShownStore.setState({ pinned: true });
    rename("Travel/Lisbon.md", "Travel/Lisboa.md");
    expect(line()).toBe("Lisboa and its links");
    expect(queries()[0]?.label).toBe("From Obsidian: Lisboa");
    expect(useHostShownStore.getState()).toMatchObject({ pinned: true, subject: expect.stringContaining("Travel/Lisboa.md") });
    stop();
  });

  it("follows the open note only while one note's neighbourhood is all that was brought in", async () => {
    await showOnlyVaultItems(ID, { notes: ["Travel/Lisbon.md"], folders: [] }, { hops: 2 });
    expect(followedNote(queries(), ID)).toEqual({ path: "Travel/Lisbon.md", hops: 2 });
    const other = { ...queries()[0], id: "wd", handle: "wd", producer: { kind: "remote", plan: { kind: "remote", sourceId: "wd", operation: { kind: "load" } } } } as never;
    expect(followedNote([...queries(), other], ID)).toBeNull();
    await showOnlyVaultItems(ID, { notes: [], folders: ["Travel"] });
    expect(followedNote(queries(), ID)).toBeNull();
  });

  const brought = (id: string, sourceId: string, operation: object) =>
    ({ id, handle: id, label: id, producer: { kind: "remote", plan: { kind: "remote", connectorId: "imported", sourceId, sourceName: "V", operation } } }) as never;

  it("never follows from a note the person picked in Search: a swap would switch their query off", () => {
    const entity = { id: `${ID}:Travel/Lisbon.md`, label: "Lisbon" };
    expect(followedNote([brought("pick", ID, { kind: "lookup", entity, depth: 1 })], ID)).toBeNull();
  });

  it("names a subject only while its neighbourhood is all there is", async () => {
    const stop = start();
    await showOnlyVaultItems(ID, { notes: ["Travel/Lisbon.md"], folders: [] });
    expect(useHostShownStore.getState().subject).toContain("Travel/Lisbon.md");
    const [drop] = queries();
    for (const other of [brought("wd", "wd", { kind: "load" }), brought("grown", ID, { kind: "expand" })]) {
      useNamedQueryStore.setState({ queries: [drop, other] });
      expect(useHostShownStore.getState()).toMatchObject({ subject: null, nodeIds: [expect.stringContaining("Travel/Lisbon.md")] });
    }
    stop();
  });

  it("brings the last view back with nothing to undo: a pick, and the whole vault", async () => {
    __resetQueryHistoryForTest();
    kept = { kind: "items", notes: [], folders: [], hops: 1, picks: [{ path: "tag:travel", label: "travel", depth: 1 }] };
    const stop = start();
    await vi.waitFor(() => expect(useHostShownStore.getState().restoring).toBe(false));
    await Promise.resolve();
    expect(queries()).toHaveLength(1);
    expect(useQueryHistoryStore.getState().past).toEqual([]);
    stop();
    useNamedQueryStore.setState({ queries: [] });
    kept = { kind: "whole" };
    start()();
    await vi.waitFor(() => expect(openImportedSource).toHaveBeenCalledWith(expect.anything(), true, true, true));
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
