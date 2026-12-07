import { GRAPHIFY_READY_MAPPING } from "@semantra/core";
import { describe, expect, it } from "vitest";

import {
  datasetRows,
  datasetTone,
  fileNamesLabel,
  importedDatasetReads,
  nestOpenedRows,
  readLabel,
  rowMetaLabel,
  sceneCountsBySource,
} from "./datasetRows";

// Registers the static connectors, as `main.tsx` does at boot.
import "@/entities/query/lib/connectors";
import type { ConnectorId } from "@/entities/query/lib/connectors";
import type { OpenedFrom } from "@/entities/query/lib/importedConnector/datasetGraph";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import type { RemoteOperation } from "@/entities/query/model/remoteQuery";
import type { DataSource } from "@/entities/source/sceneDataSourceStore";

const source = (sourceId: string, sourceName: string, connectorId: ConnectorId): [string, DataSource] => [
  sourceId,
  { sourceId, sourceName, connectorId, status: "loaded", spawnedKinds: new Set() },
];

const remote = (
  id: string,
  sourceId: string,
  connectorId: ConnectorId,
  operation: RemoteOperation,
  enabled?: boolean,
): NamedQuery => ({
  id,
  handle: id,
  ...(enabled === undefined ? {} : { enabled }),
  producer: { kind: "remote", plan: { kind: "remote", connectorId, sourceId, sourceName: sourceId, operation } },
});

const ENTITY = { id: "Q1", label: "Steel" };

describe("datasetRows", () => {
  const sources = new Map([
    source("imported-engine-1", "1-CylinderEngine 6", "imported"),
    source("wd-1", "Wikidata", "wikidata"),
    source("imported-notes-2", "My notes", "imported"),
  ]);
  const queries = [
    remote("q-find", "wd-1", "wikidata", { kind: "lookup", entity: ENTITY, depth: 1, direction: "both", limit: 10 }),
    remote("q-engine", "imported-engine-1", "imported", { kind: "load" }),
    remote("q-notes", "imported-notes-2", "imported", { kind: "load" }, false),
  ];

  it("gives one row per attached source, in arrival order, with its type, counts and load Query", () => {
    const rows = datasetRows({
      sources,
      queries,
      nodeCounts: new Map([
        ["imported-engine-1", 71],
        ["wd-1", 6],
      ]),
      linkCounts: new Map([["imported-engine-1", 108]]),
    });

    expect(rows.map((row) => row.name)).toEqual(["1-CylinderEngine 6", "Wikidata", "My notes"]);
    expect(rows[0]).toMatchObject({
      sourceId: "imported-engine-1",
      type: "Imported",
      nodeCount: 71,
      linkCount: 108,
      loadQueryId: "q-engine",
      loadEnabled: true,
    });
    // A live Dataset reached through a find has no load Query; nothing hides it.
    expect(rows[1]).toMatchObject({
      sourceId: "wd-1",
      type: "Live",
      nodeCount: 6,
      linkCount: 0,
      loadQueryId: null,
      loadEnabled: true,
    });
    // A switched-off load Query is a hidden Dataset.
    expect(rows[2]).toMatchObject({ loadQueryId: "q-notes", loadEnabled: false, nodeCount: 0 });
  });

  it("sets the dataset id only for imported Datasets", () => {
    const rows = datasetRows({ sources, queries, nodeCounts: new Map(), linkCounts: new Map() });
    expect(rows.map((row) => row.datasetId)).toEqual(["imported-engine-1", null, "imported-notes-2"]);
  });

  it("colours each row by its arrival index", () => {
    const rows = datasetRows({ sources, queries, nodeCounts: new Map(), linkCounts: new Map() });
    expect(rows.map((row) => row.tone)).toEqual([datasetTone(0), datasetTone(1), datasetTone(2)]);
  });

  it("is empty with nothing attached", () => {
    expect(datasetRows({ sources: new Map(), queries, nodeCounts: new Map(), linkCounts: new Map() })).toEqual([]);
  });

  it("gives an imported Dataset its own counts, from its files and stats, even when the Scene shows none of it", () => {
    const rows = datasetRows({
      sources,
      queries,
      nodeCounts: new Map([["wd-1", 6]]),
      linkCounts: new Map(),
      importedCounts: new Map([
        ["imported-engine-1", { files: 2, nodes: 71, links: 108 }],
        // A live source never has imported counts, even if something claims one.
        ["wd-1", { files: 1, nodes: 99, links: 99 }],
      ]),
    });
    // Hidden: nothing of it in the Scene, yet the row still knows its size.
    expect(rows[0]).toMatchObject({ nodeCount: 0, ownCounts: { files: 2, nodes: 71, links: 108 } });
    // Live rows keep counting their nodes in the Scene.
    expect(rows[1]!.ownCounts).toBeUndefined();
    expect(rows[1]!.nodeCount).toBe(6);
    // An imported Dataset no longer loaded in this session has no counts of its own.
    expect(rows[2]!.ownCounts).toBeUndefined();
  });
});

