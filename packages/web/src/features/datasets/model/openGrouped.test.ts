import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it } from "vitest";

import { importGraphFile, importGraphFiles, openImportedSource } from "./importGraph";
import { openGrouped } from "./openGrouped";
import { GRAPHIFY_SAMPLE } from "./sampleGraphs";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import {
  groupingFlagHolders,
  groupingQueries,
  liveGroupingLine,
  setLiveGrouping,
} from "@/entities/query/command/groupingCommands";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { groupingSpecKey } from "@/entities/query/model/grouping";
import { LIVE_GROUPING_ID } from "@/entities/query/model/groupingIds";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { __resetQueryHistoryForTest, useQueryHistoryStore } from "@/features/interaction/state/queryHistoryStore";
import { useSimulationStore } from "@/features/scene/graph/simulation/state/simulationStore";
import { queryClient } from "@/shared/api/queryClient";

const SAMPLE_TEXT = readFileSync(
  new URL("../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
  "utf8",
);

const FOLDER_KEY = groupingSpecKey({ keys: [{ kind: "folder" }] });
const groupings = () => groupingQueries(useNamedQueryStore.getState().queries);
const activePreset = () => useSimulationStore.getState().activePresetId;
const initialSimulation = useSimulationStore.getState();

// A CAD liaison export in miniature: parts keyed by mesh index, named `part^assembly`.
const cadFile = (names: readonly string[], withPlaces = false) =>
  JSON.stringify({
    filename: "Toy Engine",
    nodes: names.map((part_name, gltf_index) => ({
      gltf_index,
      part_name,
      ...(withPlaces ? { center_world: [gltf_index * 0.01, gltf_index * 0.02, 0] } : {}),
    })),
    edges: names.slice(1).map((_, index) => ({
      source: index,
      target: index + 1,
      contact_type: index % 2 === 0 ? "interference" : "physical_contact",
    })),
  });
const ENGINE_PARTS = [
  "Oil Pan_^Engine(2)_Engine_Std",
  "Crank Case_^Engine(2)_Engine_Std",
  "Crankshaft_^Shaft_Engine_Std",
  "Bearing_^Shaft_Engine_Std",
  "Bolt M6_^Bolts_Head_Engine_Std",
  "Bolt M6_^Bolts_Head_Engine_Std",
];
const ENGINE = cadFile(ENGINE_PARTS);
const ASSEMBLY_KEY = groupingSpecKey({ keys: [{ kind: "field", field: "assembly" }] });

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
  useSimulationStore.setState(initialSimulation, true);
});

describe("a Graphify import opens grouped (#122, #124)", () => {
  it("is one the person can undo, unless nobody asked for it (the plugin's last view coming back)", async () => {
    const source = await importGraphFile({ name: GRAPHIFY_SAMPLE.fileName, text: SAMPLE_TEXT }, undefined, { load: false });
    for (const automatic of [true, false]) {
      useNamedQueryStore.getState().clear();
      await Promise.resolve();
      __resetQueryHistoryForTest();
      await openImportedSource(source, true, true, automatic);
      await Promise.resolve();
      expect(groupings()).toHaveLength(1);
      expect(useQueryHistoryStore.getState().past.length > 0).toBe(!automatic);
    }
  });

  it("opens with `group by folder`, arranging and outlining", async () => {
    await importGraphFile({ name: GRAPHIFY_SAMPLE.fileName, text: SAMPLE_TEXT });
    expect(groupings()).toHaveLength(1);
    const holders = groupingFlagHolders();
    expect(holders.arrange && groupingSpecKey(holders.arrange.producer)).toBe(FOLDER_KEY);
    expect(holders.outline?.id).toBe(holders.arrange?.id);
  });

  it("opens in Tree mode, so the tree physics lays out its folders", async () => {
    expect(activePreset()).toBe("force");
    await importGraphFile({ name: GRAPHIFY_SAMPLE.fileName, text: SAMPLE_TEXT });
    expect(activePreset()).toBe("tree");
  });

  it("never adds a second Grouping when the scene already has one, and keeps its mode", async () => {
    const existing = setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    await importGraphFile({ name: GRAPHIFY_SAMPLE.fileName, text: SAMPLE_TEXT });
    expect(groupings().map((line) => line.id)).toEqual([existing.id]);
    expect(activePreset()).toBe("force");
  });

  it("opens the same file twice with one Grouping", async () => {
    await importGraphFile({ name: GRAPHIFY_SAMPLE.fileName, text: SAMPLE_TEXT });
    await importGraphFile({ name: GRAPHIFY_SAMPLE.fileName, text: SAMPLE_TEXT });
    expect(groupings()).toHaveLength(1);
  });
});

