// @vitest-environment jsdom
import type { Mapping } from "@semantra/core";
import { beforeEach, describe, expect, it } from "vitest";

import { asDroppedFile, bikeLiaison, bikeMetadata, PART_GROUP_IDS, PART_IDS } from "./__fixtures__/toyBike";
import { importGraphFile, importGraphFiles } from "./importGraph";
import { rereadImportedDataset } from "./rereadDataset";

import { useGraphStore } from "@/entities/brain/store";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedSceneId, type ImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { planFor, proposalForPlan, remoteHostForSource } from "@/entities/query/lib/remoteHost";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { setStructuralEnabled } from "@/features/scene/query-explorer/structuralQueryControls";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { queryClient } from "@/shared/api/queryClient";

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
  useSceneSessionStore.getState().showScene();
});

/** Import the toy bike's liaison file alone, as a drop does; its Dataset id. */
const importLiaison = async (): Promise<ImportedDatasetId> => {
  const [imported] = await importGraphFiles([asDroppedFile(bikeLiaison())]);
  return imported!.sourceId as ImportedDatasetId;
};

const graph = () => useGraphStore.getState().brain.graph;
const sceneIds = (): string[] => {
  const ids: string[] = [];
  graph().forEachNode((nodeId) => ids.push(nodeId));
  return ids.sort();
};
const typeOf = (sceneId: string): unknown => graph().getNodeAttribute(sceneId, "type");
/** The Scene's links of one relation, as `source>target` raw ids. */
const linksOfType = (type: string): string[] => {
  const links: string[] = [];
  graph().forEachEdge((_edge, attributes, source, target) => {
    if (attributes.type === type) links.push(`${source.split(":")[1]}>${target.split(":")[1]}`);
  });
  return links.sort();
};
const queries = (): NamedQuery[] => useNamedQueryStore.getState().queries;
const loadQuery = (datasetId: string): NamedQuery =>
  queries().find(
    (query) =>
      query.producer.kind === "remote" &&
      query.producer.plan.sourceId === datasetId &&
      query.producer.plan.operation.kind === "load",
  )!;
const idsOf = (datasetId: ImportedDatasetId, rawIds: readonly string[]): string[] =>
  rawIds.map((rawId) => importedSceneId(datasetId, rawId));

/** The node menu's "Expand neighbours" on one part: a depth-1 lookup through the single lever. */
const expandPart = async (datasetId: ImportedDatasetId, rawId: string, label: string): Promise<NamedQuery> => {
  const before = new Set(queries().map((query) => query.id));
  const host = remoteHostForSource({ sourceId: datasetId, sourceName: "", connectorId: "imported" }, "lookup")!;
  const plan = planFor(host, {
    kind: "lookup",
    entity: { id: importedSceneId(datasetId, rawId), label },
    depth: 1,
    direction: "both",
    limit: LOOKUP_LIMIT_DEFAULT,
  });
  await runQueryCommand({ family: "remote", proposal: proposalForPlan(plan, `Expand ${label}`) }, { sourceId: datasetId });
  return queries().find((query) => !before.has(query.id))!;
};

/** The Dataset's Mapping with one kind shown under another name. */
const renameKind = (mapping: Mapping, kind: string, rename: string): Mapping => ({
  ...mapping,
  readings: { ...mapping.readings, kinds: [{ kind, rename, roles: {} }] },
});

