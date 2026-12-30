// @vitest-environment jsdom
import { clusterNotes, cosine, EMBED_MODEL, encodeInt8, noteDigest, readVault, toCorpusEmbedding } from "@semantra/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { groupByMeaning, setNoteGroupCount } from "./groupByMeaning";
import { QueryDefinitionEditor } from "./registry/QueryDefinitionEditor";
import { deleteQueryRow } from "./registry/queryRowCommands";
import { useQueryRegistry } from "./registry/useQueryRegistry";
import { setStructuralEnabled } from "./structuralQueryControls";
import { useSemanticQueryRuntime } from "./useSemanticQueryRuntime";

import { useGraphStore } from "@/entities/brain/store";
import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { datasetMeaning } from "@/entities/query/lib/importedConnector/meaning";
import { LIVE_GROUPING_ID } from "@/entities/query/model/groupingIds";
import { noteGroupsQueryId, noteGroupSinks, type NoteGroupsQuery } from "@/entities/query/model/noteGroups";
import { readDatasetAnchorSinkId } from "@/entities/query/model/semanticQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { hydrateWorkspace, serializeWorkspace } from "@/entities/workspace/workspaceDoc";
import { __resetQueryHistoryForTest, redo, undo, useQueryHistoryStore } from "@/features/interaction/state/queryHistoryStore";
import { importVaultBundle } from "@/features/obsidian-connector/obsidianDataset";
import { useQuerySinkForces } from "@/features/scene/derivation/useQuerySinkForces";
import {
  resolveSemanticShellRadiusMapping,
  resolveSemanticShellSinkRadius,
} from "@/features/scene/graph/simulation/forces/semanticShellFieldForce";
import { useSimulationSemanticRuntime } from "@/features/scene/graph/simulation/hooks/controllers/useSimulationSemanticRuntime";
import { useSemanticQueryDescriptors } from "@/features/scene/hooks/useSemanticQueryDescriptors";
import { clearSemanticSinks } from "@/features/scene/ui/semanticSinkInteractions";
import { useSimulationConfigStore } from "@/shared/store";

vi.mock("@/entities/query/lib/importedConnector/loadEmbedRunner", () => ({
  loadEmbedRunner: vi.fn(async () => ({ run: async () => true })),
}));

/** Six clumps of four notes around the circle, and one stray between the first two, nearer the first. */
const NOTES = [
  ...[0, 1, 2, 3, 4, 5].flatMap((clump) =>
    [0, 2, -3, 5].map((offset, note) => ({ title: `Clump ${clump} note ${note}`, degrees: clump * 60 + offset })),
  ),
  { title: "Stray", degrees: 26 },
];

const importVault = (name: string, embedded = true): Promise<string> | string => {
  const files = NOTES.map(({ title }) => ({
    path: `notes/${title}.md`,
    text: `# ${title}\nA note in ${name}.`,
    modified: 0,
    size: 40,
  }));
  const bundle = readVault(name, files);
  const notes = files.map(({ path, text }) => ({ path, digest: noteDigest(path, text) }));
  if (embedded) {
    bundle.embedding = toCorpusEmbedding(
      {
        recipe: { ...EMBED_MODEL, dims: 2 },
        entries: Object.fromEntries(
          NOTES.map(({ degrees }, index) => {
            const angle = (degrees * Math.PI) / 180;
            return [notes[index]!.digest, { vector: encodeInt8(Float32Array.from([Math.cos(angle), Math.sin(angle)])) }];
          }),
        ),
      },
      notes,
    )!;
  }
  return importVaultBundle(bundle, undefined, { reveal: false });
};

const queries = () => useNamedQueryStore.getState().queries;
const groupQuery = (sourceId: string) =>
  queries().find(({ id }) => id === noteGroupsQueryId(sourceId)) as NoteGroupsQuery | undefined;