describe("what read a Dataset, and from which files (#195)", () => {
  const sources = new Map([
    source("imported-engine-1", "1-CylinderEngine 6", "imported"),
    source("imported-notes-2", "My notes", "imported"),
    source("imported-gone-3", "Gone", "imported"),
    source("wd-1", "Wikidata", "wikidata"),
  ]);
  const reads = importedDatasetReads(
    new Map([
      [
        "imported-engine-1",
        { readWith: { id: "cad", name: "Workshop" }, files: [{ name: "engine_liaison.json", json: {} }, { name: "engine_metadata.json", json: {} }] },
      ],
      ["imported-notes-2", { readWith: null, files: [{ name: "notes.json", json: {} }] }],
    ]),
    // One of Your mappings read the engine.
    [{ ...GRAPHIFY_READY_MAPPING, id: "cad", name: "Workshop" }],
  );
  const rows = datasetRows({
    sources,
    queries: [],
    nodeCounts: new Map([["wd-1", 6]]),
    linkCounts: new Map(),
    importedCounts: new Map([
      ["imported-engine-1", { files: 2, nodes: 71, links: 108 }],
      ["imported-notes-2", { files: 1, nodes: 1, links: 0 }],
    ]),
    importedReads: new Map([...reads, ["wd-1", { readWith: { id: "x", name: "X" }, fileNames: ["x.json"] }]]),
  });

  it("gives an imported row its files by name, in the order read, and the Ready mapping that read them", () => {
    expect(rows[0]).toMatchObject({
      readWith: { id: "cad", name: "Workshop" },
      fileNames: ["engine_liaison.json", "engine_metadata.json"],
    });
  });

  it("says `null` for a Dataset read by inference: its files, and no reader", () => {
    expect(rows[1]).toMatchObject({ readWith: null, fileNames: ["notes.json"] });
  });

  it("says nothing of files or a reader for a Live row, or an imported one no longer loaded in this session", () => {
    for (const row of [rows[2]!, rows[3]!]) {
      expect(row.readWith).toBeUndefined();
      expect(row.fileNames).toBeUndefined();
    }
  });

  it("words a row's line: what read it, its files and nodes; a Live one keeps Live", () => {
    expect(rows.map(rowMetaLabel)).toEqual([
      "Read with Workshop · 2 files · 71 nodes",
      "Read as the data suggests · 1 file · 1 node",
      "Imported · 0 nodes",
      "Live · 6 nodes",
    ]);
    expect(readLabel({ id: "cad", name: "Workshop" })).toBe("Read with Workshop");
    expect(readLabel(null)).toBe("Read as the data suggests");
    expect(fileNamesLabel(["a.json"])).toBe("a.json");
    expect(fileNamesLabel(["a.json", "b.json"])).toBe("a.json and b.json");
  });
});