describe("rereadImportedDataset: stacking files", () => {
  it("keeps the Dataset's id, reads both files, adds the Part groups and keeps the queries", async () => {
    const datasetId = await importLiaison();
    useNamedQueryStore.getState().upsert({ ...loadQuery(datasetId), labelsEnabled: false });
    const queriesBefore = structuredClone(queries());
    expect(sceneIds()).toEqual(idsOf(datasetId, PART_IDS).sort());

    await expect(rereadImportedDataset(datasetId, { addFiles: [bikeMetadata()] })).resolves.toEqual({ ok: true });

    const datasets = useImportedDatasetStore.getState().datasets;
    expect([...datasets.keys()]).toEqual([datasetId]);
    expect(getImportedDataset(datasetId)!.files.map((file) => file.name)).toEqual([
      "Toy Bike_liaison_graph.json",
      "Toy Bike_metadata.json",
    ]);
    expect(sceneIds()).toEqual(idsOf(datasetId, [...PART_IDS, ...PART_GROUP_IDS]).sort());
    expect(typeOf(importedSceneId(datasetId, "10"))).toBe("Part group");
    expect(typeOf(importedSceneId(datasetId, "2"))).toBe("Part");
    // Same ids, handles, switches and labels: the Scene's queries survive the re-read.
    expect(queries()).toEqual(queriesBefore);
    expect(loadQuery(datasetId).labelsEnabled).toBe(false);
  });

  it("keeps the corrections whose kind or relation the files still have", async () => {
    const datasetId = await importLiaison();
    const { fileMapping } = getImportedDataset(datasetId)!;
    await rereadImportedDataset(datasetId, {
      mapping: {
        ...fileMapping,
        readings: {
          kinds: [{ kind: "", rename: "Piece", roles: {} }],
          relations: [{ relation: "interference", rename: "touches" }],
        },
      },
    });
    expect(typeOf(importedSceneId(datasetId, "2"))).toBe("Piece");

    await rereadImportedDataset(datasetId, { addFiles: [bikeMetadata()] });

    // The parts now have a kind of their own, so the correction for kindless records has nothing to read.
    expect(getImportedDataset(datasetId)!.fileMapping.readings).toEqual({
      kinds: [],
      relations: [{ relation: "interference", rename: "touches" }],
    });
    expect(typeOf(importedSceneId(datasetId, "2"))).toBe("Part");
    expect(linksOfType("touches")).toEqual(["1>2", "1>3"]);
  });

  it("refuses a file that isn't a graph and changes nothing", async () => {
    const datasetId = await importLiaison();
    const dataset = getImportedDataset(datasetId);
    const queriesBefore = structuredClone(queries());
    const nodesBefore = sceneIds();

    const result = await rereadImportedDataset(datasetId, {
      addFiles: [{ name: "notes.json", json: { title: "Shopping", items: "milk, eggs" } }],
    });

    expect(result).toEqual({ ok: false, message: expect.stringContaining("notes.json") });
    expect(getImportedDataset(datasetId)).toBe(dataset);
    expect(sceneIds()).toEqual(nodesBefore);
    expect(typeOf(importedSceneId(datasetId, "2"))).toBeUndefined();
    expect(queries()).toEqual(queriesBefore);
  });
});

describe("rereadImportedDataset: replacing the files", () => {
  it("reads the new contents in place: same id, same Mapping, same queries, the Scene follows the files", async () => {
    const datasetId = await importLiaison();
    const queriesBefore = structuredClone(queries());
    const mappingBefore = getImportedDataset(datasetId)!.fileMapping;
    // A fetch that came back with one part fewer: a Connector refreshing what it fetched.
    const liaison = bikeLiaison();
    const json = liaison.json as { nodes: { gltf_index: number }[]; edges: { source: number; target: number }[] };
    const dropped = PART_IDS[PART_IDS.length - 1]!;
    const fewer = {
      ...json,
      nodes: json.nodes.filter((node) => String(node.gltf_index) !== dropped),
      edges: json.edges.filter((edge) => String(edge.source) !== dropped && String(edge.target) !== dropped),
    };

    await expect(
      rereadImportedDataset(datasetId, { replaceFiles: [{ name: liaison.name, json: fewer }] }),
    ).resolves.toEqual({ ok: true });

    expect([...useImportedDatasetStore.getState().datasets.keys()]).toEqual([datasetId]);
    expect(getImportedDataset(datasetId)!.files).toEqual([{ name: liaison.name, json: fewer }]);
    expect(getImportedDataset(datasetId)!.fileMapping).toEqual(mappingBefore);
    expect(sceneIds()).toEqual(idsOf(datasetId, PART_IDS.filter((id) => id !== dropped)).sort());
    expect(queries()).toEqual(queriesBefore);
  });
});