const sinksOf = (sourceId: string) => noteGroupSinks(queries(), noteGroupsQueryId(sourceId));
const vaultGroups = (sourceId: string, count: number) =>
  clusterNotes(datasetMeaning(getImportedDataset(sourceId)!)!.vectors, count);
const anchorOf = (sink: { id: string }) => readDatasetAnchorSinkId(sink.id)!.nodeId;
const titleOf = (sourceId: string, noteId: string) => noteId.slice(`${sourceId}:notes/`.length, -".md".length);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The scoring and what the simulation then pulls, as the Scene mounts them. */
const mountScene = () => {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => {
      useSemanticQueryRuntime({ descriptors: useSemanticQueryDescriptors() });
      return useSimulationSemanticRuntime({ brain: useGraphStore.getState().brain });
    },
    { wrapper },
  );
  /** Each note, with the sinks that pull it. */
  return () => {
    const pulls = new Map<string, string[]>();
    for (const [sinkId, influence] of result.current.semanticInfluenceBySink) {
      for (const [noteId, value] of influence) {
        if (value > 0) pulls.set(noteId, [...(pulls.get(noteId) ?? []), readDatasetAnchorSinkId(sinkId)!.nodeId]);
      }
    }
    return pulls;
  };
};
const expectedPulls = (sourceId: string, count: number) =>
  new Map(vaultGroups(sourceId, count).flatMap((group) => group.memberIds.map((id) => [id, [group.centralNoteId]] as const)));

beforeEach(() => {
  useSimulationConfigStore.setState((state) => ({
    forceSpecs: state.forceSpecs.map((spec) => (spec.id === "semanticSinks" ? { ...spec, enabled: true } : spec)),
  }));
  __resetQueryHistoryForTest();
});

afterEach(() => {
  cleanup();
  useNamedQueryStore.getState().clear();
  useSemanticQueryResultStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  vi.clearAllMocks();
});

