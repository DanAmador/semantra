// @vitest-environment jsdom
import { clusterNotes, cosine, EMBED_MODEL, encodeInt8, noteDigest, readVault, toCorpusEmbedding } from "@semantra/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { groupByMeaning, setNoteGroupCount } from "./groupByMeaning";
import { QueryDefinitionEditor } from "./registry/QueryDefinitionEditor";
import { deleteQueryRow } from "./registry/queryRowCommands";
import { useQueryRegistry } from "./registry/useQueryRegistry";
import { setStructuralEnabled } from "./structuralQueryControls";
import { useSemanticQueryRuntime } from "./useSemanticQueryRuntime";

import { useGraphStore } from "@/entities/brain/store";
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { datasetMeaning } from "@/entities/query/lib/importedConnector/meaning";
import { noteGroupsQueryId, noteGroupSinks, type NoteGroupsQuery } from "@/entities/query/model/noteGroups";
import { readDatasetAnchorSinkId } from "@/entities/query/model/semanticQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { hydrateWorkspace, serializeWorkspace } from "@/entities/workspace/workspaceDoc";
import { __resetQueryHistoryForTest, redo, undo, useQueryHistoryStore } from "@/features/interaction/state/queryHistoryStore";
import { importVaultBundle } from "@/features/obsidian-connector/obsidianDataset";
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

  it("keeps the groups of a second vault apart from the first", async () => {
    const first = await importVault("First Vault");
    const second = await importVault("Second Vault");
    const pulls = mountScene();
    await groupByMeaning(first, 3);
    await groupByMeaning(second, 5);
    await waitFor(() =>
      expect(pulls()).toEqual(new Map([...expectedPulls(first, 3), ...expectedPulls(second, 5)])),
    );
    expect([sinksOf(first).length, sinksOf(second).length]).toEqual([3, 5]);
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

  it("says why and makes no sink when the notes have no meaning stored", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const sourceId = await importVault("Test Vault", false);
    await groupByMeaning(sourceId, 6);
    expect(sinksOf(sourceId)).toEqual([]);
    expect(useNamedQueryStore.getState().status[groupQuery(sourceId)!.handle]?.error).toMatch(/no meaning stored yet/);
    quiet.mockRestore();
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