describe("rereadImportedDataset: a corrected Mapping", () => {
  it("re-reads in place: the parts show under their new kind name, with the same scene ids", async () => {
    const datasetId = await importLiaison();
    await rereadImportedDataset(datasetId, { addFiles: [bikeMetadata()] });
    const idsBefore = sceneIds();
    const queriesBefore = structuredClone(queries());

    const mapping = renameKind(getImportedDataset(datasetId)!.fileMapping, "Part", "Component");
    await expect(rereadImportedDataset(datasetId, { mapping })).resolves.toEqual({ ok: true });

    expect(sceneIds()).toEqual(idsBefore);
    for (const sceneId of idsOf(datasetId, PART_IDS)) expect(typeOf(sceneId)).toBe("Component");
    expect(typeOf(importedSceneId(datasetId, "10"))).toBe("Part group");
    expect(getImportedDataset(datasetId)!.fileMapping).toBe(mapping);
    expect(queries()).toEqual(queriesBefore);
  });

  it("takes the nodes the new read no longer has out of the Scene", async () => {
    const datasetId = await importLiaison();
    await rereadImportedDataset(datasetId, { addFiles: [bikeMetadata()] });
    const { fileMapping } = getImportedDataset(datasetId)!;

    // Read without the part groups: no Part group kind, and no relation from or to one.
    const withoutGroups: Mapping = {
      ...fileMapping,
      kinds: fileMapping.kinds.filter((kind) => kind.name !== "Part group"),
      relations: fileMapping.relations.filter(
        (relation) => relation.kind !== "Part group" && relation.target !== "Part group",
      ),
    };
    await expect(rereadImportedDataset(datasetId, { mapping: withoutGroups })).resolves.toEqual({ ok: true });

    expect(sceneIds()).toEqual(idsOf(datasetId, PART_IDS).sort());
    expect(linksOfType("contains")).toEqual([]);
  });
});

describe("rereadImportedDataset: queries switched off", () => {
  it("an expand switched off during the re-read shows the new read when switched back on", async () => {
    const datasetId = await importLiaison();
    const expand = await expandPart(datasetId, "1", "Fork");
    await setStructuralEnabled(loadQuery(datasetId).id, false);
    await setStructuralEnabled(expand.id, false);
    expect(sceneIds()).toEqual([]);

    await rereadImportedDataset(datasetId, { addFiles: [bikeMetadata()] });
    // Both are off, so nothing runs yet.
    expect(sceneIds()).toEqual([]);

    await setStructuralEnabled(expand.id, true);

    // The Fork, its contacts, and the part group that now contains it: the stacked read, not the cached one.
    expect(sceneIds()).toEqual(idsOf(datasetId, ["0", "1", "2", "3", "10"]).sort());
    expect(typeOf(importedSceneId(datasetId, "1"))).toBe("Part");
  });
});

describe("rereadImportedDataset: an unknown Dataset", () => {
  it("is refused", async () => {
    await expect(rereadImportedDataset("imported-gone-abc123", {})).resolves.toEqual({
      ok: false,
      message: expect.any(String),
    });
  });
});

describe("importing the same file again after a re-read", () => {
  it("keeps the Dataset with its stacked files", async () => {
    const datasetId = await importLiaison();
    await rereadImportedDataset(datasetId, { addFiles: [bikeMetadata()] });
    const stacked = getImportedDataset(datasetId);

    const again = await importGraphFile(asDroppedFile(bikeLiaison()));

    expect(again.sourceId).toBe(datasetId);
    expect(getImportedDataset(datasetId)).toBe(stacked);
    expect(sceneIds()).toEqual(idsOf(datasetId, [...PART_IDS, ...PART_GROUP_IDS]).sort());
  });

  it("keeps the Dataset with its corrected Mapping", async () => {
    const datasetId = await importLiaison();
    const mapping = renameKind(getImportedDataset(datasetId)!.fileMapping, "", "Piece");
    await rereadImportedDataset(datasetId, { mapping });
    const corrected = getImportedDataset(datasetId);

    await importGraphFile(asDroppedFile(bikeLiaison()));

    expect(getImportedDataset(datasetId)).toBe(corrected);
    expect(typeOf(importedSceneId(datasetId, "2"))).toBe("Piece");
  });
});