describe("Group by meaning", () => {
  it("puts six sinks on the central notes of six groups, each named after its note", async () => {
    const sourceId = await importVault("Test Vault");
    await groupByMeaning(sourceId);

    const sinks = sinksOf(sourceId);
    expect(sinks).toHaveLength(6);
    expect(sinks.map(anchorOf)).toEqual(vaultGroups(sourceId, 6).map((group) => group.centralNoteId));
    expect(sinks.map(({ label }) => label)).toEqual(sinks.map((sink) => titleOf(sourceId, anchorOf(sink))));
    expect(sinks.every(({ label }) => /^Clump \d note \d$/.test(label!))).toBe(true);
    expect(new Set(sinks.map(({ params }) => params?.color)).size).toBe(6);
    expect(groupQuery(sourceId)?.producer.count).toBe(6);
    expect(useNamedQueryStore.getState().status[groupQuery(sourceId)!.handle]).toMatchObject({ count: NOTES.length, enabled: true });
  });

  it("lays the sinks out by meaning: neighbours nearer than opposites, none touching", async () => {
    const sourceId = await importVault("Test Vault");
    await groupByMeaning(sourceId);
    const at = new Map(sinksOf(sourceId).map((sink) => [anchorOf(sink), sink.params!.position!]));
    const groups = vaultGroups(sourceId, 6);
    const pairs = groups.flatMap((a, index) =>
      groups.slice(index + 1).map((b) => {
        const [p, q] = [at.get(a.centralNoteId)!, at.get(b.centralNoteId)!];
        return { alike: cosine(a.center, b.center), apart: Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) };
      }),
    );
    pairs.sort((a, b) => b.alike - a.alike);
    const mean = (values: typeof pairs) => values.reduce((sum, { apart }) => sum + apart, 0) / values.length;
    expect(mean(pairs.slice(0, 5))).toBeLessThan(mean(pairs.slice(-5)));

    const { radius } = resolveSemanticShellSinkRadius({ shell: { radius01: 0.08 } }, resolveSemanticShellRadiusMapping(undefined));
    expect(Math.min(...pairs.map(({ apart }) => apart))).toBeGreaterThan(2 * radius);
  });

  it("gives way from six sinks to four when the number changes, and deleting the query removes them all", async () => {
    const sourceId = await importVault("Test Vault");
    const pulls = mountScene();
    await groupByMeaning(sourceId, 6);
    const six = sinksOf(sourceId).map(({ id }) => id);
    await waitFor(() => expect(Object.keys(useSemanticQueryResultStore.getState().entries).sort()).toEqual([...six].sort()));

    await groupByMeaning(sourceId, 4);
    const four = sinksOf(sourceId);
    expect(four).toHaveLength(4);
    expect(four.map(anchorOf)).toEqual(vaultGroups(sourceId, 4).map((group) => group.centralNoteId));
    expect(queries().filter(({ id }) => six.includes(id))).toEqual([]);
    expect(queries()).toHaveLength(queries().filter(({ producer }) => producer.kind !== "sink").length + 4);
    await waitFor(() => expect(pulls()).toEqual(expectedPulls(sourceId, 4)));

    const { result } = renderHook(() => useQueryRegistry());
    deleteQueryRow(result.current.find(({ id }) => id === noteGroupsQueryId(sourceId))!);
    expect(groupQuery(sourceId)).toBeUndefined();
    expect(queries().filter(({ producer }) => producer.kind === "sink")).toEqual([]);
    expect(useSemanticQueryResultStore.getState().entries).toEqual({});
  });

  it("comes back the same after a Workspace is saved and restored", async () => {
    const sourceId = await importVault("Test Vault");
    await groupByMeaning(sourceId, 6);
    const before = { group: groupQuery(sourceId), sinks: sinksOf(sourceId) };
    const saved = JSON.parse(JSON.stringify(serializeWorkspace()));

    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(saved);
    // Through JSON as the file is, which drops keys that hold `undefined`.
    expect(sinksOf(sourceId)).toEqual(JSON.parse(JSON.stringify(before.sinks)));
    expect(groupQuery(sourceId)).toEqual(JSON.parse(JSON.stringify(before.group)));
  });

  it("pulls each note by its nearest group's sink and by no other", async () => {
    const sourceId = await importVault("Test Vault");
    const pulls = mountScene();
    await groupByMeaning(sourceId, 6);
    await waitFor(() => expect(pulls().size).toBe(NOTES.length));

    const expected = expectedPulls(sourceId, 6);
    expect(pulls()).toEqual(expected);
    // Well below the 0.35 a sink keeps by default, and still pulled, by the first clump alone.
    const stray = `${sourceId}:notes/Stray.md`;
    expect(titleOf(sourceId, pulls().get(stray)![0]!)).toMatch(/^Clump 0/);
  });

  it("makes way for the groups of a second vault: the Scene has one grouping", async () => {
    const first = await importVault("First Vault");
    const second = await importVault("Second Vault");
    const pulls = mountScene();
    await groupByMeaning(first, 3);
    await groupByMeaning(second, 5);
    await waitFor(() => expect(pulls()).toEqual(expectedPulls(second, 5)));
    expect(groupQuery(first)?.enabled).toBe(false);
  });

  const folder = { keys: [{ kind: "folder" as const }] };
  const isOn = (id: string) => queries().find((query) => query.id === id)?.enabled !== false;

  it("takes the place of the ordinary Grouping, and gives it back, in one undo step each", async () => {
    const sourceId = await importVault("Test Vault");
    const id = noteGroupsQueryId(sourceId);
    const byHand = { id: "sink:mine", handle: "mine", origin: "user" as const, enabled: true, action: "attract" as const, producer: { kind: "sink" as const, text: "mine", threshold01: 0, limit: 5, scope: "attached-scene" as const } };
    useNamedQueryStore.getState().upsert(byHand);
    setLiveGrouping(folder);
    await settle();
    const steps = () => useQueryHistoryStore.getState().past.length;
    const start = steps();

    await groupByMeaning(sourceId, 6);
    await settle();
    expect([isOn(id), isOn(LIVE_GROUPING_ID), steps()]).toEqual([true, false, start + 1]);
    setLiveGrouping(folder);
    await settle();
    expect([isOn(id), isOn(LIVE_GROUPING_ID), steps()]).toEqual([false, true, start + 2]);
    expect(sinksOf(sourceId).some(({ enabled }) => enabled)).toBe(false);
    expect(isOn(byHand.id)).toBe(true);

    await undo();
    // Named by the grouping it took back, not by the seven queries that made way.
    expect(toast.getHistory().at(-1)).toMatchObject({ title: "Undid: group by folder" });
    expect([isOn(id), isOn(LIVE_GROUPING_ID)]).toEqual([true, false]);
    expect(sinksOf(sourceId).every(({ enabled }) => enabled)).toBe(true);
    await undo();
    expect(groupQuery(sourceId)).toBeUndefined();
    expect(isOn(LIVE_GROUPING_ID)).toBe(true);
    await redo();
    expect([isOn(id), isOn(LIVE_GROUPING_ID), sinksOf(sourceId).length]).toEqual([true, false, 6]);
  });

  it("takes its sinks off the Scene while it is off, and leaves one placed by hand", async () => {
    const sourceId = await importVault("Test Vault");
    await groupByMeaning(sourceId, 6);
    renderHook(() => useQuerySinkForces());
    const drawn = () => useSimulationConfigStore.getState().getForceSpecById("semanticSinks")?.params?.sinks as unknown[] | undefined;
    await waitFor(() => expect(drawn()).toHaveLength(6));
    act(() => void setLiveGrouping(folder));
    await waitFor(() => expect(drawn()).toEqual([]));
  });

  it("switched back on from its row, takes the ordinary Grouping's place; switched off, brings nothing back", async () => {
    const sourceId = await importVault("Test Vault");
    const id = noteGroupsQueryId(sourceId);
    await groupByMeaning(sourceId, 6);
    setLiveGrouping(folder);
    await setStructuralEnabled(id, true);
    expect([isOn(id), isOn(LIVE_GROUPING_ID)]).toEqual([true, false]);
    await setStructuralEnabled(id, false);
    expect([isOn(id), isOn(LIVE_GROUPING_ID)]).toEqual([false, false]);
  });

  it("wins over an ordinary Grouping in a Workspace saved with both on", async () => {
    const sourceId = await importVault("Test Vault");
    await groupByMeaning(sourceId, 6);
    setLiveGrouping(folder);
    const both = queries().map((query) => ({ ...query, enabled: true }));
    useNamedQueryStore.getState().setAll(both);
    expect([isOn(noteGroupsQueryId(sourceId)), isOn(LIVE_GROUPING_ID)]).toEqual([true, false]);
    expect(sinksOf(sourceId).every(({ enabled }) => enabled)).toBe(true);
  });

  it("keeps a sink's place and colour when the same number is asked again", async () => {
    const sourceId = await importVault("Test Vault");
    await groupByMeaning(sourceId, 6);
    const [moved] = sinksOf(sourceId);
    useNamedQueryStore.getState().updateParams(moved!.id, { position: { x: 1, y: 2, z: 3 } });
    const before = sinksOf(sourceId);
    await groupByMeaning(sourceId, 6);
    expect(sinksOf(sourceId)).toEqual(before);
  });

  it("holds the number between 2 and 12", async () => {
    const sourceId = await importVault("Test Vault");
    await groupByMeaning(sourceId, 1);
    expect(sinksOf(sourceId)).toHaveLength(2);
    await groupByMeaning(sourceId, 40);
    expect(sinksOf(sourceId)).toHaveLength(12);
  });

  it("undoes and redoes a new number, and a delete, in one step each", async () => {
    const sourceId = await importVault("Test Vault");
    await settle();
    const imported = useQueryHistoryStore.getState().past.length;
    await groupByMeaning(sourceId, 6);
    await settle();
    expect(useQueryHistoryStore.getState().past).toHaveLength(imported + 1);
    const six = { group: groupQuery(sourceId), sinks: sinksOf(sourceId) };
    await groupByMeaning(sourceId, 4);
    await settle();
    const four = sinksOf(sourceId);
    expect(useQueryHistoryStore.getState().past).toHaveLength(imported + 2);

    await undo();
    expect(sinksOf(sourceId)).toEqual(six.sinks);
    expect(groupQuery(sourceId)).toEqual(six.group);
    await redo();
    expect(sinksOf(sourceId)).toEqual(four);

    const { result } = renderHook(() => useQueryRegistry());
    deleteQueryRow(result.current.find(({ id }) => id === noteGroupsQueryId(sourceId))!);
    await settle();
    expect(sinksOf(sourceId)).toEqual([]);
    await undo();
    expect(sinksOf(sourceId)).toEqual(four);
    expect(groupQuery(sourceId)?.producer.count).toBe(4);
  });

  it("switches its sinks off and on with it, and takes a number changed while off when it comes back", async () => {
    const sourceId = await importVault("Test Vault");
    const pulls = mountScene();
    await groupByMeaning(sourceId, 6);
    await waitFor(() => expect(pulls().size).toBe(NOTES.length));
    const id = noteGroupsQueryId(sourceId);

    await setStructuralEnabled(id, false);
    await waitFor(() => expect(pulls().size).toBe(0));
    await setStructuralEnabled(id, true);
    await waitFor(() => expect(pulls()).toEqual(expectedPulls(sourceId, 6)));

    await setStructuralEnabled(id, false);
    await setNoteGroupCount(groupQuery(sourceId)!, 3);
    expect(sinksOf(sourceId)).toHaveLength(6);
    await setStructuralEnabled(id, true);
    expect(sinksOf(sourceId)).toHaveLength(3);
    await waitFor(() => expect(pulls()).toEqual(expectedPulls(sourceId, 3)));
  });

  const vectorsOf = (sourceId: string) => datasetMeaning(getImportedDataset(sourceId)!)!.vectors as Map<string, Float32Array>;
  /** A central note that is no longer among the notes: its group gets another one, so another sink. */
  const dropCentralNote = (sourceId: string, index: number) => {
    const sink = sinksOf(sourceId)[index]!;
    vectorsOf(sourceId).delete(anchorOf(sink));
    return sink;
  };
  const radiusOfSinks = resolveSemanticShellSinkRadius({ shell: { radius01: 0.08 } }, resolveSemanticShellRadiusMapping(undefined)).radius;

  it("gives back the groups it had, not only the sinks, when a central note changed in between", async () => {
    const sourceId = await importVault("Test Vault");
    await groupByMeaning(sourceId, 6);
    await settle();
    const byId = () => new Map(sinksOf(sourceId).map((sink) => [sink.id, sink]));
    const now = () => ({ groups: groupQuery(sourceId)!.producer.groups, sinks: byId() });
    const before = now();
    setLiveGrouping(folder);
    await settle();
    dropCentralNote(sourceId, 0);
    await groupByMeaning(sourceId, 6);
    await settle();
    const after = now();
    expect(after.groups).not.toEqual(before.groups);

    await undo();
    await undo();
    expect(now()).toEqual(before);
    await redo();
    await redo();
    expect(now()).toEqual(after);
  });

  it("gives a new sink the place of the one it replaces, or one clear of what stands there, and moves no other", async () => {
    const sourceId = await importVault("Test Vault");
    await groupByMeaning(sourceId, 6);
    const gone = dropCentralNote(sourceId, 0);
    const clump = gone.label!.slice(0, "Clump 0".length);
    const staying = () => sinksOf(sourceId).filter(({ label }) => !label!.startsWith(clump));
    const made = () => sinksOf(sourceId).find(({ label }) => label!.startsWith(clump))!;
    const others = staying();
    await groupByMeaning(sourceId, 6);
    expect(made().id).not.toBe(gone.id);
    expect(made().params?.position).toEqual(gone.params?.position);
    expect(staying()).toEqual(others);

    // Deleted by hand, and another dragged over where it was: grouped again, it has to go beside.
    const { x, y, z } = made().params!.position!;
    useNamedQueryStore.getState().removeByHandle(made().handle);
    const at = { x: x + radiusOfSinks / 2, y, z };
    useNamedQueryStore.getState().updateParams(others[0]!.id, { position: at });
    await groupByMeaning(sourceId, 6);
    expect(sinksOf(sourceId)).toHaveLength(6);
    expect(staying()[0]!.params?.position).toEqual(at);
    const place = made().params!.position!;
    for (const { params } of staying()) {
      const other = params!.position!;
      expect(Math.hypot(place.x - other.x, place.y - other.y, place.z - other.z)).toBeGreaterThan(2 * radiusOfSinks);
    }
  });

  it("offers no switch on a sink of its own while it is off, so none pulls notes out of the folders", async () => {
    const sourceId = await importVault("Test Vault");
    await groupByMeaning(sourceId, 6);
    const { result } = renderHook(() => useQueryRegistry());
    const row = () => result.current.find(({ id }) => id === sinksOf(sourceId)[0]!.id)!;
    expect(row()).toMatchObject({ enabled: true, canToggleEnabled: true });
    act(() => void setLiveGrouping(folder));
    expect(row()).toMatchObject({ enabled: false, canToggleEnabled: false });
  });

  it("leaves the folders on when there is no meaning to group by, asked for or switched on again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const sourceId = await importVault("Test Vault");
    setLiveGrouping(folder);
    const vectors = vectorsOf(sourceId);
    const kept = [...vectors];
    vectors.clear();
    await expect(groupByMeaning(sourceId, 6)).rejects.toThrow(/no meaning stored yet/);
    expect([groupQuery(sourceId), isOn(LIVE_GROUPING_ID)]).toEqual([undefined, true]);

    for (const [id, vector] of kept) vectors.set(id, vector);
    await groupByMeaning(sourceId, 6);
    setLiveGrouping(folder);
    await setNoteGroupCount(groupQuery(sourceId)!, 3);
    vectors.clear();
    await expect(groupByMeaning(sourceId, 4)).rejects.toThrow(/no meaning stored yet/);
    await setStructuralEnabled(noteGroupsQueryId(sourceId), true);
    expect([isOn(noteGroupsQueryId(sourceId)), isOn(LIVE_GROUPING_ID)]).toEqual([false, true]);
    expect(groupQuery(sourceId)!.producer.count).toBe(3);
    expect(useNamedQueryStore.getState().status[groupQuery(sourceId)!.handle]?.error).toMatch(/no meaning stored yet/);
  });

  it("goes when every sink is cleared", async () => {
    const sourceId = await importVault("Test Vault");
    await groupByMeaning(sourceId, 6);
    clearSemanticSinks();
    expect(groupQuery(sourceId)).toBeUndefined();
    expect(sinksOf(sourceId)).toEqual([]);
  });

  it("changes its number from its own row", async () => {
    const sourceId = await importVault("Test Vault");
    await groupByMeaning(sourceId, 6);
    const { result } = renderHook(() => useQueryRegistry());
    const row = result.current.find(({ id }) => id === noteGroupsQueryId(sourceId))!;
    expect(row).toMatchObject({ badge: "group by", label: "Group by meaning", summary: "meaning · 6 groups", canToggleEnabled: true });

    render(<QueryDefinitionEditor item={row} />);
    const field = screen.getByLabelText("Groups");
    fireEvent.change(field, { target: { value: "4" } });
    fireEvent.blur(field);
    await waitFor(() => expect(sinksOf(sourceId)).toHaveLength(4));
  });
});
