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
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { noteGroupsQueryId, noteGroupSinks } from "@/entities/query/model/noteGroups";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { WAITS_FOR_SIMILAR } from "@/features/scene/query-explorer/noteGroupsDoor";
import { browserHost } from "@/shared/host/browserHost";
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
    vi.spyOn(toast, "info");
    vi.mocked(embedRest).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ embedding: recalled(12).embedding, made: 12, unembedded: [], loaded: true });
        }),
    );
  });
  afterEach(() => {
    stops.forEach((stop) => stop());
    forgetHostVault();
    useNamedQueryStore.getState().clear();
    useSceneDataSourceStore.setState({ attachedSources: new Map() });
    useImportedDatasetStore.setState({ datasets: new Map() });
    useGraphStore.getState().resetScene();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("asked before the vault is in, over a part-read vault: waits for Similar, then groups every note", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(4));
    start();
    run();
    vault.set(snapshot());

    await vi.waitFor(() => expect(toast.info).toHaveBeenCalledWith(WAITS_FOR_SIMILAR, { id: "semantra-similar-waits" }));
    expect(useNamedQueryStore.getState().queries.some(({ producer }) => producer.kind === "noteGroups")).toBe(false);
    expect(sinks()).toEqual([]);
    // Nothing was drawn, so no pass had started: asking is what starts it.
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledOnce());

    // Still reading: said again, and still nothing made.
    run();
    await vi.waitFor(() => expect(toast.info).toHaveBeenCalledTimes(2));
    expect(sinks()).toEqual([]);

    finish();
    await vi.waitFor(() => {
      run();
      expect(sinks()).toHaveLength(6);
    });
    // The vault had nothing drawn, so it was shown.
    await vi.waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBeGreaterThanOrEqual(NOTES.length));
  });

  it("on a vault already read, sorts it into 6 sinks at once", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(12));
    start();
    vault.set(snapshot());
    await vi.waitFor(() => expect(hostVaultDatasetId()).not.toBeNull());

    run();

    await vi.waitFor(() => expect(sinks()).toHaveLength(6));
    expect(toast.info).not.toHaveBeenCalled();
    expect(embedRest).not.toHaveBeenCalled();
  });
});