describe("a CAD import with part^assembly names opens grouped (owner, 2026-09-28)", () => {
  it("opens with `group by assembly`, arranging and outlining, in Tree mode", async () => {
    await importGraphFile({ name: "toy engine_liaison_graph.json", text: ENGINE });
    const holders = groupingFlagHolders();
    expect(holders.arrange && groupingSpecKey(holders.arrange.producer)).toBe(ASSEMBLY_KEY);
    expect(holders.outline?.id).toBe(holders.arrange?.id);
    expect(activePreset()).toBe("tree");
  });

  it("opens at its parts' real places when the file gives them, still grouped by assembly", async () => {
    await importGraphFile({ name: "placed engine.json", text: cadFile(ENGINE_PARTS, true) });
    const holders = groupingFlagHolders();
    expect(holders.outline && groupingSpecKey(holders.outline.producer)).toBe(ASSEMBLY_KEY);
    expect(activePreset()).toBe("placed");
  });

  it("opens at real places even when the file carries no assembly", async () => {
    await importGraphFile({ name: "placed parts.json", text: cadFile(["A", "B", "C", "D"], true) });
    expect(groupings()).toHaveLength(0);
    expect(activePreset()).toBe("placed");
  });

  it("stays ungrouped, in its mode, when the names carry no assembly", async () => {
    const plain = cadFile(["Oil Pan", "Crank Case", "Crankshaft", "Bearing"]);
    await importGraphFile({ name: "plain_parts.json", text: plain });
    expect(groupings()).toHaveLength(0);
    expect(activePreset()).toBe("force");
  });
});

describe("a liaison graph and its metadata, dropped together (owner, 2026-09-28)", () => {
  const liaison = cadFile(ENGINE_PARTS);
  const metadata = JSON.stringify({
    assembly_meta_data: { file_name: "Toy Engine", num_parts: 6 },
    parts: Object.fromEntries(
      ENGINE_PARTS.map((name, index) => [
        String(index),
        { gltfIndex: index, name, center: [index * 0.01, index * 0.02, 0.005], fastener: { predicted_label: "other" } },
      ]),
    ),
    partGroups: {
      "20": { gltfIndex: 20, name: "Engine(2)^Engine_Std", parts: [0, 1], assemblies: [] },
      "21": { gltfIndex: 21, name: "Shaft^Engine_Std", parts: [2, 3], assemblies: [] },
      "22": { gltfIndex: 22, name: "Bolts_Head^Engine_Std", parts: [4, 5], assemblies: [] },
      "23": { gltfIndex: 23, name: "Toy Engine", parts: [], assemblies: [20, 21, 22] },
    },
  });
  const CONTAINS_KEY = groupingSpecKey({ keys: [{ kind: "relation", relation: "contains" }] });

  it("import as one dataset of parts and part groups, grouped by what contains what, at real places", async () => {
    const imported = await importGraphFiles([
      { name: "toy engine_liaison_graph.json", text: liaison },
      { name: "toy engine_metadata.json", text: metadata },
    ]);
    expect(imported).toHaveLength(1);
    expect(imported[0]).toMatchObject({ sourceName: "Toy Engine", nodeCount: 10 });
    const holders = groupingFlagHolders();
    expect(holders.outline && groupingSpecKey(holders.outline.producer)).toBe(CONTAINS_KEY);
    expect(activePreset()).toBe("placed");
  });

  it("opens a model whole, nothing folded", async () => {
    await importGraphFiles([
      { name: "toy engine_liaison_graph.json", text: liaison },
      { name: "toy engine_metadata.json", text: metadata },
    ]);
    expect(useNamedQueryStore.getState().queries.some((query) => query.id.startsWith("group-fold:"))).toBe(false);
  });

  it("import separately when the files describe different graphs", async () => {
    const other = JSON.stringify({ nodes: [{ id: "x" }, { id: "y" }], links: [{ source: "x", target: "y" }] });
    const imported = await importGraphFiles([
      { name: "toy engine_liaison_graph.json", text: liaison },
      { name: "other.json", text: other },
    ]);
    expect(imported).toHaveLength(2);
  });
});

describe("openGrouped", () => {
  const brainWith = (sourceId: string, withPaths: boolean) => {
    const brain = createGraphologyBrain();
    for (const id of ["a", "b", "c"]) {
      brain.mutate.addNode(id, {
        id,
        label: id,
        type: "note",
        active: true,
        sourceId,
        properties: withPaths ? { source_file: `docs/${id}.md` } : { topic: "x" },
      });
    }
    return brain;
  };

  it("groups a dataset with a path field by folder, on the live Group by", () => {
    const line = openGrouped("ds-1", brainWith("ds-1", true));
    expect(line && groupingSpecKey(line.producer)).toBe(FOLDER_KEY);
    expect(line?.id).toBe(LIVE_GROUPING_ID);
    expect(line?.label).toBe("group by folder");
    expect(liveGroupingLine(useNamedQueryStore.getState().queries)?.id).toBe(LIVE_GROUPING_ID);
  });

  it("keeps a Scene's live Group by and sets nothing", () => {
    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    expect(openGrouped("ds-1", brainWith("ds-1", true))).toBeNull();
    expect(groupings().map((line) => line.producer.keys)).toEqual([[{ kind: "field", field: "community" }]]);
  });

  it("is not stopped by a listed Grouping copy: only a live line is kept", () => {
    useNamedQueryStore.getState().upsert({
      id: "grouping:copy",
      handle: "groupcopy",
      label: "group by community",
      origin: "user",
      producer: { kind: "grouping", keys: [{ kind: "field", field: "community" }], arrange: false, outline: false },
    });
    const line = openGrouped("ds-1", brainWith("ds-1", true));
    expect(line?.id).toBe(LIVE_GROUPING_ID);
    expect(groupings()).toHaveLength(2);
  });

  it("leaves a dataset without a path field ungrouped", () => {
    expect(openGrouped("ds-1", brainWith("ds-1", false))).toBeNull();
    expect(groupings()).toHaveLength(0);
  });

  it("looks only at the dataset that was opened", () => {
    expect(openGrouped("ds-2", brainWith("ds-1", true))).toBeNull();
  });
});
