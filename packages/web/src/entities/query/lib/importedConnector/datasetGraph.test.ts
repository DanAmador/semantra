import { readFileSync } from "node:fs";

import { applyMapping, inferMapping, readyMappingById } from "@semantra/core";
import { describe, expect, it } from "vitest";

import {
  buildImportedDataset,
  containmentRoots,
  IMPORTED_DATASET_PROPERTY,
  MAX_BRIDGED_ROOTS,
  type ImportedDataset,
} from "./datasetGraph";
import { importedDatasetId, importedSceneId, parseImportedSceneId, type ImportedDatasetId } from "./identity";

const SAMPLE_NAME = "obsidian-library-linker.graph.json";
const SAMPLE_TEXT = readFileSync(
  new URL("../../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
  "utf8",
);

const buildSample = () => {
  const files = [{ name: SAMPLE_NAME, json: JSON.parse(SAMPLE_TEXT) as unknown }];
  const fileMapping = inferMapping(files);
  const parsed = applyMapping(fileMapping, files);
  const dataset = buildImportedDataset({
    id: importedDatasetId(SAMPLE_NAME, SAMPLE_TEXT),
    name: "obsidian-library-linker",
    fileName: SAMPLE_NAME,
    parsed,
    files,
    fileMapping,
  });
  return { parsed, dataset };
};

describe("an imported dataset's Blueprint", () => {
  it("keeps the Blueprint the import inferred", () => {
    const { parsed, dataset } = buildSample();
    expect(dataset.blueprint).toBe(parsed.blueprint);
    expect(dataset.blueprint.kinds.map((kind) => kind.name)).toEqual([
      "code",
      "concept",
      "rationale",
      "document",
    ]);
  });

  it("names kinds and relations exactly as the scene's nodes and links carry them", () => {
    const { dataset } = buildSample();
    const nodeTypes = new Set(dataset.payload.nodes.map((node) => node.type));
    const linkTypes = new Set(dataset.payload.links.map((link) => link.type));
    expect(new Set(dataset.blueprint.kinds.map((kind) => kind.name))).toEqual(nodeTypes);
    expect(new Set(dataset.blueprint.relations.map((relation) => relation.name))).toEqual(
      linkTypes,
    );
  });

  it("counts the relations its links carry", () => {
    const { dataset } = buildSample();
    for (const relation of dataset.blueprint.relations) {
      const links = dataset.payload.links.filter((link) => link.type === relation.name);
      expect(links).toHaveLength(relation.count);
      expect(dataset.stats.relationCounts[relation.name]).toBe(relation.count);
    }
  });
});

describe("an opened file's bridges to its file node (065)", () => {
  const FOLDER = "imported-vault-abc" as ImportedDatasetId;
  const FILE_NODE = importedSceneId(FOLDER, "graphify-out/graph.json");
  const openedFrom = { datasetId: FOLDER, path: "graphify-out/graph.json" };

  /** The sample read with Graphify's Ready mapping, as a drop of it is: its containment pinned. */
  const buildGraphify = (from?: typeof openedFrom) => {
    const files = [{ name: SAMPLE_NAME, json: JSON.parse(SAMPLE_TEXT) as unknown }];
    const fileMapping = readyMappingById("graphify")!.mapping;
    const parsed = applyMapping(fileMapping, files);
    return buildImportedDataset({
      id: importedDatasetId(SAMPLE_NAME, SAMPLE_TEXT),
      name: "obsidian-library-linker",
      fileName: SAMPLE_NAME,
      parsed,
      files,
      fileMapping,
      ...(from ? { openedFrom: from } : {}),
    });
  };

  /** Nodes no containment link of the Dataset's own Blueprint points into, worked out here on their own. */
  const rootsByHand = (dataset: ImportedDataset): Set<string> => {
    const parentEnd = new Map(
      dataset.blueprint.relations
        .filter((relation) => relation.character === "containment")
        .map((relation) => [relation.name, relation.parentEnd] as const),
    );
    const children = new Set<string>();
    for (const link of dataset.index.links.values()) {
      const end = parentEnd.get(String(link.type));
      if (end) children.add(String(end === "source" ? link.target : link.source));
    }
    return new Set([...dataset.index.nodes.keys()].filter((id) => !children.has(id)));
  };

  it("finds the roots by the Dataset's own containment", () => {
    const dataset = buildGraphify();
    const roots = containmentRoots(dataset);
    expect(new Set(roots)).toEqual(rootsByHand(dataset));
    expect(roots.length).toBeGreaterThan(0);
    expect(roots.length).toBeLessThan(dataset.index.nodes.size);
  });

  it("links the file node to each root with one contains link, in the payload only", () => {
    const plain = buildGraphify();
    const opened = buildGraphify(openedFrom);
    const roots = containmentRoots(opened);
    const bridges = opened.payload.links.filter((link) => link.source === FILE_NODE);

    expect(opened.openedFrom).toEqual(openedFrom);
    expect(bridges).toHaveLength(roots.length);
    expect(new Set(bridges.map((link) => link.target))).toEqual(new Set(roots));
    for (const bridge of bridges) {
      const rawRootId = parseImportedSceneId(String(bridge.target))!.rawId;
      expect(bridge.id).toBe(importedSceneId(opened.id, `opened:${rawRootId}`));
      expect(bridge.type).toBe("contains");
      expect(bridge.properties?.[IMPORTED_DATASET_PROPERTY]).toBe(opened.id);
    }
    // The index answers the Dataset's own operations: no bridge in it.
    expect([...opened.index.links.values()].some((link) => link.source === FILE_NODE)).toBe(false);
    expect(opened.index.links.size).toBe(plain.index.links.size);
    expect(opened.payload.links).toHaveLength(plain.payload.links.length + roots.length);
    expect(opened.payload.nodes).toEqual(plain.payload.nodes);
  });

  it("leaves a Dataset not opened from a file as it was", () => {
    const plain = buildGraphify();
    expect(plain.openedFrom).toBeUndefined();
    expect(plain.payload.links).toHaveLength(plain.index.links.size);
    expect(plain.payload.links.some((link) => link.source === FILE_NODE)).toBe(false);
  });

  /** A graph of `count` nodes and no links, every node a root, each in community `i % communities` when given. */
  const manyRoots = (count: number, communities?: number, folders?: number) => {
    const json = {
      nodes: Array.from({ length: count }, (_, index) => ({
        id: `n${index}`,
        ...(communities ? { community: index % communities } : {}),
        ...(folders ? { source_file: `dir${index % folders}/sub/f${index}.ts` } : {}),
      })),
      links: [] as unknown[],
    };
    const files = [{ name: "many.json", json: json as unknown }];
    const fileMapping = inferMapping(files);
    return buildImportedDataset({
      id: importedDatasetId("many.json", JSON.stringify(json)),
      name: "many",
      fileName: "many.json",
      parsed: applyMapping(fileMapping, files),
      files,
      fileMapping,
      openedFrom,
    });
  };
  const bridgesOf = (dataset: ImportedDataset) => dataset.payload.links.filter((link) => link.source === FILE_NODE);

  it(`bridges every root up to ${MAX_BRIDGED_ROOTS.toLocaleString("en-US")} roots`, () => {
    expect(bridgesOf(manyRoots(MAX_BRIDGED_ROOTS, 10))).toHaveLength(MAX_BRIDGED_ROOTS);
  });

  it("past that, bridges one root per community, and keeps every node in the Dataset", () => {
    const dataset = manyRoots(MAX_BRIDGED_ROOTS + 500, 12);
    expect(containmentRoots(dataset)).toHaveLength(MAX_BRIDGED_ROOTS + 500);
    const bridges = bridgesOf(dataset);
    expect(bridges).toHaveLength(12);
    const communities = new Set(
      bridges.map((bridge) => dataset.index.nodes.get(String(bridge.target))!.properties?.community),
    );
    expect(communities.size).toBe(12);
    expect(dataset.index.nodes.size).toBe(MAX_BRIDGED_ROOTS + 500);
  });

  it("past that with no community, bridges one root per top-level folder of their files", () => {
    const bridges = bridgesOf(manyRoots(MAX_BRIDGED_ROOTS + 100, undefined, 5));
    expect(bridges).toHaveLength(5);
  });

  it("past that with no community and no folder to group by, still bridges every root", () => {
    expect(bridgesOf(manyRoots(MAX_BRIDGED_ROOTS + 1))).toHaveLength(MAX_BRIDGED_ROOTS + 1);
  });
});