// #196: Your mappings can be renamed and deleted; a Dataset read with one is not read again.
describe("a Dataset read with one of Your mappings renamed or deleted since (#196)", () => {
  const read = (saved: Parameters<typeof importedDatasetReads>[1]) =>
    importedDatasetReads(
      new Map([["imported-a-1", { readWith: { id: "saved:a", name: "Old name" }, files: [{ name: "a.json", json: {} }] }]]),
      saved,
    ).get("imported-a-1")!.readWith;

  it("names it by the name it has now", () => {
    const readWith = read([{ ...GRAPHIFY_READY_MAPPING, id: "saved:a", name: "New name" }]);
    expect(readWith).toEqual({ id: "saved:a", name: "New name" });
    expect(readLabel(readWith)).toBe("Read with New name");
  });

  it("says its mapping was deleted once it is gone, and keeps the name it had", () => {
    const readWith = read([]);
    expect(readWith).toEqual({ id: "saved:a", name: "Old name", gone: true });
    expect(readLabel(readWith)).toBe("Its mapping was deleted");
  });
});

describe("datasetTone", () => {
  it("gives distinct hues that cycle", () => {
    const first = [0, 1, 2, 3, 4].map(datasetTone);
    expect(new Set(first).size).toBe(5);
    first.forEach((tone) => expect(tone).toMatch(/^#[0-9a-f]{6}$/));
    expect(datasetTone(5)).toBe(datasetTone(0));
    expect(datasetTone(7)).toBe(datasetTone(2));
  });
});

describe("sceneCountsBySource", () => {
  it("counts each source's items across its per-query buckets, once each", () => {
    const index = new Map([
      ["wd-1:q-find", new Set(["a", "b", "c"])],
      ["wd-1:q-expand", new Set(["c", "d"])],
      ["imported-engine-1:q-engine", new Set(["e1", "e2"])],
      ["imported-engine-10:q-other", new Set(["x"])],
      ["wd-1", new Set(["e"])],
    ]);
    const counts = sceneCountsBySource(["wd-1", "imported-engine-1", "gone"], index);
    expect(counts.get("wd-1")).toBe(5);
    expect(counts.get("imported-engine-1")).toBe(2);
    expect(counts.get("gone")).toBe(0);
  });
});

describe("an opened file's row (065)", () => {
  const graphOpened = { datasetId: "imported-vault-1", path: "graphify-out/graph.json" } as OpenedFrom;
  const strayOpened = { datasetId: "imported-gone-9", path: "a.json" } as OpenedFrom;
  const rows = datasetRows({
    sources: new Map([
      source("imported-vault-1", "Vault · project", "imported"),
      source("imported-graph-2", "graph", "imported"),
      source("wd-1", "Wikidata", "wikidata"),
      source("imported-stray-3", "stray", "imported"),
    ]),
    queries: [],
    nodeCounts: new Map(),
    linkCounts: new Map(),
    importedReads: importedDatasetReads(
      new Map([
        ["imported-vault-1", { readWith: null, files: [] }],
        ["imported-graph-2", { readWith: null, files: [], openedFrom: graphOpened }],
        ["imported-stray-3", { readWith: null, files: [], openedFrom: strayOpened }],
      ]),
      [],
    ),
  });

  it("says which folder's file it was opened from", () => {
    expect(rows.map((row) => row.openedFrom)).toEqual([undefined, graphOpened, undefined, strayOpened]);
  });

  it("is listed under its folder's row, not as a row of its own; one whose folder is not here stays on its own", () => {
    expect(nestOpenedRows(rows).map(({ row, opened }) => [row.sourceId, opened.map((child) => child.sourceId)])).toEqual([
      ["imported-vault-1", ["imported-graph-2"]],
      ["wd-1", []],
      ["imported-stray-3", []],
    ]);
  });
});
