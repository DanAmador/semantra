// @vitest-environment jsdom
// The "Group notes by meaning" command from the vault snapshot to the sinks: the real sync, import, commands and query,
// with only the model faked (`recall` and `embedRest`). The vectors are in the file form core's `toCorpusEmbedding` makes.
import { EMBED_MODEL, encodeInt8, noteDigest, toCorpusEmbedding, type VaultIndexSnapshot } from "@semantra/core";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/entities/query/lib/importedConnector/loadEmbedRunner", () => ({
  loadEmbedRunner: vi.fn(async () => ({ run: async () => true })),
}));
vi.mock("./hostVaultMeaning", () => ({ recall: vi.fn(), embedRest: vi.fn() }));

import { startHostCommands } from "./hostCommands";
import { embedRest, recall } from "./hostVaultMeaning";
import { forgetHostVault, hostVaultDatasetId, startHostVaultSync } from "./hostVaultSync";

import { useGraphStore } from "@/entities/brain/store";
import "@/entities/query/lib/connectors";
import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { noticed } from "@/entities/query/lib/importedConnector/embedNotice";
import { SimilarDeclinedError } from "@/entities/query/lib/importedConnector/hostEmbed";
import { isMeaningPending } from "@/entities/query/lib/importedConnector/meaningPending";
import { liveGroupingLine } from "@/entities/query/model/liveGrouping";
import { noteGroupsQueryId, noteGroupSinks } from "@/entities/query/model/noteGroups";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { groupableDatasets } from "@/features/scene/query-explorer/noteGroupsDoor";
import { cancelNoteGroupsRequest, isNoteGroupsRequested } from "@/features/scene/query-explorer/noteGroupsRequest";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import { createHostCommands, createHostValue, type HostPort } from "@/shared/host/hostPort";

const NOTES = Array.from({ length: 12 }, (_, index) => ({ path: `notes/n${index}.md`, degrees: index * 30 }));

const snapshot = (): VaultIndexSnapshot => ({
  name: "V",
  notes: NOTES.map(({ path }) => ({ path, text: `# ${path}`, modified: 1, size: 10, refs: [], tags: [] })),
});

/** The vectors of the first `count` notes, and the keys of the rest: what `recall` found in the cache. */
const recalled = (count: number) => {
  const notes = NOTES.map(({ path }) => ({ path, text: `# ${path}`, digest: noteDigest(path, `# ${path}`), key: path }));
  const entries = Object.fromEntries(
    NOTES.slice(0, count).map(({ degrees }, index) => {
      const angle = (degrees * Math.PI) / 180;
      return [notes[index]!.digest, { vector: encodeInt8(Float32Array.from([Math.cos(angle), Math.sin(angle)])) }];
    }),
  );
  return {
    notes,
    vectors: new Map(),
    missing: notes.slice(count).map(({ key }) => key),
    embedding: count > 0 ? toCorpusEmbedding({ recipe: { ...EMBED_MODEL, dims: 2 }, entries }, notes.slice(0, count))! : null,
  };
};

const sinks = () => noteGroupSinks(useNamedQueryStore.getState().queries, noteGroupsQueryId(hostVaultDatasetId()!));

