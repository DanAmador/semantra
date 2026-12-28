import {
  emptyVectorIndex,
  encodeInt8,
  mergeDelta,
  readObsidianIndex,
  type IndexMarker,
  type VaultIndexSnapshot,
  type VectorEntry,
  type VectorIndex,
} from "@semantra/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/obsidian-connector/obsidianDataset", () => ({
  importVaultBundle: vi.fn(async () => "imported-vault-1"),
  replaceVaultBundle: vi.fn(async () => undefined),
}));
vi.mock("@/entities/source/sceneDataSourceStore", () => ({
  useSceneDataSourceStore: { getState: () => ({ attachedSources: { has: () => true } }) },
}));
vi.mock("@/entities/query/lib/importedConnector/datasetStore", () => ({
  getImportedDataset: vi.fn((id: string) => (id === "imported-vault-1" ? { id } : undefined)),
}));
vi.mock("@/features/obsidian-connector/vaultDirectory", () => ({
  recallVectors: vi.fn(async () => ({ vectors: new Map(), stale: new Set() })),
  rememberVectors: vi.fn(async () => undefined),
  pruneVectors: vi.fn(async () => undefined),
  forgetVectorCache: vi.fn(async () => undefined),
}));
vi.mock("@/features/obsidian-connector/vaultEmbedding", async (original) => ({
  ...(await original<typeof import("@/features/obsidian-connector/vaultEmbedding")>()),
  embedVault: vi.fn(),
  loadVaultModel: vi.fn(async () => undefined),
}));
// The Similar notice, with its one hook captured: what a download step of the model would call.
const notice = vi.hoisted(() => ({
  work: null as (() => void) | null,
  api: {
    reading: vi.fn(),
    vaultReady: vi.fn(),
    readingStopped: vi.fn(),
    readingFailed: vi.fn(),
    elsewhere: vi.fn(),
    onWork: vi.fn(),
  },
}));
vi.mock("@/entities/query/lib/importedConnector/embedNotice", () => ({ embedNotice: notice.api }));

import { askVaultMeaning, forgetHostVault, startHostVaultSync } from "./hostVaultSync";

import { importVaultBundle, replaceVaultBundle } from "@/features/obsidian-connector/obsidianDataset";
import { forgetVectorCache } from "@/features/obsidian-connector/vaultDirectory";
import { embedVault, embeddableNotes } from "@/features/obsidian-connector/vaultEmbedding";
import { browserHost } from "@/shared/host/browserHost";
import {
  createHostValue,
  type HostPort,
  type HostVectorChange,
  type HostVectorClaim,
  type HostVectorIndex,
  type HostVectorRead,
} from "@/shared/host/hostPort";

const A = "# A\n\nApples are red.";
const B = "# B\n\nBananas are yellow.";
const B_EDITED = "# B\n\nBananas are yellow, and sweet.";
const C = "# C\n\nCherries are small.";
const DAY = 24 * 60 * 60 * 1000;

const snapshot = (texts: Record<string, string>): VaultIndexSnapshot => ({
  name: "V",
  notes: Object.entries(texts).map(([path, text]) => ({ path, text, modified: 1, size: text.length, refs: [], tags: [] })),
});
const notesOf = (shot: VaultIndexSnapshot) => embeddableNotes(readObsidianIndex(shot), shot.notes);

/** A deterministic vector per embeddable text, the right length for the recipe. */
const vectorOf = (text: string): string => {
  let seed = 0;
  for (const char of text) seed = (seed * 31 + char.charCodeAt(0)) % 1009;
  return encodeInt8(Float32Array.from({ length: 384 }, (_, index) => Math.sin(seed + index) / 4));
};
const entryOf = (text: string, used = Date.now()): VectorEntry => ({ used, vector: vectorOf(text), passages: [vectorOf(text)] });
/** The vector of a note's raw text: what the test's embedder makes of it, and what the CLI would have saved. */
const V = (raw: string): string => vectorOf(notesOf(snapshot({ "x.md": raw }))[0]!.text);
/** What the CLI would have saved for these texts. */
const cliIndex = (texts: string[], used = Date.now()): VectorIndex => {
  const shot = snapshot(Object.fromEntries(texts.map((text, index) => [`n${index}.md`, text])));
  return mergeDelta(emptyVectorIndex("cli 0.1.0"), Object.fromEntries(notesOf(shot).map((note) => [note.digest, entryOf(note.text, used)])), "cli 0.1.0");
};
const marker = (overrides: Partial<IndexMarker> = {}): IndexMarker => ({ writer: "cli 0.1.0", pid: 4242, host: "there", since: 1, beat: Date.now(), done: 120, total: 500, ...overrides });

