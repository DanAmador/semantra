import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ID = "imported-vault-abc";
const world = vi.hoisted(() => ({ read: null as Promise<void> | null, dataset: new Set<string>(), arrive: null as (() => void) | null }));
vi.mock("./hostVaultSync", () => ({
  hostVaultDatasetId: () => "imported-vault-abc",
  presentHostVaultDatasetId: () => "imported-vault-abc",
  onHostVaultReady: () => () => undefined,
  vaultReadSettled: async () => world.read ?? undefined,
}));
vi.mock("@/features/scene/camera/resultFraming", () => ({ claimFrameRequest: vi.fn(() => () => undefined), isBlockFramingActive: () => false }));
vi.mock("@/entities/query/lib/runNamedQuery", () => ({ runNamedQuery: vi.fn(async () => undefined) }));
vi.mock("@/features/scene/query-explorer/structuralQueryControls", () => ({
  setStructuralEnabled: vi.fn(async (id: string, enabled: boolean) => useNamedQueryStore.getState().setEnabled(id, enabled)),
  removeStructuralQuery: vi.fn((id: string) =>
    useNamedQueryStore.setState((state) => ({ queries: state.queries.filter((query) => query.id !== id) })),
  ),
}));
vi.mock("@/entities/brain/store", () => ({ useGraphStore: { getState: () => ({ brain: { graph: { hasNode: () => true } } }) } }));
vi.mock("@/entities/brain/store/graphEventDispatcher", () => ({ subscribeGraphEvents: () => () => undefined }));
vi.mock("@/entities/query/lib/importedConnector/datasetStore", () => ({
  getImportedDataset: () => ({ name: "Vault", index: { nodes: { has: (id: string) => world.dataset.has(id) } } }),
  useImportedDatasetStore: { subscribe: (listener: () => void) => ((world.arrive = listener), () => undefined) },
}));
vi.mock("@/entities/source/sceneDataSourceStore", () => ({
  useSceneDataSourceStore: { getState: () => ({ attachedSources: new Map([["imported-vault-abc", { connectorId: "imported", sourceName: "Vault" }]]) }) },
}));

import { FOLLOW_REST_MS, startFollowActiveNote } from "./hostActiveNote";
import { showNoteAndLinks } from "./hostCommands";
import { forgetSceneOpen, markOpenedFromScene } from "./sceneOpenMemory";
import { shownNote, vaultShown } from "./vaultShown";

import { runNamedQuery } from "@/entities/query/lib/runNamedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useQueryHistoryStore } from "@/features/interaction/state/queryHistoryStore";
import { claimFrameRequest } from "@/features/scene/camera/resultFraming";
import { browserHost } from "@/shared/host/browserHost";
import { createHostValue } from "@/shared/host/hostPort";
import { useHostShownStore } from "@/shared/store/hostShownStore";

const shown = () => shownNote(vaultShown(useNamedQueryStore.getState().queries, ID));

describe("one note and its links follows the open note", () => {
  const activeNote = createHostValue<string | null>(null);
  let stop = () => {};
  const open = async (path: string, rest = FOLLOW_REST_MS + 50) => {
    activeNote.set(path);
    await vi.advanceTimersByTimeAsync(rest);
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    world.read = null;
    world.dataset = new Set(["a.md", "b.md", "c.md"].map((path) => `${ID}:${path}`));
    useNamedQueryStore.setState({ queries: [], status: {} });
    useHostShownStore.setState({ nodeIds: [], subject: null, restoring: false, pinned: false, answered: null });
    activeNote.set("a.md");
    stop = startFollowActiveNote({ ...browserHost, kind: "obsidian", activeNote });
    await showNoteAndLinks(ID, "a.md", 2);
    await vi.advanceTimersByTimeAsync(0);
    useQueryHistoryStore.setState({ past: [], future: [] });
  });
  afterEach(() => {
    stop();
    forgetSceneOpen();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("swaps to the note opened, at the same depth, with one Query, no undo step and no frame of one dot", async () => {
    await open("b.md");
    await open("c.md");
    expect(shown()).toEqual({ path: "c.md", hops: 2 });
    expect(useNamedQueryStore.getState().queries).toHaveLength(1);
    expect(useQueryHistoryStore.getState().past).toEqual([]);
    expect(claimFrameRequest).not.toHaveBeenCalled();
  });

  it("swaps once, to the last, when notes are opened quickly", async () => {
    const before = useNamedQueryStore.getState().queries[0];
    await open("b.md", 40);
    expect(useNamedQueryStore.getState().queries[0]).toBe(before);
    await open("c.md");
    expect(shown()?.path).toBe("c.md");
  });

  it("holds while pinned, and shows the open note again when let go", async () => {
    useHostShownStore.setState({ pinned: true });
    await open("b.md");
    expect(shown()?.path).toBe("a.md");
    useHostShownStore.setState({ pinned: false, answered: null });
    await vi.advanceTimersByTimeAsync(FOLLOW_REST_MS + 50);
    expect(shown()?.path).toBe("b.md");
  });

  it("stays for a note opened from the graph", async () => {
    markOpenedFromScene("b.md");
    await open("b.md");
    expect(shown()?.path).toBe("a.md");
  });

  it("keeps the view for a note the vault's Dataset lacks, and swaps when it arrives", async () => {
    await open("new.md");
    expect(shown()?.path).toBe("a.md");
    world.dataset.add(`${ID}:new.md`);
    world.arrive?.();
    await vi.advanceTimersByTimeAsync(FOLLOW_REST_MS + 50);
    expect(shown()?.path).toBe("new.md");
  });

  it("does not swap away a note asked for while another waits for its import", async () => {
    await open("new.md");
    await showNoteAndLinks(ID, "c.md", 1);
    world.dataset.add(`${ID}:new.md`);
    world.arrive?.();
    await vi.advanceTimersByTimeAsync(FOLLOW_REST_MS + 50);
    expect(shown()?.path).toBe("c.md");
  });

  it("ends on the note gone back to while another's swap waited behind a slow one", async () => {
    let drawn: () => void = () => undefined;
    vi.mocked(runNamedQuery).mockImplementationOnce(() => new Promise((resolve) => (drawn = () => resolve(undefined as never))));
    await open("b.md");
    await open("c.md");
    await open("b.md", 10);
    drawn();
    await vi.advanceTimersByTimeAsync(FOLLOW_REST_MS + 50);
    expect(shown()?.path).toBe("b.md");
  });

  it("gives way to what the person asked for while the swap waited for a read", async () => {
    let read: () => void = () => undefined;
    world.read = new Promise((resolve) => (read = resolve));
    await open("b.md");
    await showNoteAndLinks(ID, "c.md", 1);
    read();
    await vi.advanceTimersByTimeAsync(FOLLOW_REST_MS * 3);
    expect(shown()).toEqual({ path: "c.md", hops: 1 });
    // Asked again for the note already shown says the same.
    world.read = new Promise((resolve) => (read = resolve));
    await open("a.md");
    await showNoteAndLinks(ID, "c.md", 1);
    read();
    await vi.advanceTimersByTimeAsync(FOLLOW_REST_MS * 3);
    expect(shown()?.path).toBe("c.md");
    // The next note opened is followed as ever.
    world.read = null;
    await open("b.md");
    expect(shown()?.path).toBe("b.md");
  });

  it("only moves the camera when more than one note's neighbourhood is shown", async () => {
    useNamedQueryStore.setState({ queries: [] });
    await open("b.md");
    expect(shown()).toBeNull();
    expect(claimFrameRequest).toHaveBeenCalledWith([`${ID}:b.md`]);
  });
});