describe("Group notes by meaning, the host's command", () => {
  let vault: ReturnType<typeof createHostValue<VaultIndexSnapshot | null>>;
  let commands: ReturnType<typeof createHostCommands>;
  let stops: (() => void)[];
  let finish: () => void;

  const start = () => {
    const host: HostPort = { ...browserHost, kind: "obsidian", vault, readAsset: vi.fn(), onCommand: commands.onCommand };
    stops = [startHostVaultSync(host), startHostCommands(host)];
  };
  const run = () => commands.emit({ kind: "group-by-meaning" });

  beforeEach(() => {
    vault = createHostValue<VaultIndexSnapshot | null>(null);
    commands = createHostCommands();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});
    vi.spyOn(toast, "loading");
    vi.spyOn(toast, "warning");
    vi.spyOn(toast, "dismiss");
    vi.mocked(embedRest).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ embedding: recalled(12).embedding, made: 12, unembedded: [], loaded: true });
        }),
    );
  });
  afterEach(() => {
    cancelNoteGroupsRequest();
    stops.forEach((stop) => stop());
    forgetHostVault();
    useNamedQueryStore.getState().clear();
    useSceneDataSourceStore.setState({ attachedSources: new Map() });
    useImportedDatasetStore.setState({ datasets: new Map() });
    useGraphStore.getState().resetScene();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  const waiting = () =>
    vi.waitFor(() =>
      expect(toast.loading).toHaveBeenCalledWith(
        "Reading your notes. Groups appear when it is done.",
        expect.objectContaining({ id: "semantra-similar", action: expect.objectContaining({ label: "Cancel" }) }),
      ),
    );

  it("asked before the vault is in, over a part-read vault: waits for Similar, then groups every note by itself", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(4));
    start();
    run();
    vault.set(snapshot());

    await waiting();
    // Nothing was drawn, so no pass had started: asking is what starts it.
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledOnce());
    // Asked again while it reads: still one request, one notice, and nothing made.
    run();
    await waiting();
    expect(new Set(vi.mocked(toast.loading).mock.calls.map(([, options]) => options?.id))).toEqual(new Set(["semantra-similar"]));
    expect(sinks()).toEqual([]);

    finish();
    await vi.waitFor(() => expect(sinks()).toHaveLength(6));
    expect(isNoteGroupsRequested()).toBe(false);
    // The vault had nothing drawn, so it was shown, and no folders were laid over the groups.
    await vi.waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBeGreaterThanOrEqual(NOTES.length));
    expect(sinks().every(({ enabled }) => enabled)).toBe(true);
  });

  it.each([
    ["Cancel", () => cancelNoteGroupsRequest()],
    ["another grouping", () => void setLiveGrouping({ keys: [{ kind: "folder" }] })],
    ["the notes going away", () => useSceneDataSourceStore.setState({ attachedSources: new Map() })],
  ])("drops the request on %s, and groups nothing when Similar is ready", async (_name, drop) => {
    vi.mocked(recall).mockResolvedValue(recalled(4));
    start();
    vault.set(snapshot());
    await vi.waitFor(() => expect(hostVaultDatasetId()).not.toBeNull());
    run();
    await waiting();

    drop();
    await vi.waitFor(() => expect(isNoteGroupsRequested()).toBe(false));
    finish();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sinks()).toEqual([]);
  });

  const folder = { keys: [{ kind: "folder" as const }] };
  const liveOn = () => liveGroupingLine(useNamedQueryStore.getState().queries)?.enabled !== false;

  it.each([
    ["the grouping it has, typed again", () => runQueryCommand({ family: "grouping", kind: "add", spec: folder })],
    [
      "a kept line switched on",
      () => useNamedQueryStore.getState().setEnabled("grouping:kept", true),
    ],
  ])("drops the request on %s", async (_name, choose) => {
    vi.mocked(recall).mockResolvedValue(recalled(4));
    start();
    vault.set(snapshot());
    await vi.waitFor(() => expect(hostVaultDatasetId()).not.toBeNull());
    const live = setLiveGrouping(folder);
    useNamedQueryStore.getState().upsert({ ...live, id: "grouping:kept", handle: "kept", enabled: false });
    run();
    await waiting();

    await choose();
    expect(isNoteGroupsRequested()).toBe(false);
    finish();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sinks()).toEqual([]);
    expect(liveOn()).toBe(true);
  });

  // A Dataset drawn while the request waits is not laid out by folder, as the groups are coming.
  it.each([
    ["is cancelled", () => cancelNoteGroupsRequest(), "folder"],
    ["gives its groups", () => finish(), "meaning"],
    ["makes way for another grouping", () => void setLiveGrouping({ keys: [{ kind: "field", field: "tag" }] }), "field"],
  ])("a Dataset opened while the request waits, which then %s, ends up grouped", async (_name, end, grouped) => {
    vi.mocked(recall).mockResolvedValue(recalled(4));
    start();
    vault.set(snapshot());
    await vi.waitFor(() => expect(hostVaultDatasetId()).not.toBeNull());
    run();
    await waiting();
    commands.emit({ kind: "show-vault" });
    await vi.waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBeGreaterThanOrEqual(NOTES.length));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const live = () => liveGroupingLine(useNamedQueryStore.getState().queries);
    expect([live(), isNoteGroupsRequested()]).toEqual([null, true]);

    end();
    if (grouped === "meaning") await vi.waitFor(() => expect(sinks()).toHaveLength(6));
    else await vi.waitFor(() => expect(live()?.producer.keys[0]?.kind).toBe(grouped));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(live()?.producer.keys[0]?.kind ?? "meaning").toBe(grouped);
    finish();
  });

  it("drops the request when Similar fails, which says so", async () => {
    vi.spyOn(toast, "error");
    vi.mocked(recall).mockResolvedValue(recalled(4));
    vi.mocked(embedRest).mockRejectedValue(new Error("The model ran out of memory"));
    start();
    vault.set(snapshot());
    await vi.waitFor(() => expect(hostVaultDatasetId()).not.toBeNull());
    run();

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("ran out of memory"), expect.anything()));
    await vi.waitFor(() => expect(isNoteGroupsRequested()).toBe(false));
    expect(sinks()).toEqual([]);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  // The public edition's door: Similar needs a yes, which its files ask for (`HostPort.readAsset`).
  describe.each(["ask", "off"] as const)("with Similar %s", (at) => {
    let mode: "ask" | "on" | "off";
    let answer: (yes: boolean) => void;

    const startAsking = async () => {
      mode = at;
      const assetsReady = new Set<() => void>();
      const readAsset = vi.fn(async () => {
        const yes = await new Promise<boolean>((resolve) => (answer = resolve));
        mode = yes ? "on" : "off";
        if (!yes) throw new SimilarDeclinedError();
        return new ArrayBuffer(0);
      });
      const host: HostPort = {
        ...browserHost,
        kind: "obsidian",
        vault,
        readAsset,
        onCommand: commands.onCommand,
        similar: { mode: () => mode, openSettings: vi.fn() },
        allowSimilar: () => {
          if (mode !== "off") return;
          mode = "ask";
          for (const listener of assetsReady) listener();
        },
        onAssetsReady: (listener) => {
          assetsReady.add(listener);
          return () => assetsReady.delete(listener);
        },
      };
      setHost(host);
      vi.mocked(recall).mockResolvedValue(recalled(0));
      // The model's first run reads its files, and that asks; `noticed` is what the real runner tells the notice with.
      vi.mocked(embedRest).mockImplementation(async () => {
        try {
          await noticed(() => readAsset())();
        } catch {
          return { embedding: null, made: 0, unembedded: [], loaded: false } as never;
        }
        return { embedding: recalled(12).embedding, made: 12, unembedded: [], loaded: true } as never;
      });
      stops = [startHostVaultSync(host), startHostCommands(host)];
      vault.set(snapshot());
      await vi.waitFor(() => expect(hostVaultDatasetId()).not.toBeNull());
      expect(groupableDatasets().map(({ datasetId }) => datasetId)).toEqual([hostVaultDatasetId()]);
      expect(readAsset).not.toHaveBeenCalled();
      run();
      await vi.waitFor(() => expect(readAsset).toHaveBeenCalledOnce());
      // The question is all there is to see.
      expect(toast.loading).not.toHaveBeenCalled();
      return readAsset;
    };
    afterEach(() => setHost(browserHost));

    it("asks, and on a yes the groups appear by themselves", async () => {
      const readAsset = await startAsking();
      answer(true);
      await vi.waitFor(() => expect(sinks()).toHaveLength(6));
      expect(isNoteGroupsRequested()).toBe(false);
      expect(readAsset).toHaveBeenCalledOnce();
      // No notice outlives the wait.
      const last = (spy: unknown) => vi.mocked(spy as typeof toast.dismiss).mock.invocationCallOrder.at(-1) ?? 0;
      expect(last(toast.dismiss)).toBeGreaterThanOrEqual(last(toast.loading));
    });

    it("on a no leaves nothing waiting and says nothing, and asked again, asks again", async () => {
      const readAsset = await startAsking();
      answer(false);
      await vi.waitFor(() => expect(isNoteGroupsRequested()).toBe(false));
      await vi.waitFor(() => expect(isMeaningPending(hostVaultDatasetId()!)).toBe(false));
      expect(sinks()).toEqual([]);
      expect(toast.loading).not.toHaveBeenCalled();
      expect(toast.warning).not.toHaveBeenCalled();

      run();
      await vi.waitFor(() => expect(readAsset).toHaveBeenCalledTimes(2));
      answer(true);
      await vi.waitFor(() => expect(sinks()).toHaveLength(6));
    });
  });

  it("on a vault already read, sorts it into 6 sinks at once", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(12));
    start();
    vault.set(snapshot());
    await vi.waitFor(() => expect(hostVaultDatasetId()).not.toBeNull());

    run();

    await vi.waitFor(() => expect(sinks()).toHaveLength(6));
    expect(toast.loading).not.toHaveBeenCalled();
    expect(embedRest).not.toHaveBeenCalled();
  });
});