/** The shared index file as the host would offer it, in memory: saves merge, and the CLI's doings are moved by hand. */
const fakeIndex = (start: VectorIndex | null = null) => {
  let index: VectorIndex | null = start;
  let others: IndexMarker | null = null;
  let listener: ((change: HostVectorChange) => void) | null = null;
  let claimAnswer: HostVectorClaim = { status: "claimed" };
  /** Runs inside a save, after the file took its entries: where the host's poll can land. */
  const hooks = { onSave: null as null | (() => void) };
  const port = {
    read: vi.fn(async (): Promise<HostVectorRead> => (index ? { kind: "ok", index } : { kind: "missing" })),
    save: vi.fn(async (delta: Readonly<Record<string, VectorEntry>>) => {
      index = mergeDelta(index ?? emptyVectorIndex("plugin 0.1.0"), delta, "plugin 0.1.0");
      hooks.onSave?.();
      return { status: "saved" as const, lost: [] };
    }),
    watch: vi.fn((next: (change: HostVectorChange) => void) => {
      listener = next;
      return () => {
        listener = null;
      };
    }),
    claim: vi.fn(async (): Promise<HostVectorClaim> => claimAnswer),
    beat: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
    others: vi.fn(async () => others),
  } satisfies HostVectorIndex;
  return {
    port,
    hooks,
    held: () => index,
    /** What the next claim answers. */
    setClaim: (next: HostVectorClaim) => {
      claimAnswer = next;
    },
    /** The CLI saved these entries. */
    cliSaves: (more: Record<string, VectorEntry>) => {
      index = mergeDelta(index ?? emptyVectorIndex("cli 0.1.0"), more, "cli 0.1.0");
    },
    setMarker: (next: IndexMarker | null) => {
      others = next;
    },
    /** The host's poll noticed something. */
    poll: (change: HostVectorChange) => listener?.(change),
  };
};

/** The embed pass as the real one reports it: a passage and a made text for each note the cache lacks. */
const embedsLike = () =>
  vi.mocked(embedVault).mockImplementation(async (notes, options) => {
    for (const note of notes.filter((one) => !options?.cached?.has(one.key))) {
      options?.onPassage?.();
      options?.onVectors?.([{ digest: note.digest, vector: vectorOf(note.text), passages: [vectorOf(note.text)] }]);
    }
    return {
      model: "m",
      dtype: "q8",
      dims: 384,
      encoding: "int8-base64",
      vectors: Object.fromEntries(notes.map((note) => [note.path, options?.cached?.get(note.key) ?? vectorOf(note.text)])),
    };
  });

describe("the host vault over the shared vector index (ticket 031)", () => {
  let vault: ReturnType<typeof createHostValue<VaultIndexSnapshot | null>>;
  const hostWith = (fake: ReturnType<typeof fakeIndex>): HostPort => ({ ...browserHost, kind: "obsidian", vault, readAsset: vi.fn(), vectorIndex: fake.port });
  const lastShown = () => vi.mocked(replaceVaultBundle).mock.calls.at(-1)![1];

  beforeEach(() => {
    // The vault embeds once asked (it opens with nothing drawn): these tests are about the pass itself.
    askVaultMeaning();
    vault = createHostValue<VaultIndexSnapshot | null>(null);
    notice.api.onWork.mockImplementation((listener: () => void) => {
      notice.work = listener;
      return () => {
        notice.work = null;
      };
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});
    embedsLike();
  });
  afterEach(() => {
    forgetHostVault();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("opens a vault the CLI indexed with Similar ready and no embedding pass", async () => {
    const shot = snapshot({ "a.md": A, "b.md": B });
    const fake = fakeIndex(cliIndex([A, B]));
    const stop = startHostVaultSync(hostWith(fake));
    vault.set(shot);
    await vi.waitFor(() => expect(importVaultBundle).toHaveBeenCalledOnce());
    // The Scene is fed by the file's note vectors, by each note's current digest.
    const shown = vi.mocked(importVaultBundle).mock.calls[0]![0].embedding!;
    expect(Object.keys(shown.vectors).sort()).toEqual(["a.md", "b.md"]);
    expect(shown.vectors["a.md"]).toBe(V(A));
    expect(shown).toMatchObject({ model: "Xenova/paraphrase-multilingual-MiniLM-L12-v2", dtype: "q8", dims: 384, encoding: "int8-base64" });
    // No pass: no model, no marker, no save, and the old IndexedDB vectors are dropped once.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(embedVault).not.toHaveBeenCalled();
    expect(fake.port.claim).not.toHaveBeenCalled();
    expect(fake.port.save).not.toHaveBeenCalled();
    expect(fake.port.others).not.toHaveBeenCalled();
    expect(notice.api.reading).not.toHaveBeenCalled();
    expect(forgetVectorCache).toHaveBeenCalledOnce();
    stop();
  });

  it("embeds an edited note once, saves it with its passage vectors, and beats the marker while it works", async () => {
    const fake = fakeIndex(cliIndex([A, B]));
    const stop = startHostVaultSync(hostWith(fake));
    vault.set(snapshot({ "a.md": A, "b.md": B_EDITED }));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledOnce());

    expect(embedVault).toHaveBeenCalledOnce();
    const [todo, options] = vi.mocked(embedVault).mock.calls[0]!;
    // Every note is handed over; the one the file already holds is cached, so only the edited one is embedded.
    expect(todo.map((note) => note.path)).toEqual(["a.md", "b.md"]);
    expect([...options!.cached!.values()]).toEqual([V(A)]);
    // Saved once, by the digest of the new text, with its passages, to the file the CLI reads.
    expect(fake.port.save).toHaveBeenCalledOnce();
    const saved = fake.port.save.mock.calls[0]![0];
    const [edited] = notesOf(snapshot({ "b.md": B_EDITED }));
    expect(Object.keys(saved)).toEqual([edited!.digest]);
    expect(saved[edited!.digest]).toMatchObject({ vector: V(B_EDITED), passages: [V(B_EDITED)] });
    expect(fake.held()!.entries[edited!.digest]).toBeDefined();
    // The marker was made by the first work, beaten with the progress, and removed at the end.
    expect(fake.port.claim).toHaveBeenCalledOnce();
    expect(fake.port.release).toHaveBeenCalledOnce();
    // The Scene shows the new vector for the edited note and the CLI's for the other.
    expect(lastShown().embedding!.vectors).toEqual({ "a.md": V(A), "b.md": V(B_EDITED) });
    expect(notice.api.vaultReady).toHaveBeenCalledWith(0);

    // The same snapshot again finds everything in the file: no second pass.
    vault.set(snapshot({ "a.md": A, "b.md": B_EDITED, "z.md": A }));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(embedVault).toHaveBeenCalledOnce();
    stop();
  });

  it("beats the marker from the model's download steps too, which come through the notice", async () => {
    const fake = fakeIndex(cliIndex([A]));
    let finish!: () => void;
    vi.mocked(embedVault).mockImplementation(
      (_notes, options) =>
        new Promise((resolve) => {
          finish = () => resolve({ model: "m", dtype: "q8", dims: 384, encoding: "int8-base64", vectors: { "a.md": V(A), "b.md": V(B) } });
          options?.onVectors?.([{ digest: notesOf(snapshot({ "b.md": B }))[0]!.digest, vector: V(B), passages: [V(B)] }]);
        }),
    );
    const stop = startHostVaultSync(hostWith(fake));
    vault.set(snapshot({ "a.md": A, "b.md": B }));
    await vi.waitFor(() => expect(embedVault).toHaveBeenCalledOnce());
    // No passage embedded yet: a download step of the model is the first work, and it makes the marker.
    expect(fake.port.claim).not.toHaveBeenCalled();
    notice.work!();
    await vi.waitFor(() => expect(fake.port.beat).toHaveBeenCalledOnce());
    expect(fake.port.claim).toHaveBeenCalledOnce();
    finish();
    await vi.waitFor(() => expect(fake.port.release).toHaveBeenCalledOnce());
    expect(notice.work).toBeNull();
    stop();
  });

  it("holds off a pass while another writer's marker is fresh, and says how far it is", async () => {
    const fake = fakeIndex(cliIndex([A]));
    fake.setMarker(marker({ done: 120, total: 500 }));
    const stop = startHostVaultSync(hostWith(fake));
    vault.set(snapshot({ "a.md": A, "b.md": B }));
    await vi.waitFor(() => expect(notice.api.elsewhere).toHaveBeenCalledWith("cli 0.1.0", 120, 500));
    // What the file holds is shown; nothing is embedded, claimed or saved.
    expect(Object.keys(vi.mocked(importVaultBundle).mock.calls[0]![0].embedding!.vectors)).toEqual(["a.md"]);
    expect(embedVault).not.toHaveBeenCalled();
    expect(fake.port.claim).not.toHaveBeenCalled();
    expect(fake.port.save).not.toHaveBeenCalled();
    expect(notice.api.reading).not.toHaveBeenCalled();
    stop();
    // The wait ends with the view.
    expect(notice.api.readingStopped).toHaveBeenCalled();
  });

  it("reads in what the CLI saves as it goes, and embeds what is still missing once its marker clears", async () => {
    const shot = snapshot({ "a.md": A, "b.md": B, "c.md": C });
    const fake = fakeIndex(null);
    fake.setMarker(marker({ done: 0, total: 3 }));
    const stop = startHostVaultSync(hostWith(fake));
    vault.set(shot);
    await vi.waitFor(() => expect(notice.api.elsewhere).toHaveBeenCalledWith("cli 0.1.0", 0, 3));
    expect(embedVault).not.toHaveBeenCalled();

    // Progress alone only moves the notice.
    fake.setMarker(marker({ done: 1, total: 3 }));
    fake.poll({ file: false, others: marker({ done: 1, total: 3 }) });
    expect(notice.api.elsewhere).toHaveBeenLastCalledWith("cli 0.1.0", 1, 3);
    expect(replaceVaultBundle).not.toHaveBeenCalled();

    // The CLI saves A and B: the Scene rescores with them, and still nothing is embedded here.
    const [a, b] = notesOf(shot);
    fake.cliSaves({ [a!.digest]: entryOf(a!.text), [b!.digest]: entryOf(b!.text) });
    fake.poll({ file: true, others: marker({ done: 2, total: 3 }) });
    await vi.waitFor(() => expect(Object.keys(lastShown().embedding!.vectors).sort()).toEqual(["a.md", "b.md"]));
    expect(embedVault).not.toHaveBeenCalled();

    // The CLI stopped before C (a kill): its marker clears, and C alone is embedded.
    fake.setMarker(null);
    fake.poll({ file: false, others: null });
    await vi.waitFor(() => expect(embedVault).toHaveBeenCalledOnce());
    const [todo, options] = vi.mocked(embedVault).mock.calls[0]!;
    expect(todo.map((note) => note.path)).toEqual(["a.md", "b.md", "c.md"]);
    expect([...options!.cached!.values()].sort()).toEqual([V(A), V(B)].sort());
    await vi.waitFor(() => expect(fake.port.save).toHaveBeenCalledOnce());
    expect(Object.keys(fake.port.save.mock.calls[0]![0])).toEqual([notesOf(shot)[2]!.digest]);
    await vi.waitFor(() => expect(Object.keys(lastShown().embedding!.vectors).sort()).toEqual(["a.md", "b.md", "c.md"]));
    stop();
  });

  it("says Similar is ready, and embeds nothing, when the CLI finished everything before its marker cleared", async () => {
    const shot = snapshot({ "a.md": A, "b.md": B });
    const fake = fakeIndex(null);
    fake.setMarker(marker());
    const stop = startHostVaultSync(hostWith(fake));
    vault.set(shot);
    await vi.waitFor(() => expect(notice.api.elsewhere).toHaveBeenCalled());
    fake.cliSaves(Object.fromEntries(notesOf(shot).map((note) => [note.digest, entryOf(note.text)])));
    fake.setMarker(null);
    fake.poll({ file: true, others: null });
    await vi.waitFor(() => expect(notice.api.vaultReady).toHaveBeenCalledWith(0));
    expect(embedVault).not.toHaveBeenCalled();
    expect(Object.keys(lastShown().embedding!.vectors).sort()).toEqual(["a.md", "b.md"]);
    stop();
  });

  it("embeds nothing into a file it cannot read, and keeps what was on show", async () => {
    const fake = fakeIndex(cliIndex([A]));
    const stop = startHostVaultSync(hostWith(fake));
    vault.set(snapshot({ "a.md": A }));
    await vi.waitFor(() => expect(importVaultBundle).toHaveBeenCalledOnce());
    fake.port.read.mockResolvedValue({ kind: "unavailable", why: "busy" });
    vault.set(snapshot({ "a.md": A, "b.md": B }));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledOnce());
    expect(Object.keys(lastShown().embedding!.vectors)).toEqual(["a.md"]);
    expect(embedVault).not.toHaveBeenCalled();
    stop();
  });

  it("writes a newer used for an entry a day old, once, so the 30 day prune spares a note still in the vault", async () => {
    const shot = snapshot({ "a.md": A });
    const fake = fakeIndex(cliIndex([A], Date.now() - 2 * DAY));
    const stop = startHostVaultSync(hostWith(fake));
    vault.set(shot);
    await vi.waitFor(() => expect(fake.port.save).toHaveBeenCalledOnce());
    const touched = fake.port.save.mock.calls[0]![0];
    const [a] = notesOf(shot);
    expect(Object.keys(touched)).toEqual([a!.digest]);
    expect(touched[a!.digest]!.used).toBeGreaterThan(Date.now() - DAY);
    vault.set(snapshot({ "a.md": A, "b.md": A }));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledOnce());
    expect(fake.port.save).toHaveBeenCalledOnce();
    stop();
  });

  it("embeds nothing twice when a poll of the pass's own checkpoint queues a second pass behind it", async () => {
    const texts = { "a.md": A, "b.md": B, "c.md": C };
    const fake = fakeIndex(null);
    let clock = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const embeddedPaths: string[] = [];
    vi.mocked(embedVault).mockImplementation(async (notes, options) => {
      for (const note of notes.filter((one) => !options?.cached?.has(one.key))) {
        embeddedPaths.push(note.path);
        options?.onPassage?.();
        // 16 s per note, so the first note's vector goes out with the 15 second checkpoint.
        clock += 16_000;
        options?.onVectors?.([{ digest: note.digest, vector: vectorOf(note.text), passages: [vectorOf(note.text)] }]);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      return {
        model: "m",
        dtype: "q8",
        dims: 384,
        encoding: "int8-base64",
        vectors: Object.fromEntries(notes.map((note) => [note.path, options?.cached?.get(note.key) ?? vectorOf(note.text)])),
      };
    });
    // The checkpoint's rename lands and the host's poll hears the file move before the save recorded it as its own.
    let once = true;
    fake.hooks.onSave = () => {
      if (!once) return;
      once = false;
      fake.poll({ file: true, others: null });
    };
    const stop = startHostVaultSync(hostWith(fake));
    vault.set(snapshot(texts));
    await vi.waitFor(() => expect(notice.api.vaultReady).toHaveBeenCalled(), { timeout: 2000 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The second pass starts from the file as it is then, with all three vectors, not from the read that queued it.
    expect(embeddedPaths).toEqual(["a.md", "b.md", "c.md"]);
    // And the Scene shows all of them, though the pass that was queued had nothing of its own to make.
    expect(Object.keys(lastShown().embedding!.vectors).sort()).toEqual(["a.md", "b.md", "c.md"]);
    stop();
  });

  it("stops a pass whose first claim finds the CLI's marker, saves what it made, and holds off like the read would have", async () => {
    const fake = fakeIndex(null);
    const embeddedPaths: string[] = [];
    // The CLI began after the read looked for its marker and before the pass's first work.
    vi.mocked(embedVault).mockImplementation(async (notes, options) => {
      fake.setMarker(marker({ done: 0, total: 3 }));
      fake.setClaim({ status: "busy", marker: marker({ done: 0, total: 3 }) });
      notice.work?.();
      for (const note of notes) {
        options?.signal?.throwIfAborted();
        embeddedPaths.push(note.path);
        options?.onPassage?.();
        options?.onVectors?.([{ digest: note.digest, vector: vectorOf(note.text), passages: [vectorOf(note.text)] }]);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return { model: "m", dtype: "q8", dims: 384, encoding: "int8-base64", vectors: {} };
    });
    const stop = startHostVaultSync(hostWith(fake));
    vault.set(snapshot({ "a.md": A, "b.md": B, "c.md": C }));
    await vi.waitFor(() => expect(notice.api.elsewhere).toHaveBeenCalledWith("cli 0.1.0", 0, 3));
    await new Promise((resolve) => setTimeout(resolve, 60));
    // Only the first note was made, before the claim's answer came back; the rest is the CLI's to make.
    expect(embeddedPaths).toEqual(["a.md"]);
    expect(Object.keys(fake.held()?.entries ?? {})).toHaveLength(1);
    expect(embedVault).toHaveBeenCalledOnce();
    expect(notice.api.readingFailed).not.toHaveBeenCalled();
    // The wait is still on the notice: the pass's end did not clear it.
    expect(notice.api.readingStopped).not.toHaveBeenCalled();
    expect(fake.port.release).not.toHaveBeenCalled();

    // The CLI finishes and clears its marker: the wait ends in one more pass over what is left.
    fake.setMarker(null);
    fake.setClaim({ status: "claimed" });
    embedsLike();
    fake.poll({ file: true, others: null });
    await vi.waitFor(() => expect(notice.api.vaultReady).toHaveBeenCalledWith(0));
    expect(Object.keys(fake.held()!.entries)).toHaveLength(3);
    stop();
  });

  it("writes a newer used again once the last one is a day old, so a session open for weeks keeps its notes from the prune", async () => {
    const shot = snapshot({ "a.md": A });
    const fake = fakeIndex(cliIndex([A], Date.now() - 2 * DAY));
    let clock = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const stop = startHostVaultSync(hostWith(fake));
    vault.set(shot);
    await vi.waitFor(() => expect(fake.port.save).toHaveBeenCalledOnce());
    // Obsidian stays open; 29 days later the vault is read again, and the entry (touched on day 0) is 29 days old.
    clock += 29 * DAY;
    vault.set(snapshot({ "a.md": A, "b.md": A }));
    await vi.waitFor(() => expect(fake.port.save).toHaveBeenCalledTimes(2));
    const [a] = notesOf(shot);
    expect(Object.keys(fake.port.save.mock.calls[1]![0])).toEqual([a!.digest]);
    expect(fake.port.save.mock.calls[1]![0][a!.digest]!.used).toBe(clock);
    // Read again at once, the second touch is not written a third time.
    vault.set(snapshot({ "a.md": A, "b.md": A, "c.md": A }));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fake.port.save).toHaveBeenCalledTimes(2);
    stop();
  });

  it("drops the old IndexedDB vectors once per session, and not at all under a host without the shared index", async () => {
    const fake = fakeIndex(cliIndex([A]));
    const first = startHostVaultSync(hostWith(fake));
    first();
    const second = startHostVaultSync(hostWith(fake));
    second();
    expect(forgetVectorCache).toHaveBeenCalledOnce();
    forgetHostVault();
    vi.clearAllMocks();
    const plain = startHostVaultSync({ ...browserHost, kind: "obsidian", vault, readAsset: vi.fn() });
    plain();
    expect(forgetVectorCache).not.toHaveBeenCalled();
  });

  it("listens to the folder only while the sync runs", async () => {
    const fake = fakeIndex(cliIndex([A]));
    const stop = startHostVaultSync(hostWith(fake));
    expect(fake.port.watch).toHaveBeenCalledOnce();
    stop();
    fake.poll({ file: true, others: null });
    vault.set(snapshot({ "a.md": A }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(importVaultBundle).not.toHaveBeenCalled();
  });
});
